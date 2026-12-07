/**
 * 编排入口（程序化）。CLI(index.ts) 与 UI(POST /api/run) 复用同一套，避免逻辑漂移。
 * - decomposeAndSave：需求 → 多任务(带依赖) → 落库为 PLANNED。
 * - runOrchestration：decomposeAndSave + runPending（按依赖波次执行到终态）。
 */
import { createPlanner } from "./planner";
import { advance } from "./stateMachine";
import { runPending, ExecCtx } from "./engine";
import { TaskRecord, TaskState } from "../types";
import { Store } from "../store";

export async function decomposeAndSave(requirement: string, store: Store): Promise<TaskRecord[]> {
  const tasks = await createPlanner().decompose(requirement);
  const records: TaskRecord[] = tasks.map((t) => ({
    task: t,
    state: TaskState.INTAKE,
    history: [{ state: TaskState.INTAKE, at: new Date().toISOString() }],
  }));
  for (const r of records) {
    advance(r, TaskState.PLANNED, "已生成任务与验收标准");
    store.save(r);
  }
  return records;
}

export async function runOrchestration(
  requirement: string,
  ctx: ExecCtx
): Promise<{ records: TaskRecord[]; summary: Awaited<ReturnType<typeof runPending>> }> {
  const records = await decomposeAndSave(requirement, ctx.store);
  const summary = await runPending(ctx.store, ctx);
  return { records, summary };
}
