import { TaskPlan } from '../types';
import { TaskPlanner } from './taskPlanner';
import { TaskExecutor } from './taskExecutor';
export { runWithActionDeadline, actionTimeoutMs, type ActiveTimerInfo } from './taskExecutor';

// Stable public facade: planning never executes native actions.
export class AgentEngine extends TaskPlanner {
  private readonly executor = new TaskExecutor();
  cancelActiveTask() { return this.executor.cancelActiveTask(); }
  getActiveTimers() { return this.executor.getActiveTimers(); }
  cancelTimer(key: string) { return this.executor.cancelTimer(key); }
  subscribeTimers(listener: () => void) { return this.executor.subscribeTimers(listener); }
  executePlan(plan: TaskPlan, onProgress: (plan: TaskPlan) => void) {
    return this.executor.executePlan(plan, onProgress);
  }
}
export const agentEngine = new AgentEngine();
