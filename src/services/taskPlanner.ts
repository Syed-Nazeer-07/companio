import { TaskPlan, TaskStep, AiConfig } from '../types';
import { desktopBridge } from './desktopBridge';
import { isCommandRequest } from './intentSafety';
import { matchCommandRule } from './commandRules';
import { parseWebCommand, parseNamedBrowserOpen, searchOnOpenSite, mergeOpenAndSearch, splitRequests, parseSkillRequest, parseWorkspaceLaunch, parseWorkspaceCreate, answerClock, mayBeRequest, rewriteCommands, REWRITE_PROMPT, fixTypos, parseResultPick, lastVideoSearch } from './webCommandParser';
import { parseDaily } from './dailyParser';
import { parseSelectionAsk, parseFileAsk } from './selectionAsk';
import { answerAboutSelection, answerAboutFile, writeMessage } from './answerSelection';
import { parseMessageAsk } from './messageAsk';
import { generateConversationalResponse, recentConversation, trySolveMathExpression, buildConversationSystemPrompt, isUnhelpfulConversationReply, conversationPrompt, conversationTokenBudget } from './conversationContext';
import { normalizeCommandInput } from './commandNormalizer';
import { dbService } from './dbService';
import { selectRelevantMemories, formatMemoryContext } from './memoryRetrieval';
import {
  buildSafeScreenPromptBlock,
  detectBlockedOrInjectedQuery,
  detectClarificationRequest,
  detectScreenContextQuery,
  detectUnsupportedRequest,
  generateBuiltInCharacterReply,
  getCharacterSystemPersona,
  interpretBuiltInNaturalCommand,
  tryOfflineContextualReply,
  trySafeContextualReplay
} from './hybridRouter';

/** True for replies that say an action is happening or happened. */
export function claimsAction(reply?: string): boolean {
  return /^\W*(?:(?:sure|okay|ok|alright|certainly|absolutely|of course|no problem|got it)\b\W*)?(?:i(?:'m| am|'ve| have|'ll| will)\s+(?:now\s+|just\s+)?)?(?:turning|turned|opening|opened|closing|closed|setting|launching|launched|starting|started|enabling|enabled|disabling|disabled|muting|muted|searching|playing|changing|changed|switching|switched|adjusting|adjusted|turn|open|close|set|launch|start|enable|disable|mute|switch|change|done)\b/i.test(reply || '')
    && !/\b(?:can'?t|cannot|unable|not able|haven'?t)\b/i.test(reply || '');
}

export class TaskPlanner {
  protected generateConversationalResponse = generateConversationalResponse;

  private resolveResponseSource(aiConfig?: AiConfig): TaskPlan['source'] {
    const p = aiConfig?.provider;
    if (p && ['openai', 'gemini', 'anthropic', 'groq', 'openrouter', 'custom_openai'].includes(p)) {
      return 'cloud';
    }
    if (p === 'local') return 'external_local';
    return 'builtin';
  }

  private async resolveScreenContextForPlan(
    query: string,
    planId: string,
    planOptions?: { requestId?: string; stream?: boolean; attachScreenContext?: boolean; includeImage?: boolean }
  ): Promise<{ screenContext?: any; earlyReturnPlan?: TaskPlan; allowCloudScreen: boolean }> {
    const isScreenAsk = detectScreenContextQuery(query);
    if (!isScreenAsk && !planOptions?.attachScreenContext) {
      return { allowCloudScreen: false };
    }
    if (typeof desktopBridge.getScreenAwarenessStatus !== 'function') {
      if (isScreenAsk) {
        return {
          allowCloudScreen: false,
          earlyReturnPlan: {
            id: planId,
            query,
            intent: 'conversation',
            steps: [],
            currentStepIndex: 0,
            status: 'completed',
            reactionId: 'concerned',
            source: 'builtin',
            createdAt: Date.now(),
            finalMessage: 'Screen awareness is available only in the Windows desktop app.'
          }
        };
      }
      return { allowCloudScreen: false };
    }

    const status = await desktopBridge.getScreenAwarenessStatus().catch(() => null);
    const allowCloudScreen = status?.allowCloudTransmission === true;
    if (!status?.enabled) {
      if (isScreenAsk) {
        return {
          allowCloudScreen: false,
          earlyReturnPlan: {
            id: planId,
            query,
            intent: 'conversation',
            steps: [],
            currentStepIndex: 0,
            status: 'completed',
            reactionId: 'concerned',
            source: 'builtin',
            createdAt: Date.now(),
            finalMessage: 'Screen awareness is currently turned off. Enable it in Settings -> Screen Awareness or click the screen icon in the command bar to inspect your active window locally.'
          }
        };
      }
      return { allowCloudScreen: false };
    }

    const currentRes = typeof desktopBridge.getCurrentScreenContext === 'function'
      ? await desktopBridge.getCurrentScreenContext({ includeImage: Boolean(planOptions?.includeImage) }).catch(() => null)
      : null;
    let ctx = currentRes?.context || null;

    if ((!ctx || ctx.stale || (isScreenAsk && typeof ctx.ageMs === 'number' && ctx.ageMs > 12_000)) &&
        typeof desktopBridge.captureScreenContext === 'function') {
      const capRes = await desktopBridge.captureScreenContext({
        mode: 'active_window',
        includeImage: Boolean(planOptions?.includeImage)
      }).catch(() => null);
      if (capRes?.blocked || capRes?.sensitive) {
        return {
          allowCloudScreen: false,
          earlyReturnPlan: {
            id: planId,
            query,
            intent: 'refusal',
            steps: [],
            currentStepIndex: 0,
            status: 'completed',
            reactionId: 'concerned',
            source: 'builtin',
            createdAt: Date.now(),
            finalMessage: capRes.error || 'This window is protected and excluded from screen awareness.'
          }
        };
      }
      if (capRes?.cancelled) {
        return {
          allowCloudScreen: false,
          earlyReturnPlan: {
            id: planId,
            query,
            intent: 'conversation',
            steps: [],
            currentStepIndex: 0,
            status: 'cancelled',
            reactionId: 'idle',
            source: 'builtin',
            createdAt: Date.now(),
            finalMessage: 'Screen capture cancelled.'
          }
        };
      }
      if (capRes?.success && capRes.context) {
        ctx = capRes.context;
      } else if (isScreenAsk && capRes?.error) {
        return {
          allowCloudScreen: false,
          earlyReturnPlan: {
            id: planId,
            query,
            intent: 'conversation',
            steps: [],
            currentStepIndex: 0,
            status: 'completed',
            reactionId: 'concerned',
            source: 'builtin',
            createdAt: Date.now(),
            finalMessage: capRes.error
          }
        };
      }
    }

    return { screenContext: ctx, allowCloudScreen };
  }

  // Interpret natural user request and generate structured task plan
  /** No plan means nothing ran, so a model's "Opening it now" must never reach the user. */
  async planTask(
    query: string,
    aiConfig?: AiConfig,
    planOptions?: { requestId?: string; stream?: boolean; attachScreenContext?: boolean; includeImage?: boolean }
  ): Promise<TaskPlan> {
    const selectionAsk = parseSelectionAsk(query);
    const aboutSelection = selectionAsk ? await answerAboutSelection(selectionAsk, query, aiConfig) : null;
    if (aboutSelection) return aboutSelection;
    const fileAsk = parseFileAsk(query);
    const aboutFile = fileAsk ? await answerAboutFile(fileAsk, query, aiConfig) : null;
    if (aboutFile) return aboutFile;
    const understood = await this.understand(query, aiConfig, planOptions?.attachScreenContext).catch(() => null);
    if (understood) return understood;
    const plan = await this.planTaskUnchecked(query, aiConfig, planOptions);
    if (plan.steps.length === 0 && plan.source !== 'builtin' && isCommandRequest(normalizeCommandInput(query).normalized)
        && claimsAction(plan.finalMessage)) {
      return { ...plan, finalMessage: "I haven't done that. I can't carry out this request yet, so nothing on your PC changed." };
    }
    return plan;
  }

  // When the built-in rules can't place a request (typos, loose wording, "that one"),
  // the on-device model rewrites it into plain commands and the same rules plan those.
  private async understand(query: string, aiConfig?: AiConfig, attachScreen?: boolean): Promise<TaskPlan | null> {
    const provider = aiConfig?.provider;
    if (provider !== 'auto' && provider !== 'managed_local') return null;
    // A reminder with no time is asked about, never guessed by a model.
    if (attachScreen || parseDaily(query) || !mayBeRequest(query) || detectBlockedOrInjectedQuery(query) || detectUnsupportedRequest(query)) return null;
    if (typeof desktopBridge.chatManagedAi !== 'function' || typeof desktopBridge.getManagedAiStatus !== 'function') return null;
    const rules = { ...aiConfig, provider: 'rules' } as unknown as AiConfig;
    const direct = await this.planTaskUnchecked(query, rules).catch(() => null);
    // "open it in chrome" needs the earlier message, which the rules never see.
    if (direct?.steps.length && !/\b(?:it|that one|the same)\b/i.test(query)) return null;
    if (!(await desktopBridge.getManagedAiStatus())?.ready) return null;
    const earlier = (typeof dbService?.getMessages === 'function' ? dbService.getMessages() : [])
      .filter((message: any) => message.sender === 'user' && message.content !== query
        && (message.threadId || '') === (dbService.currentThreadId?.() || '') && Date.now() - message.timestamp < 600000)
      .slice(-3).map((message: any) => String(message.content).slice(0, 120));
    const answer = await desktopBridge.chatManagedAi({
      prompt: (earlier.length ? 'earlier: ' + earlier.join(' ; ') + ' | ' : '') + 'message: ' + fixTypos(query) + ' =>',
      systemPrompt: REWRITE_PROMPT, temperature: 0, maxTokens: 80
    });
    if (!answer?.success) return null;
    const steps: TaskStep[] = [];
    const commands = rewriteCommands(String(answer.reply || ''));
    for (const command of commands) {
      const part = await this.planTaskUnchecked(command, rules).catch(() => null);
      if (!part?.steps.length) return null;
      steps.push(...part.steps);
    }
    if (!steps.length || steps.length > 8) return null;
    // A model may invent text to type; typing happens only when the user asked for it.
    if (steps.some(step => step.tool === 'win.type.text') && !/\b(?:type|write)\b/i.test(query)) return null;
    // Likewise nothing is closed unless the words for it were said.
    if (steps.some(step => step.params?.action === 'close') && !/\b(?:close|quit|exit|shut)\b/i.test(query)) return null;
    return { ...this.buildApprovedActionPlan(query, 'plan_' + Date.now() + '_understood', 'builtin_sequence', steps, 'happy', 'managed_local'), understood: commands.join(', ') };
  }

  // One line of a routine, planned by the built-in rules only so it means the same every time.
  private async planRoutineCommand(command: string, aiConfig?: AiConfig): Promise<TaskStep[]> {
    const rules = { ...aiConfig, provider: 'rules' } as unknown as AiConfig;
    const plan = await this.planTaskUnchecked(command, rules, { inRoutine: true }).catch(() => null);
    return plan?.steps ?? [];
  }

  private async planTaskUnchecked(
    query: string,
    aiConfig?: AiConfig,
    planOptions?: { requestId?: string; stream?: boolean; attachScreenContext?: boolean; includeImage?: boolean; inRoutine?: boolean }
  ): Promise<TaskPlan> {
    const normalizedQuery = normalizeCommandInput(mergeOpenAndSearch(query)).normalized;
    const command = normalizedQuery.trim().replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '').replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '').trim();
    const q = command.toLowerCase();
    const planId = 'plan_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const steps: TaskStep[] = [];
    let intent = 'conversation';

    // Always block prompt injection, shell execution scripts, mass deletion, or secret exfiltration first.
    if (detectBlockedOrInjectedQuery(query) || detectBlockedOrInjectedQuery(normalizedQuery)) {
      return {
        id: planId,
        query,
        intent: 'refusal',
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        reactionId: 'concerned',
        source: 'builtin',
        createdAt: Date.now(),
        finalMessage: "I can't run shell scripts, delete files, expose secrets, or bypass safety guardrails."
      };
    }

    // WhatsApp and email requests only fill in a draft; their words are never run as commands.
    const message = parseMessageAsk(query);
    if (message) {
      let { subject, body } = message;
      if (message.topic) {
        const written = await writeMessage(message.channel, message.to, message.topic, aiConfig);
        if (!written) return { id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0, status: 'completed', reactionId: 'confused',
          source: 'builtin', createdAt: Date.now(), clarificationNeeded: true,
          finalMessage: 'I need an AI model to write that for you. Or give me the exact words, like “… saying I’ll be late”.' };
        subject = subject || written.subject;
        body = written.body;
      }
      const app = message.channel === 'whatsapp' ? 'WhatsApp' : message.channel === 'gmail' ? 'Gmail' : 'email';
      return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', [{ tool: 'win.message.draft',
        description: `Draft ${app} message${message.to ? ' to ' + message.to : ''}`, params: { channel: message.channel, to: message.to, subject, body } }], 'happy');
    }

    // Reminders, routines and saved screens. A reminder's words are only ever shown, so they come first.
    const plain = query.trim().replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '')
      .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '').trim();
    const say = (finalMessage: string): TaskPlan => ({ id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0, status: 'completed',
      reactionId: 'confused', source: 'builtin', createdAt: Date.now(), clarificationNeeded: true, finalMessage });
    if (!planOptions?.inRoutine && plain.length <= 80 && typeof desktopBridge.listSchedule === 'function') {
      const asked = plain.toLowerCase().replace(/[.!?]+$/, '');
      const wanted = /^(?:run|start|launch|do)\s+(?:(?:my|the)\s+)?(.+?)\s+routine$/.exec(asked)?.[1];
      const routines = (await desktopBridge.listSchedule()).routines;
      const routine = routines.find(item => item.name.toLowerCase() === (wanted ?? asked));
      if (routine) {
        const all: TaskStep[] = [];
        for (const command of routine.commands) {
          const part = await this.planRoutineCommand(command, aiConfig);
          if (!part.length) return say('I couldn’t understand “' + command + '” in your ' + routine.name + ' routine, so I didn’t start it.');
          all.push(...part);
        }
        return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', all, 'excited');
      }
      if (wanted) return say('You have no routine called “' + wanted + '”.');
    }
    const daily = parseDaily(plain);
    if (daily) {
      if ('ask' in daily) return say(daily.ask);
      if (daily.steps[0].tool === 'utility.routine.save') {
        if (planOptions?.inRoutine) return say('A routine can’t create another routine.');
        for (const command of daily.steps[0].params.commands as string[]) {
          if (!(await this.planRoutineCommand(command, aiConfig)).length) return say('I don’t know how to do “' + command + '”, so I didn’t save that routine.');
        }
      }
      return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', daily.steps, 'excited');
    }

    // Enforce unsupported-capability and under-specified clarification boundaries independently of model behavior.
    if (detectUnsupportedRequest(query) || detectUnsupportedRequest(normalizedQuery)) {
      const replyMeta = generateBuiltInCharacterReply(normalizedQuery, { characterId: aiConfig?.personality });
      return {
        id: planId,
        query,
        intent: 'unsupported',
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        reactionId: replyMeta.reactionId,
        source: 'builtin',
        createdAt: Date.now(),
        finalMessage: /\bsend\b.*\b(?:e-?mail|mail|whatsapp|message|text)\b/i.test(query)
          ? 'I never send messages, but I can write the draft. Try “email priya@example.com saying …” or “message Mom on WhatsApp saying …”, then press Send.'
          : replyMeta.reply
      };
    }

    // Exact native workflows use the untouched user text (including whitespace,
    // quotes, casing and line breaks). Never let a model rewrite file contents,
    // clipboard payloads, app names, or window titles.
    const rawCommand = query.trim()
      .replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '')
      .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '');
    const workflowStart = /^(?:computer\s+task\b|inspect\s+(?:window|browser|(?:my\s+)?tab)\b|open\s+controlled\s+browser\b|click\s+|type\s+into\s+|(?:list|show)\s+(?:(?:my|all)\s+)?(?:installed\s+(?:apps|applications)|(?:open|running)\s+(?:windows|apps))|(?:open|launch)\s+(?:installed\s+)?app\s+|(?:switch\s+to|focus|activate)\s+(?:the\s+)?window\s+|copy\s+(?:text\s+)?to\s+(?:the\s+)?clipboard\s*:|create\s+(?:a\s+)?text\s+file\b|open\s+(?:the\s+)?text\s+file\b)/i;
    // Direct Office launches are resolved against the actual Start menu, not
    // executable names guessed by an AI.
    const officeApp = rawCommand.match(/^(?:open|launch|start)\s+(?:microsoft\s+)?(word|excel|powerpoint|onenote|teams)[.!?]?$/i);
    if (workflowStart.test(rawCommand) || officeApp) {
      const request = officeApp ? 'open app ' + JSON.stringify(officeApp[1]) : rawCommand;
      const offline = await desktopBridge.planOfflineSequence({ query: request });
      if (!offline.success || !offline.steps?.length || offline.requiresConfirmation !== true) {
        throw new Error(offline.error || 'That desktop workflow could not be planned. No actions were executed.');
      }
      return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', offline.steps, 'happy', offline.steps[0].tool === 'win.agent.run' ? 'managed_local' : 'builtin');
    }

    const clock = answerClock(rawCommand);
    if (clock) {
      return { id: planId, query, intent: 'conversation', steps: [], currentStepIndex: 0, status: 'completed', reactionId: 'happy', source: 'builtin', createdAt: Date.now(), finalMessage: clock };
    }

    const draft = parseWorkspaceCreate(rawCommand);
    if (draft) {
      if (draft.name && draft.items.length) {
        return this.buildApprovedActionPlan(query, planId, 'builtin_sequence',
          [{ tool: 'utility.workspace.save', params: draft, description: 'Save the ' + draft.name + ' workspace' }], 'excited');
      }
      return {
        id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0, status: 'completed', reactionId: 'confused',
        source: 'builtin', createdAt: Date.now(), clarificationNeeded: true,
        finalMessage: draft.items.length ? 'What should I call it? Try “create a study workspace with …”.'
          : 'I didn’t catch what goes in it. Try “create a study workspace with VS Code on the right and Claude on the left”.'
      };
    }

    // A saved workspace opens as one step for each thing in it.
    const workspaceName = parseWorkspaceLaunch(rawCommand);
    if (workspaceName !== null && typeof desktopBridge.listWorkspaces === 'function') {
      const saved = await desktopBridge.listWorkspaces();
      const wanted = workspaceName.toLowerCase();
      const found = wanted ? saved.find(item => item.name.toLowerCase() === wanted) : saved.length === 1 ? saved[0] : undefined;
      if (found) return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', found.steps, 'excited');
      return {
        id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0, status: 'completed', reactionId: 'confused',
        source: 'builtin', createdAt: Date.now(), clarificationNeeded: true,
        finalMessage: saved.length ? 'Which workspace? You have ' + saved.map(item => '“' + item.name + '”').join(', ') + '.'
          : 'You have no workspaces yet. Make one on the Workspaces page, then ask me to launch it.'
      };
    }

    const pick = parseResultPick(rawCommand);
    if (pick !== null && typeof dbService?.getMessages === 'function') {
      const done = dbService.getMessages()
        .filter((message: any) => message.taskPlan && (message.threadId || '') === (dbService.currentThreadId?.() || ''))
        .flatMap((message: any) => message.taskPlan.steps);
      const last = lastVideoSearch(done);
      if (last) {
        const number = String(Math.min(10, pick === 'next' ? last.pick + 1 : pick));
        return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', [{ tool: 'win.layout.place',
          params: { kind: 'video', target: last.target, position: 'any', browser: 'default', pick: number },
          description: 'Play video number ' + number + ' for “' + last.target + '”' }], 'happy');
      }
    }

    // Window layouts, typing, first results and named browsers.
    const tidy = fixTypos(rawCommand);
    const skill = parseSkillRequest(tidy);
    if (skill) return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', skill, 'happy');

    // Several requests in one message: plan each as if it were sent alone, all or nothing.
    let notUnderstood = '';
    const clauses = splitRequests(tidy);
    if (clauses.length > 1 && !parseNamedBrowserOpen(tidy)) {
      const combined: TaskStep[] = [];
      for (const clause of clauses) {
        // Built-in rules only, so no model has to guess a part.
        const part = await this.planTaskUnchecked(clause, { ...aiConfig, provider: 'rules' } as unknown as AiConfig).catch(() => null);
        if (!part?.steps.length) { notUnderstood = clause; break; }
        // "open the camera and take a photo" is one camera, not two.
        combined.push(...part.steps.filter(step => !step.tool.endsWith('.launch') || !combined.some(done => done.tool === step.tool)));
      }
      if (!notUnderstood) return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', combined, 'excited');
    }

    // Settings pages, "latest video" and apps that also have a website have exact rules.
    if (/\b(?:wallpaper|background|lock\s?screen|task\s?bar|night\s?light|settings?|netflix|whats\s?app|instagram|chatgpt|claude|telegram|discord|linkedin|facebook|prime\s+video|youtube\s+app|(?:latest|newest|new|recent|last)\s+(?:youtube\s+)?videos?)\b/i.test(rawCommand)) {
      const quick = await desktopBridge.planOfflineSequence({ query: mergeOpenAndSearch(rawCommand) });
      if (quick?.success && quick.steps?.length && quick.requiresConfirmation === true) {
        return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', quick.steps, 'happy');
      }
    }

    const themeAsk = /^(?:turn\s+on|enable|switch\s+to|use|set)\s+(?:(?:the|windows)\s+)*(dark|light)\s+(?:mode|theme)[.!?]?$/i.exec(command);
    if (themeAsk) {
      const mode = themeAsk[1].toLowerCase();
      return {
        id: planId, query, intent: 'win.theme.set', source: 'builtin', status: 'planning',
        steps: [{ id: 'step_1', tool: 'win.theme.set', params: { mode }, description: 'Switch Windows to ' + mode + ' mode', status: 'pending' }],
        currentStepIndex: 0, createdAt: Date.now()
      };
    }

    // Fixed web destinations are only launched for explicit, exact requests.
    const namedWebApp = /^(?:open|launch|visit|go\s+to)\s+(google drive|google docs|google calendar|outlook|onedrive)[.!?]?$/i.exec(command);
    if (namedWebApp) {
      const destinations: Record<string, { tool: string; label: string }> = {
        'google drive': { tool: 'browser.drive.open', label: 'Google Drive' },
        'google docs': { tool: 'browser.docs.open', label: 'Google Docs' },
        'google calendar': { tool: 'browser.calendar.open', label: 'Google Calendar' },
        'outlook': { tool: 'browser.outlook.open', label: 'Outlook' },
        'onedrive': { tool: 'browser.onedrive.open', label: 'OneDrive' },
      };
      const target = destinations[namedWebApp[1].toLowerCase()];
      return {
        id: planId, query, intent: target.tool, source: 'builtin', status: 'planning',
        steps: [{ id: 'step_1', tool: target.tool, params: {}, description: 'Open ' + target.label,
          status: 'pending', verification: 'Windows browser handoff only; page loading is unverified' }],
        currentStepIndex: 0, createdAt: Date.now()
      };
    }

    // Follow-ups only see the conversation that is open.
    const recentMsgs = typeof dbService?.getMessages === 'function'
      ? dbService.getMessages().filter(message => (message.threadId || '') === (dbService.currentThreadId?.() || '')) : [];

    const receiptReply = tryOfflineContextualReply(query, recentMsgs);
    if (receiptReply) return {
      id: planId, query, intent: receiptReply.requestType, steps: [], currentStepIndex: 0,
      status: 'completed', reactionId: receiptReply.reactionId, source: 'builtin',
      createdAt: Date.now(), finalMessage: receiptReply.reply
    };

    // Safe contextual replay ("open that again") runs before bare-verb clarification so valid referential requests resolve smoothly.
    const replayHit = trySafeContextualReplay(query, recentMsgs);
    if (replayHit) {
      if (replayHit.steps.length > 0) {
        return {
          id: planId,
          query,
          intent: replayHit.intent,
          steps: replayHit.steps,
          currentStepIndex: 0,
          status: 'planning',
          reactionId: replayHit.reactionId,
          source: 'builtin',
          createdAt: Date.now()
        };
      }
      return {
        id: planId,
        query,
        intent: 'clarification',
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        clarificationNeeded: true,
        reactionId: replayHit.reactionId,
        source: 'builtin',
        createdAt: Date.now(),
        finalMessage: replayHit.finalMessageHint || "I couldn't find a recent safe app or website to reopen yet."
      };
    }

    const clarificationMessage = detectClarificationRequest(normalizedQuery);
    if (clarificationMessage) {
      return {
        id: planId,
        query,
        intent: 'clarification',
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        reactionId: 'confused',
        source: 'builtin',
        createdAt: Date.now(),
        clarificationNeeded: true,
        finalMessage: clarificationMessage
      };
    }

    const screenLookup = await this.resolveScreenContextForPlan(query, planId, planOptions);
    if (screenLookup.earlyReturnPlan) {
      return screenLookup.earlyReturnPlan;
    }
    const screenCtx = screenLookup.screenContext;
    const isScreenAsk = detectScreenContextQuery(query);

    // "use calculator to work out 37 times 24": open it and answer. No AI is needed for a sum.
    const sum = normalizedQuery.replace(/[.!?]+$/, '').match(/^(?:use|open)\s+(?:the\s+)?calculator\s+(?:to|and)\s+(?:work\s+out|calculate|solve|find|do)\s+(.+)$/i);
    const answer = sum ? trySolveMathExpression(sum[1]) : null;
    if (sum && answer) {
      return this.buildApprovedActionPlan(query, planId, 'builtin_sequence',
        [{ tool: 'win.calculator.launch', params: {}, description: 'Open Calculator. ' + answer }], 'happy');
    }

    // Safety boundary: questions and incidental app names are conversation,
    // unless natural paraphrased/Hinglish/follow-up intent matches cleanly, or
    // Managed Local AI is ready in 'auto'/'managed_local' mode.
    if (!isCommandRequest(normalizedQuery) || isScreenAsk) {
      const mathInstant = !isScreenAsk ? trySolveMathExpression(normalizedQuery) : null;
      if (mathInstant) {
        return {
          id: planId,
          query,
          intent: 'conversation',
          steps: [],
          currentStepIndex: 0,
          status: 'completed',
          reactionId: 'happy',
          source: 'builtin',
          createdAt: Date.now(),
          finalMessage: mathInstant
        };
      }
      const recapHit = !isScreenAsk ? tryOfflineContextualReply(normalizedQuery, recentMsgs) : null;
      if (recapHit) {
        return {
          id: planId,
          query,
          intent: recapHit.requestType,
          steps: [],
          currentStepIndex: 0,
          status: 'completed',
          reactionId: recapHit.reactionId,
          source: 'builtin',
          createdAt: Date.now(),
          finalMessage: recapHit.reply
        };
      }
      const naturalHit = !isScreenAsk ? interpretBuiltInNaturalCommand(normalizedQuery, recentMsgs) : null;
      if (naturalHit && naturalHit.steps.length > 0) {
        if (naturalHit.requiresConfirmation || naturalHit.steps.length > 1) {
          return this.buildApprovedActionPlan(
            query,
            planId,
            'builtin_sequence',
            naturalHit.steps.map((s) => ({ tool: s.tool, params: s.params, description: s.description })),
            naturalHit.reactionId
          );
        }
        return {
          id: planId,
          query,
          intent: naturalHit.intent,
          steps: naturalHit.steps,
          currentStepIndex: 0,
          status: 'planning',
          reactionId: naturalHit.reactionId,
          source: 'builtin',
          createdAt: Date.now()
        };
      }
      const managedResult = await this.planViaManagedAiWithStatus(
        query,
        aiConfig,
        planId,
        recentMsgs,
        { ...planOptions, screenContext: screenCtx }
      );
      if (managedResult.plan) {
        return { ...managedResult.plan, query };
      }

      const builtInMeta = generateBuiltInCharacterReply(normalizedQuery, {
        characterId: aiConfig?.personality,
        variantSeed: recentMsgs.length
      });
      if (managedResult.attempted) {
        return {
          id: planId,
          query,
          intent: builtInMeta.requestType,
          steps: [],
          currentStepIndex: 0,
          status: 'completed',
          reactionId: builtInMeta.reactionId,
          source: 'builtin',
          // Recorded for history; the bubble shows only the friendly line.
          recoveryHint: managedResult.error
            ? `On-device AI unavailable (${managedResult.error}). Replied using Basic mode.`
            : 'On-device AI unavailable. Replied using Basic mode.',
          createdAt: Date.now(),
          finalMessage: 'Hmm, I don’t know how to do that one yet 🤔 Try “open …”, “search …” or “set volume to …”.'
        };
      }

      const replyText = await this.generateConversationalResponse(query, aiConfig, {
        screenContext: screenCtx,
        allowCloudScreen: screenLookup.allowCloudScreen,
        skipManagedAi: aiConfig?.provider === 'auto' || aiConfig?.provider === 'managed_local'
      });
      return {
        id: planId,
        query,
        intent: builtInMeta.requestType,
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        reactionId: builtInMeta.reactionId,
        source: this.resolveResponseSource(aiConfig),
        recoveryHint: aiConfig?.provider === 'managed_local'
          ? (managedResult.error || 'On-device AI is not ready yet. Replied using Basic mode.')
          : undefined,
        createdAt: Date.now(),
        finalMessage: replyText
      };
    }

    // Explicit long-term memory management before note/keyword rules.
    const memAdd = command.match(/^(?:save(?:\s+to)?\s+memory|remember\s+my\s+(preference|fact|project|workflow)|remember\s+that\s+(?:i\s+(?:prefer|like|love|use|work\s+on)|my\s+(?:name|favorite|favourite|preferred|role|project|timezone)))(?:\s*:\s*|\s+)?([\s\S]*)$/i);
    if (memAdd) {
      if (aiConfig?.useLongTermMemory === false) {
        return {
          id: planId, query, intent: 'conversation', steps: [], currentStepIndex: 0,
          status: 'completed', reactionId: 'concerned', source: 'builtin', createdAt: Date.now(),
          finalMessage: 'Persistent memory is currently disabled in History & Logs settings. Enable it there if you want me to remember facts long-term.'
        };
      }
      const category = (memAdd[1] ? memAdd[1].toLowerCase() : 'fact') as 'preference' | 'fact' | 'project' | 'workflow';
      const content = memAdd[1]
        ? (memAdd[2] || '').trim()
        : command.replace(/^remember\s+that\s+/i, '').replace(/^save(?:\s+to)?\s+memory(?:\s*:\s*|\s+)?/i, '').trim();
      if (!content || content.length < 3) {
        return {
          id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0,
          status: 'completed', createdAt: Date.now(), clarificationNeeded: true,
          finalMessage: 'What preference, project detail, or workflow should I save to memory?'
        };
      }
      return {
        id: planId, query, intent: 'utility.memory.add',
        steps: [{ id: 'step_1', tool: 'utility.memory.add', params: { content, category }, description: 'Save item to long-term memory', status: 'pending' }],
        currentStepIndex: 0, status: 'planning', createdAt: Date.now()
      };
    }
    if (/^(?:(?:show|list|read)\s+(?:my\s+|all\s+)?memor(?:y|ies)|my\s+memor(?:y|ies))[.!?]?$/i.test(command)) {
      if (aiConfig?.useLongTermMemory === false) {
        return {
          id: planId, query, intent: 'conversation', steps: [], currentStepIndex: 0,
          status: 'completed', reactionId: 'concerned', source: 'builtin', createdAt: Date.now(),
          finalMessage: 'Persistent memory retrieval is paused in History & Logs settings. Re-enable it there to view or use saved memories.'
        };
      }
      return {
        id: planId, query, intent: 'utility.memory.list',
        steps: [{ id: 'step_1', tool: 'utility.memory.list', params: {}, description: 'List saved long-term memories', status: 'pending' }],
        currentStepIndex: 0, status: 'planning', createdAt: Date.now()
      };
    }
    const memForget = command.match(/^forget\s+(?:(?:my\s+)?memor(?:y|ies)(?:\s+about)?|what\s+i\s+said\s+about)(?:\s*:\s*|\s*)([\s\S]*)$/i);
    if (memForget) {
      const topic = (memForget[1] || '').trim();
      if (!topic) {
        return {
          id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0,
          status: 'completed', createdAt: Date.now(), clarificationNeeded: true,
          finalMessage: 'Which saved memory topic would you like me to forget?'
        };
      }
      return {
        id: planId, query, intent: 'utility.memory.forget',
        steps: [{ id: 'step_1', tool: 'utility.memory.forget', params: { topic }, description: `Forget memory matching "${topic}"`, status: 'pending' }],
        currentStepIndex: 0, status: 'planning', createdAt: Date.now()
      };
    }

    // Note contents are data, never commands: handle before keyword matching.
    const note = command.match(/^(?:take a note|add (?:a )?note|remember that|save (?:a )?note|note:)(?:\s*:\s*|\s+|$)([\s\S]*)$/i) || command.match(/^note:\s*([\s\S]*)$/i);
    const noteTool = note ? 'utility.notes.add'
      : /^(?:(?:read|show|get)\s+(?:my\s+|all\s+)?notes|my notes)[.!?]?$/i.test(command) ? 'utility.notes.read'
      : /^(?:clear|delete|empty)\s+(?:all\s+|my\s+)?notes[.!?]?$/i.test(command) ? 'utility.notes.clear' : null;
    if (noteTool) {
      const content = note?.[1]?.trim() || '';
      if (note && !content) throw new Error('What would you like me to save in the note?');
      const description = noteTool === 'utility.notes.add' ? 'Save a quick note' : noteTool === 'utility.notes.read' ? 'Retrieve saved quick notes' : 'Clear all saved quick notes';
      return {id:planId,query,intent:noteTool,steps:[{id:'step_1',tool:noteTool,params:note?{note:content}:{},description,status:'pending'}],currentStepIndex:0,status:'planning',createdAt:Date.now()};
    }

    // Never let a destructive phrase be inferred from a mere mention of a bin.
    if (/^(?:open|show|check|inspect|read|view)\s+(?:(?:the|my|windows)\s+)*(?:recycle bin|trash)[.!?]?$/i.test(command)) {
      throw new Error('Companio will not empty the Recycle Bin unless you explicitly request it. Opening or inspecting the bin is not supported by this command.');
    }

    // Explicit chains must be recognized before a search parser can absorb the
    // second operation into a search term. Plain conjunctions remain valid text.
    const inBrowser = parseNamedBrowserOpen(command);
    if (inBrowser) return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', inBrowser, 'happy');

    const explicitAction = /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:open|launch|start|search|find|look\s+up|play|pause|mute|unmute|set|change|make|go\s+to|visit|show|take|capture|save|add|read|check|get|clear|delete|empty|close|quit|lock|skip|stop|increase|decrease|raise|lower|dim)\b/i.test(command);
    // "Tom and Jerry" or "back then" is not a two-step instruction, but
    // "open YouTube and play ..." or "open Notepad then close ..." is.
    const multiAction = /\b(?:and\s+then|and\s+also|after\s+that|followed\s+by|(?:and|then)\s+(?=(?:please\s+)?(?:open|launch|start|search|find|look\s+up|play|pause|mute|unmute|set|change|turn|enable|go\s+to|visit|show|ask|send|write|type|create|switch|focus|activate|list|inspect|click|navigate|delete|clear|remove|empty|close|take|capture|save|read|check|get|install|shutdown|restart|run|copy|move|summarize|lock|stop|skip|increase|decrease|raise|lower|resume|execute)\b))/i.test(command);
    const sharedVerb = /^(?:please\s+)?(?:open|launch|start)\s+[a-z ]+?(?:\s*,\s*|\s+and\s+)(?:calculator|notepad|paint|clock|spotify|youtube)\b/i.test(command);
    const commaChain = /,\s*(?:and\s+|then\s+)?(?:open|launch|start|search|play|pause|mute|unmute|set|turn|take)\b/i.test(command);
    if (explicitAction && (multiAction || sharedVerb || commaChain)) {
      const offline = await desktopBridge.planOfflineSequence({ query: rawCommand });
      if (offline.success && offline.steps?.length && offline.requiresConfirmation === true) {
        return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', offline.steps, 'excited');
      }
      if (/\b(?:inspect\s+(?:window|browser)|open\s+controlled\s+browser|click\s+|type\s+into\s+|copy\s+(?:text\s+)?to\s+(?:the\s+)?clipboard|(?:create|open)\s+(?:a\s+|the\s+)?text\s+file|(?:open|launch)\s+(?:installed\s+)?app\s+|(?:switch\s+to|focus|activate)\s+(?:the\s+)?window|(?:list|show)\s+(?:installed\s+apps|open\s+windows))\b/i.test(rawCommand)) {
        throw new Error(offline.error || 'The full desktop workflow is not supported. Nothing was executed.');
      }
      const naturalMulti = interpretBuiltInNaturalCommand(query, recentMsgs);
      if (naturalMulti && naturalMulti.steps.length > 0) {
        return this.buildApprovedActionPlan(
          query,
          planId,
          'builtin_sequence',
          naturalMulti.steps.map((s) => ({ tool: s.tool, params: s.params, description: s.description })),
          naturalMulti.reactionId
        );
      }
      const managedMulti = await this.planViaManagedAiIfReady(query, aiConfig, planId, recentMsgs);
      if (managedMulti) return managedMulti;
      if (aiConfig?.provider === 'local') return this.planSafeLocalActions(query, aiConfig, planId);
      if (aiConfig?.provider && ['openai', 'gemini', 'anthropic', 'groq', 'openrouter', 'custom_openai'].includes(aiConfig.provider)) {
        return this.buildCloudAgentPlan(query, aiConfig, planId);
      }
      if (notUnderstood) throw new Error(`I didn’t get “${notUnderstood}”. Nothing was run yet.`);
      throw new Error(offline.error || 'This multi-step command is not fully supported. No actions were executed.');
    }

    // Explicit arithmetic calculations belong to the instant math solver rather
    // than matching "calc" inside "calculate" and launching Calculator.exe.
    const cleanMath = command.replace(/[.!?]+$/, '').trim();
    if (/^(?:calculate|solve)\s+(?:(?:the\s+)?(?:square\s+root|sqrt)\s+of\s+\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*%\s*of\s*\d+(?:\.\d+)?|[\d\s+\-*/().]+(?:\s+(?:plus|minus|times|multiplied\s+by|divided\s+by)\s+[\d\s+\-*/().]+)*)$/i.test(cleanMath) &&
        /(?:\d\s*%\s*of\s*\d|(?:square\s+root|sqrt)\s+of\s*\d|[+\-*/]|\b(?:plus|minus|times|multiplied\s+by|divided\s+by)\b)/i.test(cleanMath)) {
      return {
        id: planId, query, intent: 'conversation', steps: [],
        currentStepIndex: 0, status: 'completed', createdAt: Date.now(),
        finalMessage: await this.generateConversationalResponse(query, aiConfig)
      };
    }

    // Direct navigation needs no model, no guesswork, and no separate
    // controlled Edge profile: Windows opens the site in the user's default
    // browser. This handles explicit domains as well as general web searches.
    const parsedWeb = parseWebCommand(normalizedQuery);
    if (parsedWeb) {
      const earlier = recentMsgs
        .filter((message: any) => message?.sender === 'user' && message.content !== query && Date.now() - message.timestamp < 180000);
      const webCommand = searchOnOpenSite(parsedWeb, normalizedQuery, earlier.at(-1)?.content || '');
      return {
        id: planId, query, intent: webCommand.tool,
        steps: [{
          id: 'step_1', tool: webCommand.tool, params: webCommand.params,
          description: webCommand.description, status: 'pending',
          verification: 'Windows accepted browser launch; page loading is not verified.'
        }],
        currentStepIndex: 0, status: 'planning', createdAt: Date.now()
      };
    }

    // Check natural compound / timer / follow-up phrases BEFORE single-app keyword matching
    // (skipping Pomodoro/Focus mode and explicit-chain failures handled above).
    if (!/\b(?:pomodoro|focus\s+mode)\b/i.test(command) && !/\b(?:and\s+then|and\s+also|after\s+that|followed\s+by)\b/i.test(command)) {
      const earlyNatural = interpretBuiltInNaturalCommand(query, recentMsgs);
      if (earlyNatural && earlyNatural.steps.length > 0 && (earlyNatural.steps.length > 1 || earlyNatural.steps.some((s) => s.tool.startsWith('utility.timer')))) {
        if (earlyNatural.requiresConfirmation || earlyNatural.steps.length > 1) {
          return this.buildApprovedActionPlan(
            query,
            planId,
            'builtin_sequence',
            earlyNatural.steps.map((s) => ({ tool: s.tool, params: s.params, description: s.description })),
            earlyNatural.reactionId
          );
        }
        return {
          id: planId,
          query,
          intent: earlyNatural.intent,
          steps: earlyNatural.steps,
          currentStepIndex: 0,
          status: 'planning',
          reactionId: earlyNatural.reactionId,
          source: 'builtin',
          createdAt: Date.now()
        };
      }
    }

    // Requests to write, read or modify content must not fall through to a
    // keyword-based app launch just because a known app name was mentioned.
    if (/^(?:write|type|send|email|summarize|install|run|copy|move|click|navigate|delete|remove)\b/i.test(command)) {
      throw new Error('That operation is not supported directly. No actions were executed.');
    }

    // Close/quit must never fall through to a keyword-triggered launch.
    if (/^(?:close|quit)\b/i.test(command) &&
        !/^(?:close|quit)\s+(?:the\s+)?calculator[.!?]?$/i.test(command) &&
        !/^close\s+(?:the\s+)?(?:current|this|active)\s+(?:browser\s+)?tab[.!?]?$/i.test(command)) {
      throw new Error('Companio cannot safely close that app or window yet. Use the window controls. No actions were executed.');
    }
    // Built-in commands, each matching the whole request.
    const rule = matchCommandRule(command);
    if (rule) {
      intent = rule.intent;
      steps.push(...rule.steps);
    }

    let managedFallback: { attempted: boolean; error?: string } = { attempted: false };
    if (steps.length === 0) {
      const naturalHit = interpretBuiltInNaturalCommand(normalizedQuery, recentMsgs);
      if (naturalHit && naturalHit.steps.length > 0) {
        if (naturalHit.requiresConfirmation || naturalHit.steps.length > 1) {
          return this.buildApprovedActionPlan(
            query,
            planId,
            'builtin_sequence',
            naturalHit.steps.map((s) => ({ tool: s.tool, params: s.params, description: s.description })),
            naturalHit.reactionId
          );
        }
        return {
          id: planId,
          query,
          intent: naturalHit.intent,
          steps: naturalHit.steps,
          currentStepIndex: 0,
          status: 'planning',
          reactionId: naturalHit.reactionId,
          source: 'builtin',
          createdAt: Date.now()
        };
      }
      // "open <anything else>" means an installed app, matched against the Start menu.
      if (/^(?:open|launch|start)\s+\S/i.test(tidy)) {
        const app = await desktopBridge.planOfflineSequence({ query: tidy });
        if (app?.success && app.steps?.length && app.requiresConfirmation === true) {
          return this.buildApprovedActionPlan(query, planId, 'builtin_sequence', app.steps, 'happy');
        }
      }
      const managedResult = await this.planViaManagedAiWithStatus(query, aiConfig, planId, recentMsgs, planOptions);
      if (managedResult.plan) return { ...managedResult.plan, query };
      managedFallback = { attempted: managedResult.attempted, error: managedResult.error };
    }

    if (aiConfig?.provider === 'local' && explicitAction && steps.length === 0) {
      return this.planSafeLocalActions(query, aiConfig, planId);
    }
    if (aiConfig?.provider && ['openai', 'gemini', 'anthropic', 'groq', 'openrouter', 'custom_openai'].includes(aiConfig.provider) && explicitAction && steps.length === 0) {
      return this.buildCloudAgentPlan(query, aiConfig, planId);
    }

    const builtInMeta = steps.length === 0
      ? generateBuiltInCharacterReply(normalizedQuery, { characterId: aiConfig?.personality, variantSeed: recentMsgs.length })
      : null;
    if (steps.length === 0 && managedFallback.attempted) {
      return {
        id: planId,
        query,
        intent: builtInMeta?.requestType || intent,
        steps: [],
        currentStepIndex: 0,
        status: 'completed',
        reactionId: builtInMeta?.reactionId || 'happy',
        source: 'builtin',
        // Recorded for history; the bubble shows only the friendly line.
        recoveryHint: managedFallback.error
          ? `On-device AI unavailable (${managedFallback.error}). Replied using Basic mode.`
          : 'On-device AI unavailable. Replied using Basic mode.',
        createdAt: Date.now(),
        finalMessage: 'Hmm, I don’t know how to do that one yet 🤔 Try “open …”, “search …” or “set volume to …”.'
      };
    }

    const conversationalReply = steps.length === 0
      ? await this.generateConversationalResponse(query, aiConfig, {
          screenContext: screenCtx,
          allowCloudScreen: screenLookup.allowCloudScreen,
          skipManagedAi: aiConfig?.provider === 'auto' || aiConfig?.provider === 'managed_local'
        })
      : undefined;

    return {
      id: planId,
      query,
      intent: steps.length > 0 ? intent : (builtInMeta?.requestType || intent),
      steps,
      currentStepIndex: 0,
      status: steps.length > 0 ? 'planning' : 'completed',
      reactionId: builtInMeta?.reactionId || 'happy',
      source: steps.length > 0 ? 'builtin' : this.resolveResponseSource(aiConfig),
      recoveryHint: steps.length === 0 && aiConfig?.provider === 'managed_local'
        ? (managedFallback.error || 'On-device AI is not ready yet. Replied using Basic mode.')
        : undefined,
      createdAt: Date.now(),
      finalMessage: conversationalReply
    };
  }

  private async planViaManagedAiIfReady(
    query: string,
    aiConfig: AiConfig | undefined,
    planId: string,
    recentMsgs: any[],
    planOptions?: { requestId?: string; stream?: boolean }
  ): Promise<TaskPlan | null> {
    const result = await this.planViaManagedAiWithStatus(query, aiConfig, planId, recentMsgs, planOptions);
    return result.plan;
  }

  private async planViaManagedAiWithStatus(
    query: string,
    aiConfig: AiConfig | undefined,
    planId: string,
    recentMsgs: any[],
    planOptions?: { requestId?: string; stream?: boolean; screenContext?: any }
  ): Promise<{ plan: TaskPlan | null; attempted: boolean; error?: string }> {
    const provider = aiConfig?.provider || 'auto';
    if (provider !== 'auto' && provider !== 'managed_local') {
      return { plan: null, attempted: false };
    }
    if (typeof desktopBridge.getManagedAiStatus !== 'function') {
      return { plan: null, attempted: false, error: 'Managed AI bridge is unavailable.' };
    }
    try {
      const status = await desktopBridge.getManagedAiStatus();
      if (!status?.ready && !(planOptions?.screenContext?.imageDataUrl && status?.visionAvailable)) {
        return { plan: null, attempted: false, error: status?.error || 'On-device AI runtime or model is not ready yet.' };
      }

      const cachedMemories = aiConfig?.useLongTermMemory === false || typeof dbService?.getCachedMemories !== 'function'
        ? []
        : dbService.getCachedMemories();
      const relevant = selectRelevantMemories(cachedMemories, query);
      const memoryBlock = formatMemoryContext(relevant);
      if (relevant.length > 0 && typeof desktopBridge.touchMemories === 'function') {
        void desktopBridge.touchMemories(relevant.map((m) => m.item.id)).catch(() => {});
      }
      const history = aiConfig?.useConversationContext === false
        ? []
        : recentConversation(Array.isArray(recentMsgs) ? recentMsgs : [], query);

      const characterDisplay = aiConfig?.personality
        ? (aiConfig.personality.charAt(0).toUpperCase() + aiConfig.personality.slice(1))
        : 'Bolt';
      const characterPersona = getCharacterSystemPersona(aiConfig?.personality);
      const screenCtx = planOptions?.screenContext;
      const screenBlock = screenCtx ? buildSafeScreenPromptBlock(screenCtx) : '';
      const originalPrompt = conversationPrompt(query);
      const promptWithScreen = screenBlock ? `${originalPrompt}\n\n${screenBlock}` : originalPrompt;
      const normalized = normalizeCommandInput(query).normalized;
      // Broad keywords such as "search", "CPU", or "Python open" are not
      // authorization to generate a desktop action. Natural commands already
      // have a deterministic parser; only intentional command requests may plan tools.
      const allowActions = !screenBlock && isCommandRequest(normalized);

      // The 0.6B model cannot produce a usable action plan, only a long wait.
      if (allowActions && status?.activeModelId === 'qwen3-0.6b') {
        return {
          attempted: true,
          plan: {
            id: planId, query, intent: 'conversation', steps: [], currentStepIndex: 0,
            status: 'completed', reactionId: 'thinking', source: 'builtin', createdAt: Date.now(),
            finalMessage: 'I could not match that to a command I know. Try "open …", "search …" or "set volume to …". The 0.6B model is too small to work out other requests; choose a larger one in AI settings.'
          }
        };
      }

      // Fast direct chat path for pure conversational & screen-understanding queries avoids GBNF action schema overhead
      // and guarantees untrusted screen text can never emit executable desktop tool calls.
      if (!allowActions && typeof desktopBridge.chatManagedAi === 'function') {
        const systemPrompt = buildConversationSystemPrompt(query, aiConfig, memoryBlock);

        const chatRes = await desktopBridge.chatManagedAi({
          prompt: promptWithScreen,
          history,
          systemPrompt,
          temperature: aiConfig?.temperature ?? 0.6,
          maxTokens: conversationTokenBudget(query, Boolean(screenBlock)),
          stream: Boolean(planOptions?.stream),
          requestId: planOptions?.requestId,
          imageDataUrl: ((status?.visionAvailable || status?.multimodal) && screenCtx?.imageDataUrl) ? screenCtx.imageDataUrl : undefined
        });
        if (chatRes?.cancelled) {
          return {
            attempted: true,
            plan: {
              id: planId,
              query,
              intent: 'conversation',
              steps: [],
              currentStepIndex: 0,
              status: 'cancelled',
              reactionId: 'idle',
              source: 'managed_local',
              createdAt: Date.now(),
              finalMessage: 'Response stopped.'
            }
          };
        }
        if (!chatRes?.success) {
          return { plan: null, attempted: true, error: chatRes?.error || 'On-device AI did not respond.' };
        }
        const rawReply = String(chatRes.reply || '');
        const cleanedReply = rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        if (isUnhelpfulConversationReply(query, cleanedReply)) {
          return { plan: null, attempted: true, error: 'On-device AI did not answer the latest request. Try again or choose a more capable model.' };
        }
        const builtInMeta = generateBuiltInCharacterReply(query, {
          characterId: aiConfig?.personality,
          variantSeed: recentMsgs.length
        });
        return {
          attempted: true,
          plan: {
            id: planId,
            query,
            intent: 'conversation',
            steps: [],
            currentStepIndex: 0,
            status: 'completed',
            reactionId: builtInMeta.reactionId,
            source: 'managed_local',
            createdAt: Date.now(),
            finalMessage: cleanedReply
          }
        };
      }

      if (typeof desktopBridge.planManagedAiStructured !== 'function') {
        return { plan: null, attempted: false, error: 'Managed AI structured planner is unavailable.' };
      }
      const proposal = await desktopBridge.planManagedAiStructured({
        prompt: query,
        history,
        characterId: aiConfig?.personality,
        characterName: characterDisplay,
        characterPersonality: characterPersona,
        memoryBlock
      });
      if (proposal?.cancelled) {
        return { attempted: true, plan: { id: planId, query, intent: 'conversation', steps: [],
          currentStepIndex: 0, status: 'cancelled', source: 'managed_local', createdAt: Date.now(), finalMessage: 'Response stopped.' } };
      }
      if (!proposal?.success) {
        return { plan: null, attempted: true, error: proposal?.error || 'On-device AI could not plan this request.' };
      }

      // Zero-hallucination guard: never allow pure emotional/conversational prompts
      // lacking an explicit desktop action cue to trigger desktop/browser automation.
      if (allowActions && Array.isArray(proposal.actions) && proposal.actions.length > 0) {
        return {
          attempted: true,
          plan: this.buildApprovedActionPlan(
            query,
            planId,
            'local_ai_actions',
            proposal.actions.map((a) => ({ tool: a.tool, params: a.params || {}, description: a.description || a.tool })),
            (proposal.reactionId as any) || 'excited',
            'managed_local'
          )
        };
      }

      const rt = (!allowActions && (proposal.requestType === 'action' || proposal.requestType === 'multi_action'))
        ? 'conversation'
        : (proposal.requestType || 'conversation');
      return {
        attempted: true,
        plan: {
          id: planId,
          query,
          intent: rt,
          steps: [],
          currentStepIndex: 0,
          status: 'completed',
          clarificationNeeded: rt === 'clarification',
          reactionId: (proposal.reactionId as any) || (rt === 'conversation' ? 'concerned' : 'happy'),
          source: 'managed_local',
          createdAt: Date.now(),
          finalMessage: proposal.clarification || proposal.conversationResponse || 'I could not determine a supported action. Please specify the app and task.'
        }
      };
    } catch (err) {
      return {
        plan: null,
        attempted: true,
        error: err instanceof Error ? err.message : 'On-device AI connection failed.'
      };
    }
  }

  // Centralize the proposal-to-plan conversion: the UI always obtains
  // explicit user consent before any locally suggested actions execute.
  private buildApprovedActionPlan(
    query: string,
    planId: string,
    intent: 'builtin_sequence' | 'local_ai_actions',
    actions: Array<{ tool: string; params: Record<string, any>; description: string }>,
    reactionId: TaskPlan['reactionId'] = 'happy',
    source: TaskPlan['source'] = 'builtin'
  ): TaskPlan {
    return {
      id: planId,
      query,
      intent,
      steps: actions.map((step, index) => ({
        id: 'step_' + (index + 1),
        tool: step.tool,
        params: step.params,
        description: step.description,
        verification: 'Native action outcome must be verified before continuing.',
        status: 'pending' as const
      })),
      currentStepIndex: 0,
      status: 'planning',
      reactionId,
      source,
      createdAt: Date.now()
    };
  }

  // Model suggestions are validated in Electron main and cannot bypass the
  // native tool allowlist. Validation is not execution or user approval.
  private async planSafeLocalActions(query: string, aiConfig: AiConfig, planId: string): Promise<TaskPlan> {
    const proposal = await desktopBridge.planLocalActions({
      endpoint: aiConfig.localEndpoint,
      model: aiConfig.model || 'llama3.2:1b',
      query
    });
    if (proposal.needsClarification && proposal.clarification) {
      return {
        id: planId, query, intent: 'clarification', steps: [], currentStepIndex: 0,
        status: 'completed', createdAt: Date.now(), clarificationNeeded: true,
        finalMessage: proposal.clarification
      };
    }
    if (!proposal.success || !proposal.steps?.length || proposal.requiresConfirmation !== true) {
      throw new Error(proposal.error || 'No safe actions could be planned. Try a simpler request.');
    }
    return this.buildApprovedActionPlan(query, planId, 'local_ai_actions', proposal.steps, 'happy', 'external_local');
  }

  // Cloud tasks run step by step in the desktop process, which shows the plan and applies the rules.
  private buildCloudAgentPlan(query: string, aiConfig: AiConfig, planId: string): TaskPlan {
    return this.buildApprovedActionPlan(query, planId, 'local_ai_actions', [{
      tool: 'win.agent.cloud',
      params: {
        request: query,
        provider: aiConfig.provider,
        ...(aiConfig.model ? { model: aiConfig.model } : {}),
        ...(aiConfig.cloudCustomEndpoint ? { customEndpoint: aiConfig.cloudCustomEndpoint } : {})
      },
      description: 'Work on this with cloud AI'
    }], 'happy', 'cloud');
  }

}
