/**
 * 编排入口（程序化）。CLI(index.ts) 与 UI(POST /api/run) 复用同一套，避免逻辑漂移。
 * 多 run 支持：每个 run 给任务 id 加命名空间前缀 `${runId}/T1`，使多次需求在库里并存不覆盖。
 */
import { createPlanner } from "./planner";
import { advance } from "./stateMachine";
import { runPending, ExecCtx } from "./engine";
import { TaskRecord, TaskState } from "../types";
import { Store } from "../store";

export function newRunId(): string {
  return "r-" + Date.now().toString(36);
}

export async function decomposeAndSave(
  requirement: string,
  store: Store,
  runId: string
): Promise<TaskRecord[]> {
  const raw = await createPlanner().decompose(requirement);
  // 命名空间化 id 与 dependsOn，避免跨 run 覆盖 / 串依赖
  const map = new Map<string, string>();
  raw.forEach((t) => map.set(t.id, `${runId}/${t.id}`));
  const tasks = raw.map((t) => ({
    ...t,
    id: map.get(t.id)!,
    dependsOn: t.dependsOn.map((d) => map.get(d) ?? d),
  }));
  const records: TaskRecord[] = tasks.map((t) => ({
    task: t,
    state: TaskState.INTAKE,
    runId,
    history: [{ state: TaskState.INTAKE, at: new Date().toISOString() }],
  }));
  for (const r of records) {
    advance(r, TaskState.PLANNED, "已生成任务与验收标准");
    await store.save(r);
  }
  return records;
}

export async function runOrchestration(
  requirement: string,
  ctx: ExecCtx,
  runId?: string
): Promise<{ runId: string; records: TaskRecord[]; summary: Awaited<ReturnType<typeof runPending>> }> {
  const rid = runId || newRunId();
  const records = await decomposeAndSave(requirement, ctx.store, rid);
  const summary = await runPending(ctx.store, ctx);
  return { runId: rid, records, summary };
}
