import React from 'react';
import { TaskPlan, CharacterState } from '../../types';
import { AudioVisualizer } from './AudioVisualizer';
import { CheckCircle2, AlertCircle, Square, LoaderCircle, Mic2, Moon, HelpCircle, RotateCcw } from 'lucide-react';

interface Props {
  text: string;
  state: CharacterState;
  activePlan?: TaskPlan | null;
  onCancel?: () => void;
  onRetry?: () => void;
  audioLevel?: number;
  isStreaming?: boolean;
  isProcessing?: boolean;
  isDark?: boolean;
}

export const SpeechBubble: React.FC<Props> = ({
  text,
  state,
  activePlan,
  onCancel,
  onRetry,
  isStreaming = false,
  isProcessing = false,
  isDark = false
}) => {
  if (!text && !activePlan && !isProcessing && (state === 'idle' || state === 'waking')) return null;

  const isClarification = activePlan?.clarificationNeeded === true;
  const isExecuting = activePlan?.status === 'executing';
  const isStopped = activePlan?.status === 'cancelled';
  const isFailed = !isClarification && !isStopped && (activePlan?.status === 'failed' || state === 'confused' || state === 'failure');
  const isCompleted = !isClarification && !!(activePlan && activePlan.steps.length > 0 && activePlan.status === 'completed');
  const isListening = state === 'listening';
  const isThinking = state === 'thinking';
  const sourceLabel = activePlan?.source === 'managed_local' || activePlan?.source === 'external_local'
    ? 'Local AI'
    : activePlan?.source === 'cloud'
      ? 'Cloud AI'
      : activePlan?.source === 'builtin'
        ? 'Basic'
        : null;

  const bodyText = text || (isExecuting ? activePlan?.steps[activePlan?.currentStepIndex ?? 0]?.description : '');

  return (
    <div
      className="companio-speech relative w-full"
      role="status"
      aria-live="polite"
      aria-atomic="false"
    >
      <div className="overlay-response">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wide">
          <div className="flex items-center gap-1.5">
            {isExecuting ? (
              <><LoaderCircle className="h-3.5 w-3.5 animate-spin text-zinc-500" /><span className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>Working</span></>
            ) : isThinking ? (
              <><LoaderCircle className="h-3.5 w-3.5 animate-spin text-zinc-500" /><span className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>Thinking</span></>
            ) : isClarification ? (
              <><HelpCircle className="h-3.5 w-3.5 text-amber-500" /><span className={isDark ? 'text-amber-300' : 'text-amber-700'}>Clarification</span></>
            ) : isListening ? (
              <><Mic2 className="h-3.5 w-3.5 text-zinc-400" /><span className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>Listening</span></>
            ) : isStopped ? (
              <><Square className="h-3.5 w-3.5 text-zinc-400" /><span className={isDark ? 'text-zinc-300' : 'text-zinc-700'}>Stopped</span></>
            ) : isFailed ? (
              <><AlertCircle className="h-3.5 w-3.5 text-rose-500" /><span className={isDark ? 'text-rose-400' : 'text-rose-700'}>Oops</span></>
            ) : isCompleted ? (
              <><CheckCircle2 className="h-3.5 w-3.5 text-zinc-500" /><span className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>Done</span></>
            ) : state === 'sleeping' ? (
              <><Moon className="h-3.5 w-3.5 text-zinc-400" /><span className={isDark ? 'text-zinc-300' : 'text-zinc-600'}>Resting</span></>
            ) : <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>Companio</span>}
          </div>
          <div className="flex items-center gap-2">
            {sourceLabel && !isListening && state !== 'sleeping' && (
              <span className={`text-[10px] font-medium ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                {sourceLabel}
              </span>
            )}
            {(state === 'talking' || isListening) && <AudioVisualizer active={true} color={isDark ? 'bg-zinc-200' : 'bg-zinc-900'} />}
            {(isExecuting || isProcessing) && onCancel && (
              <button type="button" onClick={onCancel} title="Stop the current task"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  isDark
                    ? 'border-rose-800 bg-rose-950/60 text-rose-300 hover:bg-rose-900/70'
                    : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                }`}>
                <Square className="h-2.5 w-2.5 fill-current" /> Stop
              </button>
            )}
            {isFailed && onRetry && (
              <button type="button" onClick={onRetry} title="Retry this command"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  isDark
                    ? 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    : 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200'
                }`}>
                <RotateCcw className="h-2.5 w-2.5" /> Retry
              </button>
            )}
          </div>
        </div>
        <p className={`whitespace-pre-wrap break-words text-[13px] font-normal leading-[1.55] select-text ${
          isDark ? 'text-zinc-100' : 'text-zinc-800'
        }`}>
          {bodyText}
          {isStreaming && <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle bg-zinc-500 animate-pulse" aria-hidden="true" />}
        </p>
        {activePlan?.understood && (
          <p className={`mt-1.5 text-[11px] leading-snug ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>I understood: {activePlan.understood}</p>
        )}
        {activePlan?.recoveryHint && (
          <p className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
            isFailed
              ? (isDark ? 'border-amber-800/80 bg-amber-950/50 text-amber-200' : 'border-amber-200 bg-amber-50/70 text-amber-900')
              : (isDark ? 'border-zinc-800 bg-zinc-900/60 text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700')
          }`}>
            {activePlan.recoveryHint.startsWith('On-device AI unavailable') ? 'Replied in Basic mode.' : activePlan.recoveryHint}
          </p>
        )}
        {activePlan && activePlan.steps.length > 1 && (isExecuting || activePlan.status === 'planning' || activePlan.status === 'failed' || activePlan.status === 'cancelled') && (
          <div className={`mt-2.5 space-y-1 border-t pt-2 ${isDark ? 'border-neutral-800' : 'border-neutral-100'}`}>
            {activePlan.steps.map((step, idx) => (
              <div key={step.id} className="flex items-start justify-between gap-3 text-xs">
                <span className={`min-w-0 break-words ${isDark ? 'text-neutral-300' : 'text-neutral-600'}`}>{idx + 1}. {step.description}</span>
                <span className={`shrink-0 font-medium ${isDark ? 'text-neutral-400' : 'text-neutral-500'}`}>
                  {step.status === 'success' ? 'Done' : step.status === 'running' ? 'Working' : step.status === 'failed' ? (step.result?.success ? 'Unverified' : 'Failed') : step.status === 'cancelled' ? 'Not continued' : 'Queued'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
