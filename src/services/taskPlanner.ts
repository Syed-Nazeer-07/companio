import { TaskPlan, TaskStep, AiConfig } from '../types';
import { desktopBridge } from './desktopBridge';
import { isCommandRequest } from './intentSafety';
import { parseWebCommand, parseNamedBrowserOpen, searchOnOpenSite, mergeOpenAndSearch, splitRequests, parseSkillRequest, parseWorkspaceLaunch, parseWorkspaceCreate, answerClock, mayBeRequest, rewriteCommands, REWRITE_PROMPT, fixTypos, parseResultPick, lastVideoSearch } from './webCommandParser';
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
    if (attachScreen || !mayBeRequest(query) || detectBlockedOrInjectedQuery(query) || detectUnsupportedRequest(query)) return null;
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

  private async planTaskUnchecked(
    query: string,
    aiConfig?: AiConfig,
    planOptions?: { requestId?: string; stream?: boolean; attachScreenContext?: boolean; includeImage?: boolean }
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
        finalMessage: replyMeta.reply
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
    // 1. Named websites. Exact Google Home intent is handled here so an
    // allowed spoken "Open Google" never silently falls through as conversation.
    if (q === 'open google') {
      intent = 'browser.google.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open Google in the default browser',
        params: { url: 'https://www.google.com' },
        status: 'pending',
        verification: 'Windows browser handoff only; page loading is unverified'
      });
    } else if (q.includes('chatgpt') || q.includes('chat gpt')) {
      intent = 'browser.chatgpt.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.chatgpt.open',
        description: 'Open ChatGPT in browser',
        params: {},
        status: 'pending',
        verification: 'ChatGPT page opened'
      });
    } else if (q.includes('claude')) {
      intent = 'browser.claude.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.claude.open',
        description: 'Open Anthropic Claude in browser',
        params: {},
        status: 'pending',
        verification: 'Claude page opened'
      });
    } else if (q.includes('gemini')) {
      intent = 'browser.gemini.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.gemini.open',
        description: 'Open Google Gemini in browser',
        params: {},
        status: 'pending',
        verification: 'Gemini page opened'
      });
    } else if (q.includes('whatsapp')) {
      intent = 'browser.whatsapp.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.whatsapp.open',
        description: 'Open WhatsApp Web in browser',
        params: {},
        status: 'pending',
        verification: 'WhatsApp Web page opened'
      });
    } else if (q.includes('gmail') || q.includes('check my email') || q.includes('open email')) {
      intent = 'browser.gmail.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.gmail.open',
        description: 'Open Gmail in browser',
        params: {},
        status: 'pending',
        verification: 'Gmail page opened'
      });
    } else if (q.includes('reddit')) {
      intent = 'browser.reddit.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.reddit.open',
        description: 'Open Reddit in browser',
        params: {},
        status: 'pending',
        verification: 'Reddit page opened'
      });
    } else if (q.includes('netflix')) {
      intent = 'browser.netflix.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.netflix.open',
        description: 'Open Netflix in browser',
        params: {},
        status: 'pending',
        verification: 'Netflix page opened'
      });
    } else if (q.includes('twitter') || q === 'open x' || q.includes('open x ')) {
      intent = 'browser.x.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.x.open',
        description: 'Open X (Twitter) in browser',
        params: {},
        status: 'pending',
        verification: 'X page opened'
      });
    }

    // 2. YouTube specific commands. Exact CarryMinati "latest" requests
    // use a verified channel feed and open in the user's default browser.
    // This is a handoff only: do not claim that playback has started.
    else if (/^(?:please\s+)?(?:play|watch|find|open)\s+(?:(?:the\s+)?(?:latest|newest|new)\s+(?:youtube\s+)?video\s+(?:from|by|of)\s+carryminati|carryminati(?:'s)?\s+(?:latest|newest|new)\s+(?:youtube\s+)?video|(?:the\s+)?(?:latest|newest|new)\s+carryminati\s+(?:youtube\s+)?video)[.!?]*$/i.test(command)) {
      intent = 'browser.youtube.latest_known';
      steps.push({
        id:'step_1',tool:'browser.youtube.latest_known',
        description:'Open the newest public CarryMinati upload listed by the verified channel feed in the default browser',
        params:{},status:'pending',
        verification:'YouTube channel feed identity and Windows handoff only; playback not verified'
      });
    }
    else if (/^(?:please\s+)?(?:play|watch|find|open)\s+(?:the\s+)?(?:latest|newest|new)\s+(?:youtube\s+)?video\s+(?:from|by|of)\s+.{2,100}$/i.test(command)) {
      const creator = command.replace(/^(?:please\s+)?(?:play|watch|find|open)\s+(?:the\s+)?(?:latest|newest|new)\s+(?:youtube\s+)?video\s+(?:from|by|of)\s+/i, '').replace(/[.!?]+$/, '').trim();
      intent = 'browser.youtube.creator_latest';
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.search_and_play',
        description: `Find the latest upload on ${creator}'s verified YouTube channel and play it`,
        params: { creator, latest: true },
        status: 'pending',
        verification: 'Exact creator matched, newest channel video and playback checked'
      });
    } else if (q.includes('carryminati')) {
      intent = 'browser.youtube.carryminati';
      const newest = /\b(?:latest|newest|new video|most recent)\b/.test(q);
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.search_and_play',
        description: newest ? "Find CarryMinati's latest channel upload and play it" : 'Search and play a CarryMinati video',
        params: { creator: 'CarryMinati', latest: newest },
        status: 'pending',
        verification: 'Video element playing and URL contains watch?v='
      });
      if (q.includes('fullscreen')) {
        steps.push({
          id: 'step_2',
          tool: 'browser.youtube.control',
          description: 'Toggle fullscreen video playback',
          params: { action: 'fullscreen' },
          status: 'pending'
        });
      }
    } else if (q.includes('bro code') || (q.includes('python tutorial') && q.includes('youtube'))) {
      intent = 'browser.youtube.bro_code';
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.search_and_play',
        description: 'Find a Python tutorial by Bro Code and open it',
        params: { creator: 'Bro Code', topic: 'Python tutorial' },
        status: 'pending',
        verification: 'Video playing on YouTube'
      });
    } else if (q.includes('pause') && (q.includes('video') || q.includes('youtube'))) {
      intent = 'browser.youtube.pause';
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.control',
        description: 'Pause current YouTube video',
        params: { action: 'pause' },
        status: 'pending'
      });
    } else if (q.includes('fullscreen') && (q.includes('video') || q.includes('youtube') || q.includes('go fullscreen'))) {
      intent = 'browser.youtube.fullscreen';
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.control',
        description: 'Set YouTube video to fullscreen',
        params: { action: 'fullscreen' },
        status: 'pending'
      });
    } else if (q.includes('open youtube') || q.includes('launch youtube') || q === 'youtube') {
      intent = 'browser.youtube.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.youtube.open',
        description: 'Open YouTube in browser',
        params: {},
        status: 'pending',
        verification: 'YouTube homepage title verified'
      });
    }

    // 3. Multi-step requests
    else if (q.includes('open chrome') && q.includes('python') && q.includes('documentation')) {
      intent = 'multi_step.python_docs';
      steps.push({
        id: 'step_1',
        tool: 'browser.search_google',
        description: 'Search Google for the latest Python release',
        params: { query: 'latest Python release' },
        status: 'pending'
      });
      steps.push({
        id: 'step_2',
        tool: 'browser.open_url',
        description: 'Navigate to official Python documentation',
        params: { url: 'https://docs.python.org/3/' },
        status: 'pending',
        verification: 'Python docs page title loaded'
      });
    } else if (q.includes('open spotify') && q.includes('volume to 30')) {
      intent = 'multi_step.spotify_volume';
      steps.push({
        id: 'step_1',
        tool: 'win.spotify.launch',
        description: 'Launch Spotify desktop client',
        params: {},
        status: 'pending'
      });
      steps.push({
        id: 'step_2',
        tool: 'win.media.control',
        description: 'Start playback of favorite playlist',
        params: { action: 'play' },
        status: 'pending'
      });
      steps.push({
        id: 'step_3',
        tool: 'win.volume.set',
        description: 'Lower system master volume to 30%',
        params: { level: 30 },
        status: 'pending',
        verification: 'System audio endpoint volume verified at 30%'
      });
    } else if (q.includes('open vs code') && q.includes('project folder')) {
      intent = 'multi_step.vscode_project';
      steps.push({
        id: 'step_1',
        tool: 'win.vscode.launch',
        description: 'Launch VS Code with project folder',
        params: { path: '' },
        status: 'pending',
        verification: 'Code.exe process running'
      });
    }

    // 4. Spotify & Media commands
    else if (q.includes('graffitia') || (q.includes('green day') && q.includes('spotify'))) {
      intent = 'win.spotify.graffitia';
      steps.push({
        id: 'step_1',
        tool: 'win.spotify.play_track',
        description: 'Play Graffitia by Green Day on Spotify',
        params: { query: 'Graffitia Green Day' },
        status: 'pending',
        verification: 'Spotify track query triggered'
      });
    } else if (q.includes('liked songs') || (q.includes('play') && q.includes('music'))) {
      intent = 'win.media.play';
      steps.push({
        id: 'step_1',
        tool: 'win.media.control',
        description: 'Play music on media player',
        params: { action: 'play' },
        status: 'pending'
      });
    } else if (q.includes('pause') && q.includes('music')) {
      intent = 'win.media.pause';
      steps.push({
        id: 'step_1',
        tool: 'win.media.control',
        description: 'Pause music playback',
        params: { action: 'pause' },
        status: 'pending'
      });
    } else if (q.includes('resume playback') || q.includes('resume music')) {
      intent = 'win.media.resume';
      steps.push({
        id: 'step_1',
        tool: 'win.media.control',
        description: 'Resume music playback',
        params: { action: 'play' },
        status: 'pending'
      });
    } else if (q.includes('skip') && (q.includes('song') || q.includes('track'))) {
      intent = 'win.media.skip';
      steps.push({
        id: 'step_1',
        tool: 'win.media.control',
        description: 'Skip to next track',
        params: { action: 'next' },
        status: 'pending'
      });
    } else if (q.includes('open spotify') || q.includes('launch spotify') || q === 'spotify') {
      intent = 'win.spotify.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.spotify.launch',
        description: 'Launch Spotify application',
        params: {},
        status: 'pending'
      });
    }

    // 5. Volume & Audio Control
    else if (/\b(increase|raise|turn\s+up|decrease|lower|turn\s+down)\s+(?:(?:the|my)\s+)?(?:system\s+)?volume\s+by\s+(\d{1,3})\s*(?:%|percentage\s+points?)?\b/.test(q)) {
      const m = q.match(/\b(increase|raise|turn\s+up|decrease|lower|turn\s+down)\s+(?:(?:the|my)\s+)?(?:system\s+)?volume\s+by\s+(\d{1,3})\s*(?:%|percentage\s+points?)?\b/)!;
      const amount = Number(m[2]);
      if (!Number.isFinite(amount) || amount < 1 || amount > 100) {
        throw new Error('Volume adjustment must be between 1 and 100%. No change was made.');
      }
      const up = /^(?:increase|raise|turn\s+up)$/.test(m[1]);
      const delta = up ? amount : -amount;
      intent = 'win.volume.change';
      steps.push({
        id: 'step_1', tool: 'win.volume.change',
        description: `${up ? 'Increase' : 'Decrease'} Windows master volume by ${amount}%`,
        params: { delta }, status: 'pending'
      });
    } else if (/\b(?:volume\s+up|turn\s+(?:the\s+)?volume\s+up|turn\s+up\s+(?:the\s+)?volume|increase\s+(?:the\s+)?volume|raise\s+(?:the\s+)?volume|make\s+(?:the\s+)?volume\s+(?:a\s+)?(?:little\s+|bit\s+)?(?:higher|louder|up)|volume\s+(?:a\s+)?(?:little\s+|bit\s+)?(?:higher|louder)|louder)\b/.test(q)) {
      intent = 'win.volume.change';
      steps.push({
        id: 'step_1', tool: 'win.volume.change',
        description: 'Increase Windows master volume by 10%',
        params: { delta: 10 }, status: 'pending'
      });
    } else if (/\b(?:volume\s+down|turn\s+(?:the\s+)?volume\s+down|turn\s+down\s+(?:the\s+)?volume|decrease\s+(?:the\s+)?volume|lower\s+(?:the\s+)?volume|reduce\s+(?:the\s+)?volume|make\s+(?:the\s+)?volume\s+(?:a\s+)?(?:little\s+|bit\s+)?(?:lower|softer|quieter|down)|volume\s+(?:a\s+)?(?:little\s+|bit\s+)?(?:lower|softer|quieter)|softer)\b/.test(q)) {
      intent = 'win.volume.change';
      steps.push({
        id: 'step_1', tool: 'win.volume.change',
        description: 'Decrease Windows master volume by 10%',
        params: { delta: -10 }, status: 'pending'
      });
    } else if (q.includes('mute') && !q.includes('unmute')) {
      intent = 'win.volume.mute';
      steps.push({
        id: 'step_1',
        tool: 'win.volume.mute',
        description: 'Mute Windows master audio',
        params: { mute: true },
        status: 'pending',
        verification: 'Audio mute scalar verified true'
      });
    } else if (q.includes('unmute')) {
      intent = 'win.volume.unmute';
      steps.push({
        id: 'step_1',
        tool: 'win.volume.mute',
        description: 'Unmute Windows master audio',
        params: { mute: false },
        status: 'pending',
        verification: 'Audio mute scalar verified false'
      });
    } else if (q.includes('volume')) {
      const match = q.match(/\b(?:to|at)\s*(\d{1,3})\s*%?\b|\b(\d{1,3})\s*%/);
      if (!match) throw new Error('Specify a volume level, for example "set volume to 40%". No change was made.');
      const level = Number(match[1] || match[2]);
      if (!Number.isFinite(level) || level < 0 || level > 100) {
        throw new Error('Volume must be between 0 and 100%. No change was made.');
      }
      intent = 'win.volume.set';
      steps.push({
        id: 'step_1',
        tool: 'win.volume.set',
        description: `Set system volume to ${level}%`,
        params: { level },
        status: 'pending',
        verification: `Audio endpoint scalar verified within tolerance of ${level}%`
      });
    }

    // 6. Native Windows Applications
    else if (/^(?:close|quit)\s+(?:the\s+)?calculator[.!?]?$/i.test(command)) {
      intent = 'win.calculator.close';
      steps.push({
        id: 'step_1',
        tool: 'win.calculator.close',
        description: 'Close Windows Calculator',
        params: {},
        status: 'pending',
        verification: 'Calculator process terminated'
      });
    } else if (/\b(?:calculator|calc)\b/.test(q)) {
      intent = 'win.calculator.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.calculator.launch',
        description: 'Launch Windows Calculator',
        params: {},
        status: 'pending',
        verification: 'CalculatorApp process running'
      });
    } else if (q.includes('notepad')) {
      intent = 'win.notepad.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.notepad.launch',
        description: 'Launch Notepad',
        params: {},
        status: 'pending',
        verification: 'Notepad process running'
      });
    } else if (q.includes('paint') || q.includes('mspaint')) {
      intent = 'win.paint.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.paint.launch',
        description: 'Launch Paint',
        params: {},
        status: 'pending',
        verification: 'Paint process running'
      });
    } else if (q.includes('task manager') || q.includes('taskmgr')) {
      intent = 'win.taskmgr.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.taskmgr.launch',
        description: 'Launch Task Manager',
        params: {},
        status: 'pending',
        verification: 'Task Manager process running'
      });
    } else if (q.includes('snipping tool') || q.includes('snipping')) {
      intent = 'win.snipping.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.snipping.launch',
        description: 'Launch Snipping Tool',
        params: {},
        status: 'pending',
        verification: 'Snipping Tool process running'
      });
    } else if (q.includes('command prompt') || /\bcmd\b/.test(q)) {
      intent = 'win.cmd.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.cmd.launch',
        description: 'Launch Command Prompt',
        params: {},
        status: 'pending',
        verification: 'Command Prompt process running'
      });
    } else if (q.includes('powershell')) {
      intent = 'win.powershell.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.powershell.launch',
        description: 'Launch Windows PowerShell',
        params: {},
        status: 'pending',
        verification: 'PowerShell process running'
      });
    } else if (q.includes('terminal')) {
      intent = 'win.terminal.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.terminal.launch',
        description: 'Launch Windows Terminal',
        params: {},
        status: 'pending',
        verification: 'Terminal process running'
      });
    } else if ((q.includes('windows settings') || (q.includes('open') && q.includes('settings'))) && !/wi-?fi|bluetooth|display|windows update/.test(q)) {
      intent = 'win.settings.open';
      steps.push({
        id: 'step_1',
        tool: 'win.settings.open',
        description: 'Open Windows Settings',
        params: {},
        status: 'pending',
        verification: 'Settings app launched'
      });
    } else if (q.includes('lock my pc') || q.includes('lock computer') || q.includes('lock workstation')) {
      intent = 'win.system.lock';
      steps.push({
        id: 'step_1',
        tool: 'win.system.lock',
        description: 'Lock Windows workstation',
        params: {},
        status: 'pending',
        verification: 'Lock command dispatched'
      });
    } else if (q.includes('show desktop') || q.includes('minimize all') || q.includes('go to desktop')) {
      intent = 'win.desktop.show';
      steps.push({
        id: 'step_1',
        tool: 'win.desktop.show',
        description: 'Show Desktop and minimize all windows',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('file explorer') || /\b(?:downloads|documents|pictures|music|videos|desktop)\b/.test(q)) {
      intent = 'win.explorer.open';
      const folderMatch = q.match(/\b(downloads|documents|desktop|pictures|music|videos)\b/);
      const folder = folderMatch ? folderMatch[1] : '';
      steps.push({
        id: 'step_1',
        tool: 'win.explorer.open',
        description: `Open File Explorer at ${folder || 'Home'}`,
        params: { folder },
        status: 'pending'
      });
    } else if (q.includes('vs code') || q.includes('vscode') || q.includes('visual studio code')) {
      intent = 'win.vscode.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.vscode.launch',
        description: 'Launch Visual Studio Code',
        params: { path: '' },
        status: 'pending'
      });
    } else if (/\b(?:cmd|command\s+prompt)\b/.test(q)) {
      intent = 'win.cmd.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.cmd.launch',
        description: 'Launch Windows Command Prompt',
        params: {},
        status: 'pending'
      });
    } else if (/\bwindows\s+terminal\b/.test(q) || /^(?:open|launch|start)\s+(?:the\s+)?terminal$/.test(q) || q === 'terminal') {
      intent = 'win.terminal.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.terminal.launch',
        description: 'Launch Windows Terminal',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('screenshot') || q.includes('screen shot') || /\b(?:capture|take|save)\s+(?:(?:a|the|my)\s+)?(?:screen|ss)\b/.test(q)) {
      intent = 'win.screenshot';
      steps.push({
        id: 'step_1',
        tool: 'win.screenshot',
        description: 'Take high-resolution monitor screenshot',
        params: {},
        status: 'pending',
        verification: 'PNG file saved to Pictures/Companio_Captures'
      });
    } else if (q.includes('minimize') && (q.includes('window') || q.includes('current'))) {
      intent = 'win.window.minimize';
      steps.push({
        id: 'step_1',
        tool: 'win.window.minimize',
        description: 'Minimize active foreground window',
        params: {},
        status: 'pending'
      });
    }

    // 6.5 Expanded Native Windows Tools
    else if (/^(?:empty|clear)\s+(?:(?:the|my|windows)\s+)*(?:recycle bin|trash)[.!?]?$/i.test(command)) {
      intent = 'win.recyclebin.empty';
      steps.push({
        id: 'step_1',
        tool: 'win.recyclebin.empty',
        description: 'Empty Windows Recycle Bin',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('battery') || q.includes('power level') || q.includes('battery percentage')) {
      intent = 'win.battery.get';
      steps.push({
        id: 'step_1',
        tool: 'win.battery.get',
        description: 'Check battery status and level',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('system specs') || q.includes('pc specs') || q.includes('hardware') || q.includes('computer specs')) {
      intent = 'win.system.specs';
      steps.push({
        id: 'step_1',
        tool: 'win.system.specs',
        description: 'Check CPU, RAM, and OS system specs',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('camera') || q.includes('take a photo') || q.includes('webcam')) {
      intent = 'win.camera.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.camera.launch',
        description: 'Launch Windows Camera',
        params: {},
        status: 'pending'
      });
    } else if (!q.includes('pomodoro') && !q.includes('focus mode') && (q.includes('clock') || q.includes('timer') || q.includes('alarm') || q.includes('stopwatch'))) {
      intent = 'win.clock.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.clock.launch',
        description: 'Launch Clock & Alarms app',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('weather') || q.includes('forecast')) {
      intent = 'win.weather.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.weather.launch',
        description: 'Launch Windows Weather',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('open edge') || q.includes('microsoft edge')) {
      intent = 'win.edge.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.edge.launch',
        description: 'Launch Microsoft Edge browser',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('open chrome') || q.includes('google chrome')) {
      intent = 'win.chrome.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.chrome.launch',
        description: 'Launch Google Chrome browser',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('discord')) {
      intent = 'win.discord.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.discord.launch',
        description: 'Launch Discord',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('steam')) {
      intent = 'win.steam.launch';
      steps.push({
        id: 'step_1',
        tool: 'win.steam.launch',
        description: 'Launch Steam',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('wifi') || q.includes('wi-fi') || q.includes('bluetooth') || q.includes('display settings') || q.includes('windows update')) {
      intent = 'win.settings.category';
      const cat = q.includes('wifi') || q.includes('wi-fi') ? 'wifi'
        : q.includes('bluetooth') ? 'bluetooth'
        : q.includes('display') ? 'display'
        : q.includes('update') ? 'update' : 'settings';
      steps.push({
        id: 'step_1',
        tool: 'win.settings.category',
        description: `Open Windows ${cat.toUpperCase()} Settings`,
        params: { category: cat },
        status: 'pending'
      });
    }

    // 6.6 Brightness, Clipboard, Network & Productivity Tools
    else if (q.includes('brightness') || q.includes('dim screen') || q.includes('screen dimmer') || q.includes('screen brighter')) {
      const relMatch = q.match(/\b(increase|raise|turn\s+up|brighter|decrease|lower|dim|darker|turn\s+down)\b[\s\S]*?\bby\s+(\d{1,3})\s*%?/);
      const setMatch = q.match(/(?:set|change)\s+(?:(?:the|my)\s+)?(?:screen\s+|display\s+)?brightness\s+(?:to|at)\s+(\d{1,3})\s*%?/i) || q.match(/(\d{1,3})\s*%/);
      if (relMatch) {
        const amount = parseInt(relMatch[2], 10);
        if (!Number.isFinite(amount) || amount < 1 || amount > 100) {
          throw new Error('Brightness adjustment must be between 1 and 100%. No change was made.');
        }
        const up = /^(?:increase|raise|turn\s+up|brighter)$/.test(relMatch[1]);
        const delta = up ? amount : -amount;
        intent = 'win.brightness.change';
        steps.push({
          id: 'step_1',
          tool: 'win.brightness.change',
          description: `${up ? 'Increase' : 'Decrease'} display brightness by ${amount}%`,
          params: { delta },
          status: 'pending'
        });
      } else if (setMatch) {
        const level = parseInt(setMatch[1], 10);
        if (!Number.isFinite(level) || level < 0 || level > 100) {
          throw new Error('Brightness must be between 0 and 100%. No change was made.');
        }
        intent = 'win.brightness.set';
        steps.push({
          id: 'step_1',
          tool: 'win.brightness.set',
          description: `Set display brightness to ${level}%`,
          params: { level },
          status: 'pending'
        });
      } else if (q.includes('dim') || q.includes('darker') || q.includes('decrease') || q.includes('lower') || q.includes('down')) {
        intent = 'win.brightness.change';
        steps.push({
          id: 'step_1',
          tool: 'win.brightness.change',
          description: 'Decrease display brightness by 15%',
          params: { delta: -15 },
          status: 'pending'
        });
      } else {
        intent = 'win.brightness.change';
        steps.push({
          id: 'step_1',
          tool: 'win.brightness.change',
          description: 'Increase display brightness by +15%',
          params: { delta: 15 },
          status: 'pending'
        });
      }
    } else if (q.includes('clipboard')) {
      if (q.includes('clear') || q.includes('empty')) {
        intent = 'win.clipboard.clear';
        steps.push({
          id: 'step_1',
          tool: 'win.clipboard.clear',
          description: 'Clear Windows clipboard content',
          params: {},
          status: 'pending'
        });
      } else {
        intent = 'win.clipboard.read';
        steps.push({
          id: 'step_1',
          tool: 'win.clipboard.read',
          description: 'Read current clipboard content',
          params: {},
          status: 'pending'
        });
      }
    } else if (q.includes('my ip') || q.includes('ip address') || q.includes('network status') || q.includes('wifi status')) {
      intent = 'win.network.ip';
      steps.push({
        id: 'step_1',
        tool: 'win.network.ip',
        description: 'Get local IP address and network status',
        params: {},
        status: 'pending'
      });
    } else if (q.includes('pomodoro') || q.includes('focus mode') || q.includes('study timer')) {
      intent = 'utility.pomodoro.start';
      const minsMatch = q.match(/(\d+)\s*(?:min|minute)/);
      const minutes = minsMatch ? parseInt(minsMatch[1], 10) : 25;
      steps.push({
        id: 'step_1',
        tool: 'utility.pomodoro.start',
        description: `Start ${minutes}-minute Pomodoro focus session`,
        params: { minutes },
        status: 'pending'
      });
    }

    // 7. Browser & Web Search
    else if (q.includes('wikipedia') || (q.includes('who is') && q.includes('on wiki'))) {
      intent = 'browser.wikipedia.search';
      const searchTopic = query.replace(/search wikipedia for/i, '').replace(/wikipedia/i, '').replace(/on wiki/i, '').trim();
      steps.push({
        id: 'step_1',
        tool: 'browser.wikipedia.search',
        description: `Search Wikipedia for "${searchTopic}"`,
        params: { query: searchTopic },
        status: 'pending'
      });
    } else if (q.includes('amazon') || (q.includes('buy') && q.includes('online'))) {
      intent = 'browser.amazon.search';
      const item = query.replace(/search amazon for/i, '').replace(/amazon/i, '').replace(/buy/i, '').trim();
      steps.push({
        id: 'step_1',
        tool: 'browser.amazon.search',
        description: `Search Amazon for "${item}"`,
        params: { query: item },
        status: 'pending'
      });
    } else if (q.includes('maps') || q.includes('directions to') || (q.includes('where is') && !q.includes('who is'))) {
      intent = 'browser.maps.search';
      const loc = query.replace(/search maps for/i, '').replace(/maps/i, '').replace(/directions to/i, '').replace(/where is/i, '').trim();
      steps.push({
        id: 'step_1',
        tool: 'browser.maps.search',
        description: `Search Google Maps for "${loc}"`,
        params: { query: loc },
        status: 'pending'
      });
    } else if (q.includes('deepseek')) {
      intent = 'browser.deepseek.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open DeepSeek AI Chat',
        params: { url: 'https://chat.deepseek.com' },
        status: 'pending'
      });
    } else if (q.includes('twitch')) {
      intent = 'browser.twitch.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open Twitch live streaming',
        params: { url: 'https://www.twitch.tv' },
        status: 'pending'
      });
    } else if (q.includes('linkedin')) {
      intent = 'browser.linkedin.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open LinkedIn',
        params: { url: 'https://www.linkedin.com' },
        status: 'pending'
      });
    } else if (q.includes('translate') || q.includes('google translate')) {
      intent = 'browser.translate.open';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open Google Translate',
        params: { url: 'https://translate.google.com' },
        status: 'pending'
      });
    } else if (q.includes('open github') || q.includes('go to my repositories')) {
      intent = 'browser.github';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_url',
        description: 'Open GitHub in the browser',
        params: { url: 'https://github.com' },
        status: 'pending',
        verification: 'GitHub page loaded'
      });
    } else if (q.includes('search google') || (q.includes('search for') && q.includes('on google'))) {
      intent = 'browser.search_google';
      const cleanQuery = query.replace(/search google for/i, '').replace(/search for/i, '').replace(/on google/i, '').trim();
      steps.push({
        id: 'step_1',
        tool: 'browser.search_google',
        description: `Search Google for "${cleanQuery}"`,
        params: { query: cleanQuery },
        status: 'pending'
      });
    } else if (q.includes('five tabs') || q.includes('5 tabs')) {
      intent = 'browser.open_tabs';
      steps.push({
        id: 'step_1',
        tool: 'browser.open_tabs',
        description: 'Open five machine learning research tabs',
        params: {
          urls: [
            'https://arxiv.org/list/cs.LG/recent',
            'https://huggingface.co/models',
            'https://github.com/trending/python',
            'https://paperswithcode.com',
            'https://distill.pub'
          ]
        },
        status: 'pending'
      });
    } else if (/^close\s+(?:the\s+)?(?:current|this|active)\s+(?:browser\s+)?tab[.!?]?$/i.test(command)) {
      intent = 'browser.close_tab';
      steps.push({
        id: 'step_1',
        tool: 'browser.close_tab',
        description: 'Close active browser tab',
        params: {},
        status: 'pending'
      });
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
