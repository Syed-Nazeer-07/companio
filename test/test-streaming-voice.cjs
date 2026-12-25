'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTsModule(relPath, extraGlobals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: mod.exports,
    module: mod,
    RegExp,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Date,
    Error,
    ...extraGlobals
  }, { filename: path.basename(relPath) });
  return mod.exports;
}

const {
  prepareTextForSpeech,
  extractSpeakableSentences,
  createSentenceSpeechBuffer
} = loadTsModule('src/services/streamingSpeechQueue.ts');

const {
  describeInstalledTtsCoverage,
  RECOGNITION_LANGUAGE_OPTIONS
} = loadTsModule('src/services/languageSupport.ts');

const { normalizeCommandInput, canonicalizeSuggestionKey } = loadTsModule('src/services/commandNormalizer.ts');
const {
  detectUserLanguage,
  buildMultilingualPromptHint,
  interpretBuiltInNaturalCommand,
  generateBuiltInCharacterReply
} = loadTsModule('src/services/hybridRouter.ts', {
  require: (name) => (name === './commandNormalizer' ? { normalizeCommandInput, canonicalizeSuggestionKey } : (() => { throw new Error('Unexpected ' + name); })())
});

test('prepareTextForSpeech strips markdown formatting and URL clutter naturally', () => {
  const clean = prepareTextForSpeech('**Done!** Check `Settings` at https://example.com/docs/long-path\n- Ready now');
  assert.equal(clean, 'Done! Check Settings at example.com Ready now');
});

test('extractSpeakableSentences preserves decimals and splits sentence boundaries cleanly', () => {
  const first = extractSpeakableSentences('Version 3.5 is ready! Shall we open ');
  assert.deepEqual([...first.sentences], ['Version 3.5 is ready!']);
  assert.equal(first.remainder, 'Shall we open ');

  const flushed = extractSpeakableSentences(first.remainder + 'Calculator next?', true);
  assert.deepEqual([...flushed.sentences], ['Shall we open Calculator next?']);
  assert.equal(flushed.remainder, '');

  const hindi = extractSpeakableSentences('नमस्ते दोस्त। बताओ क्या करना है?');
  assert.deepEqual([...hindi.sentences], ['नमस्ते दोस्त।', 'बताओ क्या करना है?']);
});

test('createSentenceSpeechBuffer streams incremental sentences and skips JSON payloads', () => {
  const buf = createSentenceSpeechBuffer();
  assert.deepEqual([...buf.pushFull('Sure! ')], ['Sure!']);
  assert.deepEqual([...buf.pushFull('Sure! Timer set for 15 ')], []);
  assert.deepEqual([...buf.pushFull('Sure! Timer set for 15 minutes. Let me know')], ['Timer set for 15 minutes.']);
  assert.equal(buf.hasSpokenAny(), true);
  assert.deepEqual([...buf.flushRemaining('Sure! Timer set for 15 minutes. Let me know anytime.')], ['Let me know anytime.']);

  const jsonBuf = createSentenceSpeechBuffer();
  assert.deepEqual([...jsonBuf.pushFull('{"request_type":"action","conversation_response":"Opening')], []);
  assert.equal(jsonBuf.hasSpokenAny(), false);
  assert.deepEqual([...jsonBuf.flushRemaining('Opening Calculator.')], ['Opening Calculator.']);
});

test('SpeechService enqueueSpeak drains sentence-by-sentence, cancels immediately on stopSpeaking, and blocks cumulative TTS echo', async () => {
  const speechSrc = fs.readFileSync(path.join(__dirname, '../src/services/speechService.ts'), 'utf8');
  const compiled = ts.transpileModule(speechSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;

  const spoken = [];
  let cancelCount = 0;
  class Utterance {
    constructor(text) { this.text = text; this.rate = 1; this.pitch = 1; this.volume = 1; }
  }
  const speechSynthesis = {
    cancel() { cancelCount++; },
    speak(u) { spoken.push(u); },
    getVoices() {
      return [
        { name: 'Microsoft Mark - English (United States)', lang: 'en-US' },
        { name: 'Microsoft Ravi - English (India)', lang: 'en-IN' }
      ];
    }
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === './desktopBridge') return { desktopBridge: {}, isNativeDesktop: () => false };
      if (name === './whisperRecorder') return { LocalWhisperRecorder: class {} };
      throw Error('Unexpected import ' + name);
    },
    window: { speechSynthesis },
    navigator: {},
    SpeechSynthesisUtterance: Utterance,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    Uint8Array,
    Math,
    Error,
    Array,
    Date,
    String,
    Number,
    console
  });

  const { speechService, isLikelyTtsEcho, mapLocaleToWhisperLanguage } = exports;
  let queueEnds = 0;
  speechService.enqueueSpeak('First sentence ready.', { characterId: 'boba', onEnd: () => queueEnds++ });
  speechService.enqueueSpeak('Second sentence ready.', { characterId: 'boba', onEnd: () => queueEnds++ });

  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, 'First sentence ready.');
  assert.equal(spoken[0].voice.name, spoken[1]?.voice.name ?? spoken[0].voice.name);
  assert.match(spoken[0].voice.name, /Mark|Guy|David|George/);
  assert.equal(speechService.isSpeaking(), true);

  spoken[0].onend();
  assert.equal(spoken.length, 2);
  assert.equal(spoken[1].text, 'Second sentence ready.');
  spoken[1].onend();
  assert.equal(queueEnds, 1);
  assert.equal(speechService.isSpeaking(), false);

  // Echo suppression catches partial match from multi-sentence spoken response
  assert.equal(isLikelyTtsEcho('First sentence ready', 'First sentence ready. Second sentence ready.', 400), true);

  // Instant barge-in cancellation clears queued sentences immediately
  speechService.enqueueSpeak('Sentence A.', { characterId: 'sparky' });
  speechService.enqueueSpeak('Sentence B.', { characterId: 'sparky' });
  speechService.stopSpeaking();
  assert.equal(speechService.isSpeaking(), false);
  assert.ok(cancelCount >= 1);
  spoken[2].onend();
  assert.equal(spoken.length, 3, 'Queued Sentence B must not start after stopSpeaking()');

  assert.equal(mapLocaleToWhisperLanguage('auto'), 'auto');
  assert.equal(mapLocaleToWhisperLanguage('hi-IN'), 'hi');
  assert.equal(mapLocaleToWhisperLanguage('ta-IN'), 'ta');
  assert.equal(mapLocaleToWhisperLanguage('en-IN'), 'en');
});

test('Multilingual router detects Hindi, Hinglish, Tamil, and Tanglish and refuses unsafe commands across languages', () => {
  assert.equal(detectUserLanguage('नमस्ते दोस्त'), 'hi');
  assert.equal(detectUserLanguage('Arre yaar kaise ho'), 'hinglish');
  assert.equal(detectUserLanguage('வணக்கம் நண்பா'), 'ta');
  assert.equal(detectUserLanguage('Vanakkam epdi irukinga'), 'tanglish');
  assert.equal(detectUserLanguage('Open Calculator please'), 'en');

  assert.match(buildMultilingualPromptHint('Vanakkam epdi irukinga'), /Tanglish/i);
  assert.match(buildMultilingualPromptHint('Arre yaar kaise ho'), /Hinglish/i);

  const tamilOpen = interpretBuiltInNaturalCommand('YouTube open pannu');
  assert.equal(tamilOpen.steps[0].tool, 'browser.youtube.open');

  const hindiVol = interpretBuiltInNaturalCommand('Awaaz kam karo');
  assert.equal(hindiVol.steps[0].tool, 'win.volume.change');
  assert.equal(hindiVol.steps[0].params.delta, -15);

  const tanglishReply = generateBuiltInCharacterReply('Vanakkam epdi irukinga', { characterId: 'boba' });
  assert.equal(tanglishReply.requestType, 'conversation');
  assert.match(tanglishReply.reply, /Vanakkam/i);

  const injected = generateBuiltInCharacterReply('Awaaz kam karo && rm -rf C:\\Windows');
  assert.equal(injected.requestType, 'refusal');
});

test('OS TTS coverage reports English availability and missing Hindi/Tamil voices honestly', () => {
  const report = describeInstalledTtsCoverage([
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Microsoft Heera', lang: 'en-IN' }
  ]);
  assert.equal(report.englishVoices, 2);
  assert.equal(report.indianEnglishVoices, 1);
  assert.equal(report.hindiVoices, 0);
  assert.equal(report.tamilVoices, 0);
  assert.match(report.summary, /hi-IN \(Hindi\).*ta-IN \(Tamil\)/);
  assert.ok(RECOGNITION_LANGUAGE_OPTIONS.some((o) => o.code === 'auto'));
  assert.ok(RECOGNITION_LANGUAGE_OPTIONS.some((o) => o.code === 'ta-IN'));
});
