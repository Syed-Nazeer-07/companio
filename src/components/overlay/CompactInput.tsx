import React, { useState, useRef, useEffect } from 'react';
import { Mic, Monitor, ArrowUp, Square } from 'lucide-react';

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
  incomingDraft?: { text: string } | null;
  isProcessing?: boolean;
  suggestions?: string[];
  voiceTranscript?: string | null;
  voiceAlternatives?: string[];
  screenAwarenessEnabled?: boolean;
  isCapturingScreen?: boolean;
  screenContextSummary?: { processName: string; windowTitle: string; stale?: boolean; sourceLabel?: string } | null;
  onCaptureScreen?: () => void;
  onCancelScreenCapture?: () => void;
  onClearScreenContext?: () => void;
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
  incomingDraft,
  isProcessing = false,
  suggestions = [],
  voiceTranscript,
  voiceAlternatives = [],
  screenAwarenessEnabled = false,
  isCapturingScreen = false,
  screenContextSummary = null,
  onCaptureScreen,
  onCancelScreenCapture,
  onClearScreenContext,
  isDark = false
}) => {
  const [text, setText] = useState('');
  const [showAlternatives, setShowAlternatives] = useState(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (incomingDraft) { setText(incomingDraft.text); setShowAlternatives(false); inputRef.current?.focus(); }
  }, [incomingDraft]);

  // A native transcription is only a draft, never authorization to run a
  // Windows command. The user can correct it before pressing Enter.
  useEffect(() => {
    if (voiceTranscript?.trim()) {
      setShowAlternatives(true);
      setText(voiceTranscript.trim().slice(0, 4000));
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
    if (text.trim() && !isListening && !isProcessing && !isCapturingScreen) {
      onSend(text.trim());
      setText('');
    }
  };

  return (
    <div className="companio-input">
      <form onSubmit={handleSubmit} className="overlay-composer">
        <textarea ref={inputRef} rows={2} maxLength={4000} value={text}
          onChange={e => { setText(e.target.value); setShowAlternatives(false); }}
          aria-label="Companio command" autoComplete="off"
          placeholder={isListening ? 'Listening…' : 'Ask Companio...'}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              handleSubmit(e);
            }
          }} />
        <div className="overlay-composer-toolbar">
          <div className="overlay-composer-tools">
            <button type="button" onClick={isListening && onFinishVoice ? onFinishVoice : onVoiceToggle}
              disabled={isFinishing} aria-pressed={isListening}
              aria-label={isFinishing ? 'Finishing speech recognition' : isListening ? 'Finish recording and transcribe' : isSpeaking || isProcessing ? 'Interrupt and speak' : 'Start voice input'}
              title={isListening ? 'Finish recording and transcribe' : 'Start voice input'}
              className={'overlay-icon-button ' + (isListening ? 'overlay-mic-live' : continuousConversation ? 'overlay-tool-active' : '')}>
              {isListening ? <><Square className="w-3 h-3 fill-current" />{isFinishing ? 'Finishing…' : 'Done'}</> : <Mic className="w-4 h-4" />}
            </button>
            {isListening && onCancelVoice && <button type="button" className="overlay-text-button" onClick={onCancelVoice} aria-label="Cancel recording">Cancel</button>}
            {isSpeaking && !isListening && onStopVoice && <button type="button" className="overlay-text-button" onClick={onStopVoice} aria-label="Stop voice session">Mute reply</button>}
            {onCaptureScreen && !isListening && <button type="button" onClick={isCapturingScreen ? onCancelScreenCapture : onCaptureScreen}
              aria-pressed={Boolean(screenContextSummary || isCapturingScreen)} aria-label={isCapturingScreen ? 'Cancel screen capture' : 'Inspect active window'}
              title={screenAwarenessEnabled ? 'Inspect active window locally' : 'Screen awareness is off (click for info)'}
              className={'overlay-icon-button ' + (isCapturingScreen || screenContextSummary ? 'overlay-tool-active' : '')}>
              <Monitor className="w-4 h-4" />
            </button>}
          </div>
          <span className="overlay-composer-hint">{isListening ? 'Listening' : isCapturingScreen ? 'Reading screen' : isProcessing ? 'Working…' : 'Enter to send'}</span>
          <button type="submit" title="Send command (Enter)" aria-label="Send command" disabled={!text.trim() || isListening || isProcessing || isCapturingScreen}
            className="overlay-send-button"><ArrowUp className="h-4 w-4" /></button>
        </div>
      </form>

      {/* Alternative speech matches */}
      {showAlternatives && voiceAlternatives.length > 0 && !isListening && (
        <div className={`mt-2 border-t pt-2 ${isDark ? 'border-neutral-800' : 'border-neutral-100'}`}>
          <p className={`mb-1.5 text-[11px] ${isDark ? 'text-neutral-400' : 'text-neutral-500'}`}>
            Other possible matches — select to correct
          </p>
          <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
            {voiceAlternatives.slice(0, 3).map((alternative, index) => (
              <button
                key={index}
                type="button"
                onClick={() => {
                  setText(alternative.slice(0, 4000));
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
        <div className={`mt-1.5 flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] ${isDark ? 'bg-neutral-800/80 text-neutral-200' : 'bg-zinc-100 text-zinc-700'}`}>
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
            <button type="button" onClick={onClearScreenContext} className="shrink-0 font-semibold text-neutral-500 hover:text-rose-600" aria-label="Clear screen context">
              Clear
            </button>
          ) : null}
        </div>
      )}

      {/* Subtle voice status bar when microphone or continuous voice conversation is active */}
      {(isListening || continuousConversation || onToggleContinuous) && (isListening || continuousConversation) && (
        <div className={`mt-1.5 flex items-center justify-between gap-2 text-[11px] px-1 ${isDark ? 'text-neutral-300' : 'text-neutral-600'}`}>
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
                  : isDark ? 'bg-neutral-800 text-neutral-300' : 'bg-neutral-100 text-neutral-600'
              }`}
            >
              {continuousConversation ? 'End live mode' : 'Go live'}
            </button>
          )}
        </div>
      )}

      {/* History-derived suggestions only: completely hidden when empty */}
      {suggestions.length > 0 && !text.trim() && !isListening && !isProcessing && (
        <div
          aria-label="Recent command suggestions"
          className={`flex flex-wrap items-center gap-1.5 mt-2 pt-2 border-t ${isDark ? 'border-[var(--studio-border)]' : 'border-[var(--studio-border)]'}`}
        >
          {suggestions.slice(0, 3).map((s, idx) => (
            <button
              key={`${idx}-${s}`}
              type="button"
              onClick={() => { setText(s.slice(0, 4000)); inputRef.current?.focus(); }}
              title={s}
              className={`max-w-[290px] truncate text-[11px] px-2.5 py-1 rounded-lg border transition-colors font-medium ${
                isDark
                  ? 'bg-[var(--studio-surface-2)] hover:bg-[var(--studio-surface-3)] text-[var(--studio-ink)] border-[var(--studio-border)]'
                  : 'bg-[var(--studio-surface-2)] hover:bg-[var(--studio-surface-3)] text-[var(--studio-ink)] border-[var(--studio-border)]'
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
