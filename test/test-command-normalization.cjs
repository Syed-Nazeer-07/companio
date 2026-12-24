'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(relative) {
  return ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', relative), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
}

function createPlannerHarness(overrides = {}) {
  const recentMessages = overrides.recentMessages || [];
  let chatManagedCalls = 0;
  const cache = new Map();

  function load(name) {
    if (name === './desktopBridge') {
      return {
        desktopBridge: {
          planOfflineSequence: async () => ({ success: false, recognized: false, steps: [] }),
          planLocalActions: async () => ({ success: false, error: 'Model not running' }),
          planCloudActions: async () => ({ success: false, error: 'Cloud not configured' }),
          getManagedAiStatus: async () => overrides.managedStatus || { ready: false },
          chatManagedAi: async (payload) => {
            chatManagedCalls++;
            if (overrides.chatManagedAi) return overrides.chatManagedAi(payload, chatManagedCalls);
            return { success: false, error: 'Not ready' };
          },
          planManagedAiStructured: async (payload) => {
            if (overrides.planManagedAiStructured) return overrides.planManagedAiStructured(payload);
            return { success: false, error: 'Structured planning unavailable' };
          },
          chatCloudAi: async () => ({ success: false, error: 'Cloud unavailable' }),
          touchMemories: async () => ({})
        }
      };
    }
    if (name === './dbService') {
      return {
        dbService: {
          getMessages: () => recentMessages,
          getCachedMemories: () => []
        }
      };
    }
    const clean = name.replace(/^\.\//, '');
    if (cache.has(clean)) return cache.get(clean);
    const filePath = path.join(__dirname, '../src/services', `${clean}.ts`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Unexpected import: ${name}`);
    }
    const modExports = {};
    cache.set(clean, modExports);
    vm.runInNewContext(transpile(`src/services/${clean}.ts`), {
      exports: modExports,
      require: load,
      Date,
      Math,
      Number,
      Array,
      String,
      Boolean,
      Error,
      AbortController,
      Promise,
      RegExp,
      Map,
      Set,
      Object,
      JSON,
      setTimeout,
      clearTimeout,
      console
    });
    return modExports;
  }

  const plannerMod = load('./taskPlanner');
  const normalizerMod = load('./commandNormalizer');
  const safetyMod = load('./intentSafety');
  return {
    planner: new plannerMod.TaskPlanner(),
    normalizer: normalizerMod,
    safety: safetyMod,
    getChatManagedCalls: () => chatManagedCalls
  };
}

test('Acceptance: informal English, typos, aliases and conversational shorthands work without LLM', async () => {
  const { planner } = createPlannerHarness();

  for (const input of ['open yt', 'opn youtub', 'can u open yt']) {
    const plan = await planner.planTask(input);
    assert.equal(plan.status, 'planning', `Expected action plan for "${input}", got ${plan.status}: ${plan.finalMessage}`);
    assert.equal(plan.steps.length, 1);
    assert.equal(plan.steps[0].tool, 'browser.youtube.open', `Wrong tool for "${input}"`);
  }

  const cmdPlan = await planner.planTask('open cmd');
  assert.equal(cmdPlan.steps[0]?.tool, 'win.cmd.launch');

  const codePlan = await planner.planTask('open vs code');
  assert.equal(codePlan.steps[0]?.tool, 'win.vscode.launch');

  for (const volInput of ['increase vol', 'make volume lil higher']) {
    const volPlan = await planner.planTask(volInput);
    assert.equal(volPlan.steps[0]?.tool, 'win.volume.change', `Expected win.volume.change for "${volInput}"`);
    assert.equal(volPlan.steps[0]?.params?.delta, 10, `Expected +10 delta for "${volInput}"`);
  }

  for (const chatInput of ['wht can u do', 'who r u', 'im bored', 'how r u']) {
    const chatPlan = await planner.planTask(chatInput);
    assert.equal(chatPlan.status, 'completed', `Expected completed conversation for "${chatInput}"`);
    assert.equal(chatPlan.steps.length, 0, `Expected no unintended actions for "${chatInput}"`);
    assert.ok(chatPlan.finalMessage && chatPlan.finalMessage.length > 8, `Expected reply for "${chatInput}"`);
    assert.equal(chatPlan.clarificationNeeded, undefined, `Should not ask clarification for "${chatInput}"`);
  }
});

test('Safe contextual replay resolves "open that again" from recent user action', async () => {
  const { planner } = createPlannerHarness({
    recentMessages: [
      { id: '1', sender: 'user', content: 'open youtube', timestamp: Date.now() - 5000 }
    ]
  });

  const replayPlan = await planner.planTask('open that again');
  assert.equal(replayPlan.status, 'planning');
  assert.equal(replayPlan.clarificationNeeded, undefined);
  assert.equal(replayPlan.steps[0]?.tool, 'browser.youtube.open');

  const noHistory = createPlannerHarness({ recentMessages: [] });
  const emptyReplay = await noHistory.planner.planTask('open that again');
  assert.equal(emptyReplay.status, 'completed');
  assert.equal(emptyReplay.steps.length, 0);
  assert.match(String(emptyReplay.finalMessage), /open|app|website/i);
});

test('Literal payloads stay intact while surrounding commands normalize cleanly', () => {
  const { normalizer } = createPlannerHarness();

  const searchRes = normalizer.normalizeCommandInput('search for yt lofi beats');
  assert.match(searchRes.normalized.toLowerCase(), /\byt\b/);

  const urlRes = normalizer.normalizeCommandInput('opn https://example.com/yt');
  assert.equal(urlRes.normalized, 'open https://example.com/yt');

  const memRes = normalizer.normalizeCommandInput('remember yt url');
  assert.equal(memRes.normalized, 'remember yt url');

  const quotedRes = normalizer.normalizeCommandInput('find "yt & vsc notes"');
  assert.ok(quotedRes.normalized.includes('"yt & vsc notes"'));
});

test('Security: destructive typos never fuzzy-match into destructive execution', async () => {
  const { planner, normalizer } = createPlannerHarness();

  for (const dangerous of ['delte all files', 'empty recycl bin', 'shutdwn pc', 'rm -rf C:\\']) {
    const norm = normalizer.normalizeCommandInput(dangerous);
    assert.ok(!/^delete\b/i.test(norm.normalized), `Should not fuzzy-normalize "${dangerous}" into delete`);
    await assert.rejects(
      () => planner.planTask(dangerous),
      () => true
    ).catch(async () => {
      const plan = await planner.planTask(dangerous);
      assert.equal(plan.steps.length, 0, `Must not plan executable destructive steps for "${dangerous}"`);
    });
  }
});

test('Honest AI routing: uses managed local AI when healthy and reports real fallback error without double calling', async () => {
  const healthyHarness = createPlannerHarness({
    managedStatus: { ready: true, activeModel: 'qwen2.5-1.5b' },
    chatManagedAi: async (payload) => {
      assert.match(payload.prompt.toLowerCase(), /how are you|what|bored/);
      return { success: true, reply: 'Doing great and ready to help.' };
    }
  });
  const okPlan = await healthyHarness.planner.planTask('hw r u', {
    provider: 'managed_local',
    model: 'qwen2.5-1.5b',
    localEndpoint: 'http://127.0.0.1:11434',
    personality: 'sparky',
    voice: 'en-US',
    temperature: 0.6,
    enableVoice: false
  });
  assert.equal(okPlan.source, 'managed_local');
  assert.equal(okPlan.finalMessage, 'Doing great and ready to help.');
  assert.equal(healthyHarness.getChatManagedCalls(), 1);

  const failingHarness = createPlannerHarness({
    managedStatus: { ready: true, activeModel: 'qwen2.5-1.5b' },
    chatManagedAi: async () => ({ success: false, error: 'Local worker exited cleanly' })
  });
  const fallbackPlan = await failingHarness.planner.planTask('tell me a short riddle', {
    provider: 'auto',
    model: 'qwen2.5-1.5b',
    localEndpoint: 'http://127.0.0.1:11434',
    personality: 'sparky',
    voice: 'en-US',
    temperature: 0.6,
    enableVoice: false
  });
  assert.equal(fallbackPlan.source, 'builtin');
  assert.ok(fallbackPlan.recoveryHint && fallbackPlan.recoveryHint.includes('Local worker exited cleanly'));
  assert.equal(failingHarness.getChatManagedCalls(), 1, 'Failed managed inference must not be called twice');
});

test('SpeechBubble exposes subtle source label and fallback recovery hint even on completed replies', () => {
  const bubbleSrc = fs.readFileSync(path.join(__dirname, '../src/components/overlay/SpeechBubble.tsx'), 'utf8');
  assert.match(bubbleSrc, /Local AI/);
  assert.match(bubbleSrc, /Cloud AI/);
  assert.match(bubbleSrc, /Basic/);
  assert.match(bubbleSrc, /\{activePlan\?\.recoveryHint && \(/);
});


test('conversational inference preserves technical text and a bounded useful answer budget', async () => {
  let opts;
  const {planner} = createPlannerHarness({managedStatus:{ready:true},chatManagedAi:async payload=>{opts=payload;return {success:true,reply:'The variable u holds the input value.'};}});
  const prompt='Explain why u = v + 1 in Python';
  const plan=await planner.planTask(prompt,{provider:'managed_local',personality:'boba',systemPrompt:'Keep the tone calm.',temperature:0.4});
  assert.equal(plan.source,'managed_local');
  assert.equal(opts.prompt,prompt);
  // Substantive explanations now receive a larger but still bounded budget.
  assert.equal(opts.maxTokens,768);
  assert.match(opts.systemPrompt,/Answer the latest user message directly/);
  assert.match(opts.systemPrompt,/Boba:/);
  assert.match(opts.systemPrompt,/Keep the tone calm/);
  assert.equal(plan.steps.length,0);
});

test('a greeting-only model answer to a factual question is surfaced as a fallback, not a successful AI reply',async()=>{
  const h=createPlannerHarness({managedStatus:{ready:true},chatManagedAi:async()=>({success:true,reply:'Hi!'})});
  const plan=await h.planner.planTask('Explain binary search',{provider:'managed_local',personality:'sparky'});
  assert.equal(plan.source,'builtin');
  assert.match(plan.recoveryHint,/did not answer the latest request/i);
  assert.notEqual(plan.finalMessage,'Hi!');
  assert.equal(h.getChatManagedCalls(),1);
  const greeting=await h.planner.planTask('Hello',{provider:'managed_local'});
  assert.equal(greeting.source,'managed_local');
  assert.equal(greeting.finalMessage,'Hi!');
});

test('an unavailable explicitly selected managed model returns an honest Basic-mode response',async()=>{
  const h=createPlannerHarness({managedStatus:{ready:false}});
  const plan=await h.planner.planTask('Explain recursion',{provider:'managed_local'});
  assert.equal(plan.source,'builtin');
  assert.match(plan.recoveryHint,/not ready/i);
  assert.equal(h.getChatManagedCalls(),0);
});

test('fixed productivity web apps have exact offline launch commands without invented account actions', async () => {
  const { planner } = createPlannerHarness();
  for (const [name, key] of [['Google Drive', 'drive'], ['Google Docs', 'docs'], ['Google Calendar', 'calendar'], ['Outlook', 'outlook'], ['OneDrive', 'onedrive']]) {
    for (const query of ['Open ' + name, 'Can you visit ' + name + '?']) {
      const plan = await planner.planTask(query, { provider: 'mock' });
      assert.equal(plan.steps.length, 1, query + ': ' + plan.finalMessage);
      assert.equal(plan.steps[0].tool, 'browser.' + key + '.open');
      assert.equal(Object.keys(plan.steps[0].params).length, 0);
    }
    const question = await planner.planTask('What is ' + name + '?', { provider: 'mock' });
    assert.equal(question.steps.length, 0);
  }
});
