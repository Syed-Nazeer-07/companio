import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Mic, Monitor, ArrowUp, Square, Crop, ClipboardList, Copy, Check } from 'lucide-react';
import { buildCommandSuggestions, CommandSuggestion, evaluateQuickPreview } from '../../services/quickPreview';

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
  autocompleteItems?: { workspaces: string[]; routines: string[]; apps: string[] };
  onSnipRegion?: () => void;
  onOpenClipboard?: () => void;
  isDark?: boolean;
}

const PREVIEW_KIND_LABEL = {
  math: 'Math',
  unit: 'Unit',
  timezone: 'Time'
} as const;

const SUGGESTION_KIND_LABEL = {
  slash: 'Slash',
  workspace: 'Workspace',
  routine: 'Routine',
  app: 'App'
} as const;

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
  autocompleteItems,
  onSnipRegion,
  onOpenClipboard,
  isDark = false
}) => {
  const [text, setText] = useState('');
  const [showAlternatives, setShowAlternatives] = useState(true);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [autocompleteDismissed, setAutocompleteDismissed] = useState(false);
  const [previewCopied, setPreviewCopied] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (incomingDraft) {
      setText(incomingDraft.text);
      setShowAlternatives(false);
      setAutocompleteDismissed(true);
      inputRef.current?.focus();
    }
  }, [incomingDraft]);

  // A native transcription is only a draft, never authorization to run a
  // Windows command. The user can correct it before pressing Enter.
  useEffect(() => {
    if (voiceTranscript?.trim()) {
      setShowAlternatives(true);
      setAutocompleteDismissed(true);
      setText(voiceTranscript.trim().slice(0, 4000));
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [voiceTranscript]);

  // The overlay owns Escape once.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const quickPreview = useMemo(() => evaluateQuickPreview(text), [text]);

  useEffect(() => {
    setPreviewCopied(false);
  }, [quickPreview?.value]);

  const showAutocompleteQuery = text.trim().length >= 1 || text.trimStart().startsWith('/');
  const autocompleteList = useMemo(() => {
    if (!showAutocompleteQuery || isListening || isProcessing || autocompleteDismissed) {
      return [];
    }
    return buildCommandSuggestions(text, autocompleteItems || {});
  }, [showAutocompleteQuery, isListening, isProcessing, autocompleteDismissed, text, autocompleteItems]);

  const safeActiveIndex = autocompleteList.length > 0
    ? Math.min(activeSuggestion, autocompleteList.length - 1)
    : 0;

  const applySuggestion = (item: CommandSuggestion) => {
    if (item.kind === 'slash' && item.label === '/snip' && onSnipRegion) {
      setText('');
      setAutocompleteDismissed(true);
      setActiveSuggestion(0);
      onSnipRegion();
      return;
    }
    if (item.kind === 'slash' && item.label === '/clip' && onOpenClipboard) {
      setText('');
      setAutocompleteDismissed(true);
      setActiveSuggestion(0);
      onOpenClipboard();
      return;
    }
    setText(item.command.slice(0, 4000));
    setShowAlternatives(false);
    setAutocompleteDismissed(true);
    setActiveSuggestion(0);
    inputRef.current?.focus();
  };

  const handleCopyPreview = async () => {
    if (!quickPreview) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(quickPreview.value);
        setPreviewCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setPreviewCopied(false), 1500);
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim() && !isListening && !isProcessing && !isCapturingScreen) {
      onSend(text.trim());
      setText('');
      setAutocompleteDismissed(true);
      setActiveSuggestion(0);
    }
  };

  return (
    <div className="companio-input">
      <form onSubmit={handleSubmit} className="overlay-composer">
        <textarea ref={inputRef} rows={2} maxLength={4000} value={text}
          onChange={e => {
            setText(e.target.value);
            setShowAlternatives(false);
            setAutocompleteDismissed(false);
            setActiveSuggestion(0);
          }}
          aria-label="Companio command" autoComplete="off"
          aria-autocomplete={autocompleteList.length > 0 ? 'list' : undefined}
          aria-expanded={autocompleteList.length > 0}
          placeholder={isListening ? 'Listening…' : 'Ask Companio...'}
          onKeyDown={e => {
            if (autocompleteList.length > 0 && !e.nativeEvent.isComposing) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveSuggestion(prev => (prev + 1) % autocompleteList.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveSuggestion(prev => (prev - 1 + autocompleteList.length) % autocompleteList.length);
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                applySuggestion(autocompleteList[safeActiveIndex]);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              handleSubmit(e);
            }
          }} />

        {quickPreview && !isListening && (
          <div
            role="status"
            aria-live="polite"
            className="mb-1.5 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12px]"
            style={{
              background: 'var(--studio-surface-2)',
              border: '1px solid var(--studio-border-strong)',
              color: 'var(--studio-ink)'
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                style={{
                  background: 'var(--studio-surface)',
                  color: 'var(--studio-muted)',
                  border: '1px solid var(--studio-border)'
                }}
              >
                {PREVIEW_KIND_LABEL[quickPreview.kind]}
              </span>
              <span className="truncate text-[11.5px]" style={{ color: 'var(--studio-muted)' }}>
                {quickPreview.label} =
              </span>
              <strong className="truncate font-semibold">{quickPreview.value}</strong>
            </div>
            <button
              type="button"
              onClick={handleCopyPreview}
              aria-label={previewCopied ? 'Copied preview result' : 'Copy preview result'}
              title={previewCopied ? 'Copied' : 'Copy result'}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--studio-surface-3)]"
              style={{
                background: 'var(--studio-surface)',
                color: previewCopied ? 'var(--studio-success)' : 'var(--studio-ink)',
                border: '1px solid var(--studio-border)'
              }}
            >
              {previewCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {previewCopied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}

        {autocompleteList.length > 0 && (
          <div
            role="listbox"
            aria-label="Command suggestions"
            className="mb-1.5 max-h-44 overflow-y-auto rounded-lg py-1"
            style={{
              background: 'var(--studio-surface)',
              border: '1px solid var(--studio-border-strong)'
            }}
          >
            {autocompleteList.map((item, index) => {
              const selected = index === safeActiveIndex;
              return (
                <button
                  key={`${item.kind}-${item.label}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveSuggestion(index)}
                  onClick={() => applySuggestion(item)}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors"
                  style={{
                    background: selected ? 'var(--studio-surface-2)' : 'transparent',
                    color: 'var(--studio-ink)'
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        background: 'var(--studio-bg)',
                        color: 'var(--studio-muted)',
                        border: '1px solid var(--studio-border)'
                      }}
                    >
                      {SUGGESTION_KIND_LABEL[item.kind]}
                    </span>
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="shrink-0 truncate text-[11px]" style={{ color: 'var(--studio-muted)' }}>
                    {item.hint || item.command}
                  </span>
                </button>
              );
            })}
          </div>
        )}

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
            {onSnipRegion && !isListening && (
              <button type="button" onClick={onSnipRegion}
                aria-label="Snip screen region"
                title="Snip a region of the screen"
                className="overlay-icon-button">
                <Crop className="w-4 h-4" />
              </button>
            )}
            {onOpenClipboard && !isListening && (
              <button type="button" onClick={onOpenClipboard}
                aria-label="Open clipboard history"
                title="Clipboard history"
                className="overlay-icon-button">
                <ClipboardList className="w-4 h-4" />
              </button>
            )}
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
                  setAutocompleteDismissed(true);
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
              onClick={() => { setText(s.slice(0, 4000)); setAutocompleteDismissed(true); inputRef.current?.focus(); }}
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
