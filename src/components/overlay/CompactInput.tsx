import React, { useState, useRef, useEffect } from 'react';
import { Mic, Monitor, Send, Sliders, X } from 'lucide-react';

interface Props {
  onSend: (text: string) => void;
  onVoiceToggle: () => void;
  isListening: boolean;
  isFinishing?: boolean;
  isSpeaking?: boolean;
  continuousConversation?: boolean;
  onToggleContinuous?: () => void;
  onStopVoice?: () => void;
  onFinishVoice?: () => void;
  onCancelVoice?: () => void;
  onOpenDashboard: () => void;
  onClose: () => void;
  suggestions?: string[];
  voiceTranscript?: string | null;
  voiceAlternatives?: string[];
  screenAwarenessEnabled?: boolean;
  isCapturingScreen?: boolean;
  screenContextSummary?: { processName: string; windowTitle: string; stale?: boolean; sourceLabel?: string } | null;
  onCaptureScreen?: () => void;
  onCancelScreenCapture?: () => void;
  onClearScreenContext?: () => void;
  activationShortcut?: string;
  isDark?: boolean;
}

export const CompactInput: React.FC<Props> = ({
  onSend,
  onVoiceToggle,
  isListening,
  isFinishing = false,
  isSpeaking = false,
  continuousConversation = false,
  onToggleContinuous,
  onStopVoice,
  onFinishVoice,
  onCancelVoice,
  onOpenDashboard,
  onClose,
  suggestions = [],
  voiceTranscript,
  voiceAlternatives = [],
  screenAwarenessEnabled = false,
  isCapturingScreen = false,
  screenContextSummary = null,
  onCaptureScreen,
  onCancelScreenCapture,
  onClearScreenContext,
  activationShortcut = 'Ctrl+Shift+Space',
  isDark = false
}) => {
  const [text, setText] = useState('');
  const [showAlternatives, setShowAlternatives] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  // A native transcription is only a draft, never authorization to run a
  // Windows command. The user can correct it before pressing Enter.
  useEffect(() => {
    if (voiceTranscript?.trim()) {
      setShowAlternatives(true);
      setText(voiceTranscript.trim());
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [voiceTranscript]);

  // The overlay owns Escape once.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim() && !isListening) {
      onSend(text.trim());
      setText('');
    }
  };

  const surfaceClass = isDark
    ? 'border-[#272b34] bg-[#17191e]/95 text-[#f1f3f7] shadow-[0_8px_28px_rgba(0,0,0,0.48)] backdrop-blur-md'
    : 'border-black/10 bg-white/95 text-[#111318] shadow-[0_8px_24px_rgba(17,19,24,0.10)] backdrop-blur-md';

  const subtleBtnClass = isDark
    ? 'bg-[#21252e] hover:bg-[#2a2f3a] text-[#d3d8e2]'
    : 'bg-[#f0f2f5] hover:bg-[#e5e8ef] text-[#454c59]';

  return (
    <div
      data-companio-interactive="true"
      className={`companio-input pointer-events-auto w-full max-w-[328px] mx-auto rounded-xl border p-2 box-border ${surfaceClass}`}
    >
      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        {/* Push-to-Talk / Barge-in Mic Button */}
        <button
          type="button"
          onClick={isListening && onFinishVoice ? onFinishVoice : onVoiceToggle}
          disabled={isFinishing}
          title={
            isListening
              ? 'Finish recording and transcribe'
              : isSpeaking
                ? 'Interrupt and speak'
                : continuousConversation
                  ? 'Start hands-free voice conversation'
                  : 'Push to talk (Microphone)'
          }
          aria-label={isFinishing ? 'Finishing speech recognition' : isListening ? 'Finish recording and transcribe' : isSpeaking ? 'Interrupt and speak' : 'Start voice input'}
          aria-pressed={isListening}
          className={`shrink-0 p-2 rounded-lg transition-colors disabled:opacity-60 ${
            isListening
              ? 'bg-rose-600 text-white'
              : continuousConversation
                ? 'bg-rose-500/15 text-rose-600 border border-rose-500/40'
                : subtleBtnClass
          }`}
        >
          {isListening ? <span className="text-[11px] font-semibold">{isFinishing ? 'Finishing…' : 'Done'}</span> : <Mic className="w-4 h-4" />}
        </button>

        {/* Immediate Shutdown / Mute Voice Session when live or speaking */}
        {isListening && onCancelVoice && (
          <button type="button" onClick={onCancelVoice} className="shrink-0 px-2 py-1.5 text-[11px] font-medium" aria-label="Cancel recording">Cancel</button>
        )}
        {isSpeaking && !isListening && onStopVoice && (
          <button
            type="button"
            onClick={onStopVoice}
            title="Stop voice & mute immediately"
            aria-label="Stop voice session"
            className="shrink-0 px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors"
          >
            Stop
          </button>
        )}

        {/* Text Input */}
        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => { setText(e.target.value); setShowAlternatives(false); }}
          aria-label="Companio command"
          autoComplete="off"
          placeholder={isListening ? 'Listening...' : 'Ask Companio...'}
          className={`min-w-0 flex-1 bg-transparent border-0 text-[13px] focus:outline-none px-1.5 font-normal ${
            isDark ? 'placeholder-[#8c94a3] text-[#f1f3f7]' : 'placeholder-[#6f7785] text-[#111318]'
          }`}
        />

        {/* On-demand Screen Context Button (compact; only active on click, never background-captures) */}
        {onCaptureScreen && (
          <button
            type="button"
            onClick={isCapturingScreen ? onCancelScreenCapture : onCaptureScreen}
            title={
              isCapturingScreen
                ? 'Cancel screen capture'
                : screenAwarenessEnabled
                  ? 'Inspect active window locally (WinRT OCR + UIA)'
                  : 'Screen awareness is off (click for info)'
            }
            aria-label={isCapturingScreen ? 'Cancel screen capture' : 'Inspect active window'}
            className={`shrink-0 p-2 rounded-lg transition-colors ${
              isCapturingScreen
                ? 'bg-amber-600 text-white'
                : screenContextSummary
                  ? 'bg-zinc-900 text-white'
                  : subtleBtnClass
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Submit Button */}
        <button
          type="submit"
          disabled={!text.trim() || isListening}
          title="Send command (Enter)"
          aria-label="Send command"
          className={`shrink-0 p-2 rounded-lg transition-colors disabled:opacity-30 ${
            isDark
              ? 'bg-[#6c8cff] hover:bg-[#85a0ff] text-[#0d111e]'
              : 'bg-[#3b5bdb] hover:bg-[#2f4cc0] text-white'
          }`}
        >
          <Send className="w-3.5 h-3.5" />
        </button>

        {/* Control Center button */}
        <button
          type="button"
          onClick={onOpenDashboard}
          title="Open Settings Dashboard"
          aria-label="Open Settings Dashboard"
          className={`shrink-0 p-2 rounded-lg transition-colors ${subtleBtnClass}`}
        >
          <Sliders className="w-3.5 h-3.5" />
        </button>

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          title={`Hide Companio (Esc or ${activationShortcut})`}
          aria-label="Hide Companio"
          className={`shrink-0 p-2 rounded-lg transition-colors ${
            isDark
              ? 'bg-[#21252e] hover:bg-rose-950/60 text-[#d3d8e2] hover:text-rose-300'
              : 'bg-[#f0f2f5] hover:bg-rose-50 text-[#454c59] hover:text-rose-600'
          }`}
        >
          <X className="w-3.5 h-3.5 stroke-[2.25]" />
        </button>
      </form>

      {/* Alternative speech matches */}
      {showAlternatives && voiceAlternatives.length > 0 && !isListening && (
        <div className={`mt-2 border-t pt-2 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
          <p className={`mb-1.5 text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Other possible matches — select to correct
          </p>
          <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
            {voiceAlternatives.slice(0, 3).map((alternative, index) => (
              <button
                key={index}
                type="button"
                onClick={() => {
                  setText(alternative);
                  setShowAlternatives(false);
                  inputRef.current?.focus();
                  inputRef.current?.select();
                }}
                className={`max-w-full truncate rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                  isDark
                    ? 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    : 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200'
                }`}
                title={alternative}
              >
                {alternative}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Attached screen context or active local capture bar */}
      {(isCapturingScreen || screenContextSummary) && (
        <div className={`mt-1.5 flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] ${isDark ? 'bg-slate-800/80 text-slate-200' : 'bg-zinc-100 text-zinc-700'}`}>
          <span className="truncate">
            {isCapturingScreen
              ? 'Reading active window locally…'
              : `Screen: ${screenContextSummary?.processName} · ${screenContextSummary?.stale ? 'Stale' : 'Fresh'} (Local)`}
          </span>
          {isCapturingScreen && onCancelScreenCapture ? (
            <button type="button" onClick={onCancelScreenCapture} className="shrink-0 font-semibold text-rose-600 hover:underline">
              Cancel
            </button>
          ) : screenContextSummary && onClearScreenContext ? (
            <button type="button" onClick={onClearScreenContext} className="shrink-0 font-semibold text-slate-500 hover:text-rose-600" aria-label="Clear screen context">
              Clear
            </button>
          ) : null}
        </div>
      )}

      {/* Subtle voice status bar when microphone or continuous voice conversation is active */}
      {(isListening || continuousConversation || onToggleContinuous) && (isListening || continuousConversation) && (
        <div className={`mt-1.5 flex items-center justify-between gap-2 text-[11px] px-1 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
          <span className="flex items-center gap-1.5 truncate">
            <span className={`inline-block w-2 h-2 rounded-full ${isListening ? 'bg-rose-500 animate-pulse' : 'bg-amber-500'}`} />
            {isListening ? 'Microphone live' : continuousConversation ? 'Hands-free conversation on' : ''}
          </span>
          {onToggleContinuous && (
            <button
              type="button"
              onClick={onToggleContinuous}
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                continuousConversation
                  ? 'bg-rose-600/15 text-rose-600 hover:bg-rose-600/25'
                  : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {continuousConversation ? 'End live mode' : 'Go live'}
            </button>
          )}
        </div>
      )}

      {/* History-derived suggestions only: completely hidden when empty */}
      {suggestions.length > 0 && !text.trim() && !isListening && (
        <div
          aria-label="Recent command suggestions"
          className={`flex flex-wrap items-center gap-1.5 mt-2 pt-2 border-t ${isDark ? 'border-[#272b34]' : 'border-black/10'}`}
        >
          {suggestions.slice(0, 3).map((s, idx) => (
            <button
              key={`${idx}-${s}`}
              type="button"
              onClick={() => onSend(s)}
              title={s}
              className={`max-w-[290px] truncate text-[11px] px-2.5 py-1 rounded-lg border transition-colors font-medium ${
                isDark
                  ? 'bg-[#21252e] hover:bg-[#2a2f3a] text-[#d3d8e2] hover:text-white border-[#2e3440]'
                  : 'bg-[#f6f7f9] hover:bg-[#edf0f5] text-[#454c59] hover:text-[#111318] border-black/10'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
