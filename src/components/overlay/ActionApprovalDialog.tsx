import React, { useRef } from 'react';
import { ShieldCheck, X, Play } from 'lucide-react';
import type { TaskPlan } from '../../types';

interface ActionApprovalDialogProps {
  plan: TaskPlan;
  onApprove: () => void;
  onCancel: () => void;
}

// Approval is a separate user interaction. Model text cannot trigger Run.
export const ActionApprovalDialog: React.FC<ActionApprovalDialogProps> = ({
  plan, onApprove, onCancel
}) => {
  const dialogRef = useRef<HTMLElement>(null);
  const handleKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== 'Tab') return;
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), summary') || []);
    const first = items[0], last = items[items.length-1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  return (
  <div data-companio-interactive="true" className="pointer-events-auto absolute inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-[3px]">
    <section
      ref={dialogRef} onKeyDown={handleKeys}
      role="dialog"
      aria-modal="true"
      aria-labelledby="companio-approval-title"
      aria-describedby="companio-approval-description"
      className="flex max-h-[95%] w-full max-w-[330px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
    >
      <header className="flex items-start gap-3 border-b border-zinc-200 px-4 py-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-900">
          <ShieldCheck size={19} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="companio-approval-title" className="text-sm font-bold">Review this task</h2>
          <p id="companio-approval-description" className="mt-0.5 text-[11px] leading-relaxed text-zinc-600">
            {plan.steps.some(step => step.tool === 'win.agent.run') ? 'Review the scope. Companio will ask before each action.' : 'Nothing has run yet. Review these actions before proceeding.'}
          </p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Cancel actions"
          className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-800">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="px-4 py-2 border-b border-zinc-200">
        <p className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">{plan.intent==='local_ai_actions'?'Local model proposal':'Requested actions'}</p>
        <p className="mt-1 text-xs text-zinc-800 break-words max-h-14 overflow-y-auto">{plan.query}</p>
      </div>
      <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5" aria-label="Actions requiring approval">
        {plan.steps.map((step, index) => (
          <li key={step.id} className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5">
            <div className="flex items-start gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-200/80 text-[10px] font-bold text-zinc-900">
                {index + 1}
              </span>
              <p className="text-xs font-semibold leading-snug">{step.description}</p>
            </div>
            <details className="mt-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-zinc-600">
              <summary className="cursor-pointer text-[10px] font-semibold">Technical details</summary>
              <code className="mt-2 block break-all text-[10px] font-semibold text-zinc-900">{step.tool}</code>
              <pre className="mt-1 whitespace-pre-wrap break-all text-[10px] leading-snug">
                {JSON.stringify(step.params, null, 2)}
              </pre>
            </details>
          </li>
        ))}
      </ol>
      <p className="px-4 pb-2 text-[10px] leading-relaxed text-zinc-600">{plan.steps.some(step => step.tool === 'win.agent.run') ? 'Local AI only. Up to six actions. You must confirm the final outcome.' : 'Actions run in order. A failed or unverified action stops the remaining steps; Windows launch requests only verify handoff.'}</p>
      <footer className="flex gap-2 border-t border-zinc-200 bg-white p-3">
        <button type="button" autoFocus onClick={onCancel}
          className="flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs font-bold text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-800 focus-visible:ring-offset-1">
          Cancel
        </button>
        <button type="button" onClick={onApprove}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2.5 text-xs font-bold text-white hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-800 focus-visible:ring-offset-1">
          <Play size={13} aria-hidden="true" />
          {plan.steps.some(step => step.tool === 'win.agent.run') ? 'Start reviewed task' : 'Run ' + plan.steps.length + (plan.steps.length === 1 ? ' action' : ' actions')}
        </button>
      </footer>
    </section>
  </div>
  );
};
