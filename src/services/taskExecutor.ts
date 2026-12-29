import { TaskPlan } from '../types';
import { desktopBridge } from './desktopBridge';
import { dbService } from './dbService';
import { describeWhen } from './dailyParser';
import { getDelightfulSuccessMessage, verifiedOutcome } from './taskVerification';
import { classifyFailureRecovery } from './failureRecovery';

// Never let a slow external process freeze Companio indefinitely. A timed-out
// Windows action may still complete, so the caller must NOT retry it silently.
export async function runWithActionDeadline<T>(
  run: () => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal
): Promise<{kind:'done';value:T}|{kind:'timeout'}|{kind:'cancelled'}|{kind:'error';error:unknown}> {
  if(signal.aborted) return {kind:'cancelled'};
  if(!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) {
    return {kind:'error',error:Error('Invalid action timeout.')};
  }
  let operation:Promise<T>;
  try { operation=Promise.resolve(run()); }
  catch(error) { return {kind:'error',error}; }
  let timer:ReturnType<typeof setTimeout>|undefined;
  let abortListener:(()=>void)|undefined;
  const control=new Promise<{kind:'timeout'}|{kind:'cancelled'}>(resolve=>{
    timer=setTimeout(()=>resolve({kind:'timeout'}),timeoutMs);
    abortListener=()=>resolve({kind:'cancelled'});
    signal.addEventListener('abort',abortListener,{once:true});
    if(signal.aborted) abortListener();
  });
  const settled=operation.then(
    value=>({kind:'done' as const,value}),
    error=>({kind:'error' as const,error})
  );
  try { return await Promise.race([control,settled]); }
  finally {
    if(timer!==undefined)clearTimeout(timer);
    if(abortListener)signal.removeEventListener('abort',abortListener);
  }
}
export function actionTimeoutMs(tool:string):number {
  // Playback verification includes YouTube hydration; no broad 90-second
  // permission for ordinary app launches or default-browser handoffs.
  if(tool==='browser.youtube.search_and_play')return 90000;
  if(tool==='browser.open_tabs')return 60000;
  if(tool==='win.agent.run'||tool==='win.agent.cloud')return 300000;
  if(tool.startsWith('win.uia.')||tool.startsWith('browser.interact.')||tool.startsWith('browser.tab.'))return 90000;
  return 30000;
}

export class TaskExecutor {
  private activeAbortController: AbortController | null = null;
  private activeComputerTaskId: string | null = null;
  private nativeInFlight: Promise<unknown> | null = null;
  private activePomodoroTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; label: string; minutes: number; endsAt: number }>();

  // Emergency Cancel
  cancelActiveTask() {
    if (this.activeAbortController && !this.activeAbortController.signal.aborted) {
      this.activeAbortController.abort();
      if (this.activeComputerTaskId) void desktopBridge.cancelComputerTask?.(this.activeComputerTaskId).catch(() => {});
      return true;
    }
    return false;
  }

  async executePlan(
    plan: TaskPlan, 
    onProgress: (updatedPlan: TaskPlan) => void
  ): Promise<TaskPlan> {
    if (this.nativeInFlight && !this.activeAbortController) throw new Error('A previous Windows action has not returned. Check its outcome before starting another command.');
    if (this.activeAbortController) throw new Error('Another task is still settling. Wait before starting a new action.');
    if (plan.steps.length > 0 && (plan.status !== 'planning' || plan.steps.some(step => step.status !== 'pending'))) {
      throw new Error('This task was already started. Request a fresh plan rather than replaying it.');
    }
    if (plan.steps.length === 0) {
      plan.status = 'completed';
      onProgress({ ...plan });
      return plan;
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    const { signal } = controller;
    const publish = () => onProgress({ ...plan, steps: plan.steps.map(step => ({ ...step })) });
    const stopRemaining = (index: number) => {
      for (const step of plan.steps.slice(index)) if (step.status === 'pending') step.status = 'cancelled';
    };
    const fail = (index: number, reason: string) => {
      stopRemaining(index + 1);
      plan.status = 'failed';
      const verified = plan.steps.slice(0, index).filter(step => step.status === 'success' && !step.result?.handoffOnly).length;
      const handedOff = plan.steps.slice(0, index).filter(step => step.status === 'success' && step.result?.handoffOnly).length;
      const remaining = plan.steps.length - index - 1;
      plan.error = `${reason}${verified ? ` ${verified} earlier step(s) verified.` : ''}${handedOff ? ` ${handedOff} earlier request(s) handed off to Windows.` : ''}${remaining ? ` ${remaining} remaining step(s) were not run.` : ''}`;
      const recovery = classifyFailureRecovery(plan.steps[index]?.tool || '', reason);
      plan.recoveryHint = recovery.hint;
      // Do not replay completed writes/settings just because a later step failed.
      plan.retryable = recovery.retryable && index === 0;
      if (index > 0) plan.recoveryHint = 'Earlier actions may already have changed your desktop. Review the task, then request only the remaining actions. ' + recovery.hint;
    };

    // Release the active controller on every outcome, including early failure
    // and cancellation; otherwise old requests look live after completion.
    try {
    plan.status = 'executing';
    publish();
    // One window that will not open does not stop the rest of a layout.
    const unopened: string[] = [];

    for (let i = 0; i < plan.steps.length; i++) {
      if (signal.aborted) {
        plan.status = 'cancelled';
        plan.error = 'Task was cancelled by the user.';
        for (let j = i; j < plan.steps.length; j++) {
          plan.steps[j].status = 'cancelled';
        }
        publish();
        return plan;
      }

      const step = plan.steps[i];
      plan.currentStepIndex = i;
      step.status = 'running';
      publish();

      const startTime = Date.now();
      try {
        let result: any;
        if (step.tool === 'utility.pomodoro.start') {
          const mins = step.params?.minutes ?? 25;
          if (!Number.isInteger(mins) || mins < 1 || mins > 180) {
            throw new Error('Choose a focus duration of 1–180 minutes.');
          }
          if (typeof Notification === 'undefined') {
            throw new Error('Focus reminder requires notification support.');
          }
          let permission = Notification.permission;
          if (permission === 'default' && typeof Notification.requestPermission === 'function') {
            permission = await Notification.requestPermission();
          }
          if (permission !== 'granted') {
            throw new Error('Focus reminder requires notification permission. Enable notifications and try again.');
          }
          const timerHandle = setTimeout(() => {
            this.activePomodoroTimers.delete(timerHandle);
            new Notification('Companio Focus Mode Completed!', {
              body: `Great job! Your ${mins}-minute focus session has ended. Time for a well-deserved stretch break!`
            });
          }, mins * 60 * 1000);
          this.activePomodoroTimers.add(timerHandle);
          result = {
            success: true,
            message: `Focus session started for ${mins} minutes! Time to shine`,
            verified: true
          };
        } else if (step.tool === 'utility.notes.add') {
          const note = step.params?.note || '';
          const saved = await dbService.addNote(note);
          result = {
            success: saved.success,
            message: saved.success ? `Saved note: "${note}" (${saved.count} total note${saved.count === 1 ? '' : 's'})`
              : 'The note was not saved.',
            error: saved.error,
            verified: saved.success
          };
        } else if (step.tool === 'utility.notes.read') {
          const notes = dbService.getNotes();
          const msg = notes.length > 0
            ? `Here are your notes:\n` + notes.map((n, idx) => `${idx + 1}. ${n}`).join('\n')
            : `Your notes are currently empty! Tell me "take a note: ..." to save one anytime`;
          result = {
            success: true,
            message: msg,
            verified: true
          };
        } else if (step.tool === 'utility.notes.clear') {
          const cleared = await dbService.clearNotes();
          result = {
            success: cleared.success,
            message: cleared.success ? 'All notes cleared!' : 'Notes could not be cleared.',
            error: cleared.error,
            verified: cleared.success
          };
        } else if (step.tool === 'utility.memory.add') {
          const content = step.params?.content || '';
          const category = step.params?.category || 'fact';
          const saved = await dbService.addMemory({ content, category });
          result = {
            success: saved.success,
            message: saved.success ? `Saved to memory [${category}]: "${saved.item?.content || content}".` : 'Memory could not be saved.',
            error: saved.error,
            verified: saved.success
          };
        } else if (step.tool === 'utility.memory.list') {
          const items = await dbService.getMemories();
          const msg = items.length > 0
            ? `Saved long-term memory (${items.length}):\n` + items.slice(0, 8).map((m, idx) => `${idx + 1}. [${m.category}${m.pinned ? ', pinned' : ''}${m.enabled ? '' : ', paused'}] ${m.content}`).join('\n')
            : 'No long-term memories are saved yet. Tell me "save to memory: ..." or manage them in History & Logs.';
          result = { success: true, message: msg, verified: true };
        } else if (step.tool === 'utility.workspace.save') {
          const saved = await desktopBridge.saveWorkspace({ name: step.params.name, items: step.params.items });
          result = {
            success: saved.success,
            verified: saved.success,
            message: 'Saved. Say “launch my ' + step.params.name + ' workspace”.',
            error: saved.error
          };
        } else if (step.tool === 'utility.reminder.add') {
          const saved = await desktopBridge.addReminder({ text: step.params.text, at: step.params.at, repeat: step.params.repeat });
          result = {
            success: saved.success, verified: saved.success, error: saved.error,
            message: saved.reminder ? 'I’ll remind you ' + describeWhen(saved.reminder.at, saved.reminder.repeat) + ': ' + saved.reminder.text + ' ⏰' : ''
          };
        } else if (step.tool === 'utility.reminder.cancel') {
          const cancelled = await desktopBridge.cancelReminder(String(step.params.query));
          result = {
            success: cancelled.success, verified: cancelled.success, error: cancelled.error,
            message: 'Cancelled: ' + (cancelled.removed || []).map(item => item.text).join(', ') + '.'
          };
        } else if (step.tool === 'utility.reminder.list') {
          const { reminders, routines } = await desktopBridge.listSchedule();
          const lines = [
            ...reminders.map(item => '⏰ ' + item.text + ', ' + describeWhen(item.at, item.repeat)),
            ...routines.map(item => '🔁 ' + item.name + (item.time ? ', ' + (item.repeat === 'weekdays' ? 'weekdays' : 'daily') + ' at ' + item.time : ''))
          ];
          result = { success: true, verified: true, message: lines.length ? lines.join('\n') : 'You have no reminders or routines yet.' };
        } else if (step.tool === 'utility.routine.save') {
          const saved = await desktopBridge.saveRoutine({ name: step.params.name, commands: step.params.commands, time: step.params.time, repeat: step.params.repeat });
          result = {
            success: saved.success, verified: saved.success, error: saved.error,
            message: 'Saved. Say “' + step.params.name + '”' + (step.params.time ? ', or I’ll run it at ' + step.params.time : '') + '.'
          };
        } else if (step.tool === 'utility.routine.delete') {
          const removed = await desktopBridge.deleteRoutine(step.params.name);
          result = { success: removed.success, verified: removed.success, error: removed.error, message: 'Deleted the ' + step.params.name + ' routine.' };
        } else if (step.tool === 'utility.workspace.capture') {
          const captured = await desktopBridge.captureWorkspace(step.params.name, step.params.replace === true);
          result = { success: captured.success, verified: captured.success, error: captured.error, message: captured.message };
        } else if (step.tool === 'utility.memory.forget') {
          const topic = String(step.params?.topic || '').trim().toLowerCase();
          if (topic.length < 2) throw Error('Specify the exact memory topic to forget.');
          const items = await dbService.getMemories();
          const matches = items.filter(m => m.content.toLowerCase().includes(topic));
          if (!matches.length) {
            result = { success: false, verified: false, error: `No saved memory matched "${step.params?.topic || ''}".` };
          } else {
            let deletedCount = 0;
            for (const item of matches) {
              const del = await dbService.deleteMemory(item.id);
              if (del.success && del.removed) deletedCount++;
            }
            result = {
              success: deletedCount > 0,
              verified: deletedCount > 0,
              message: `Forgot ${deletedCount} saved ${deletedCount === 1 ? 'memory' : 'memories'} matching "${step.params?.topic || ''}".`
            };
          }
        } else if (step.tool === 'utility.memory.clear') {
          const cleared = await dbService.clearMemories();
          result = {
            success: cleared.success,
            verified: cleared.success,
            message: cleared.success ? 'All saved memories cleared.' : 'Could not clear saved memory.',
            error: cleared.error
          };
        } else if (step.tool === 'utility.timer.create' || step.tool === 'utility.timer.update') {
          const mins = Number(step.params?.minutes);
          if (!Number.isInteger(mins) || mins < 1 || mins > 480) {
            throw new Error('Choose a reminder duration between 1 and 480 minutes.');
          }
          let label = String(step.params?.label || 'Reminder').trim().slice(0, 80) || 'Reminder';
          let key = label.toLowerCase();
          if (step.tool === 'utility.timer.update') {
            // Updating one reminder must not cancel unrelated timers.
            if (!this.activeTimers.has(key) && this.activeTimers.size === 1 && key === 'reminder') {
              key = this.activeTimers.keys().next().value!;
              label = this.activeTimers.get(key)!.label;
            }
            const existing = this.activeTimers.get(key);
            if (!existing) throw Error('No matching active timer. Name the timer or create a new one.');
            clearTimeout(existing.timer);
            this.activeTimers.delete(key);
          } else if (this.activeTimers.has(key)) {
            clearTimeout(this.activeTimers.get(key)!.timer);
          }
          const timerHandle = setTimeout(() => {
            this.activeTimers.delete(key);
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(`Companio Reminder: ${label}`, {
                body: `Your ${mins}-minute timer has finished.`
              });
            }
          }, mins * 60 * 1000);
          if (typeof (timerHandle as any).unref === 'function') {
            (timerHandle as any).unref();
          }
          this.activeTimers.set(key, { timer: timerHandle, label, minutes: mins, endsAt: Date.now() + mins * 60 * 1000 });
          result = {
            success: true,
            verified: true,
            message: step.tool === 'utility.timer.update'
              ? `Updated reminder timer to ${mins} minutes (${label}).`
              : `Set a ${mins}-minute reminder timer (${label}).`
          };
        } else if (step.tool === 'utility.time.now') {
          const now = new Date();
          result = {
            success: true,
            verified: true,
            message: `It is ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} on ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}.`
          };
        } else if (step.tool === 'utility.companion.sleep' || step.tool === 'utility.companion.wake') {
          result = {
            success: true,
            verified: true,
            companionState: step.tool === 'utility.companion.sleep' ? 'sleeping' : 'idle',
            message: step.tool === 'utility.companion.sleep'
              ? 'Resting quietly now. Press your shortcut whenever you need me.'
              : 'Awake and ready to help!'
          };
        } else {
          const timeout=actionTimeoutMs(step.tool);
          const isComputerTask = step.tool === 'win.agent.run' || step.tool === 'win.agent.cloud';
          const baseDescription = step.description;
          let unsubscribe = () => {};
          if (isComputerTask) {
            this.activeComputerTaskId = plan.id;
            unsubscribe = desktopBridge.onComputerTaskProgress?.(update => {
              if (update.runId !== plan.id || signal.aborted) return;
              step.description = baseDescription + ' — ' + update.stage + ' (' + update.verifiedCount + ' verified)';
              publish();
            }) || (() => {});
          }
          const outcome=await runWithActionDeadline(
            () => {
              // A UI timeout/cancel cannot interrupt a native IPC call. Hold the
              // native lease until the real operation settles, not just the race.
              const pending = Promise.resolve(desktopBridge.executeTool(step.tool, isComputerTask ? {...step.params,runId:plan.id} : step.params));
              this.nativeInFlight = pending;
              const release = () => { if (this.nativeInFlight === pending) this.nativeInFlight = null; };
              void pending.then(release, release);
              return pending;
            },
            timeout,
            signal
          );
          unsubscribe();
          step.description = baseDescription;
          if (isComputerTask) {
            if(outcome.kind==='timeout'||outcome.kind==='cancelled') void desktopBridge.cancelComputerTask?.(plan.id).catch(() => {});
            if(this.activeComputerTaskId===plan.id)this.activeComputerTaskId=null;
          }
          if(outcome.kind==='done') result=outcome.value;
          else if(outcome.kind==='cancelled'){
            step.status='cancelled';
            step.result={success:false,verified:false,cancelled:true,outcomeUnknown:true};
            dbService.addLog(step.tool,step.params,step.result,false,Date.now()-startTime);
            plan.status='cancelled';
            plan.error='Stopped by user. An already-started Windows action may still finish.';
            for(let j=i+1;j<plan.steps.length;j++)plan.steps[j].status='cancelled';
            publish();
            return plan;
          } else if(outcome.kind==='timeout') {
            result={success:false,verified:false,error:
              'No confirmation within '+Math.round(timeout/1000)+
              ' seconds. The action may still finish; check Windows before retrying.'};
          } else {
            throw outcome.error instanceof Error ? outcome.error : Error(String(outcome.error));
          }
        }

        const duration = Date.now() - startTime;

        if (signal.aborted) {
          step.status = 'cancelled';
          step.result = {success:false,verified:false,cancelled:true,outcomeUnknown:true};
          dbService.addLog(step.tool,step.params,step.result,false,duration);
          plan.status = 'cancelled';
          plan.error = 'Stopped by user. An already-started Windows action may still finish.';
          for(let j=i+1;j<plan.steps.length;j++)plan.steps[j].status='cancelled';
          publish();
          return plan;
        }

        if (verifiedOutcome(result)) {
          step.status = 'success';
          step.result = result;
          // Log to local SQLite database
          dbService.addLog(step.tool, step.params, result, result.verified !== false, duration);
        } else {
          step.status = 'failed';
          step.result = result;
          step.error = result?.error || (result?.success ? 'Action attempted but outcome not verified.' : 'Execution failed.');
          dbService.addLog(step.tool, step.params, result, false, duration);
          if (step.tool === 'win.layout.place' && plan.steps.length > 1 && plan.steps.slice(i + 1).every(next => next.tool === 'win.layout.place')) {
            unopened.push(step.error || step.description + ' did not work.');
            publish();
            continue;
          }
          fail(i, `Step stopped: ${step.description}. ${step.error}`);
          publish();
          return plan;
        }
      } catch (err: any) {
        step.status = 'failed';
        step.error = err instanceof Error ? err.message : String(err);
        step.result = {success:false,verified:false,error:step.error};
        dbService.addLog(step.tool,step.params,step.result,false,Date.now()-startTime);
        fail(i, `Error executing ${step.tool}: ${step.error}`);
        publish();
        return plan;
      }

      publish();
    }

    if (unopened.length) {
      plan.status = 'failed';
      plan.error = unopened.join(' ') + (unopened.length < plan.steps.length ? ' The rest is open.' : '');
      plan.retryable = false;
      publish();
      return plan;
    }

    plan.status = 'completed';
    plan.finalMessage = getDelightfulSuccessMessage(plan);
    publish();
    return plan;
    } finally {
      if (this.activeAbortController === controller) this.activeAbortController = null;
    }
  }
}
