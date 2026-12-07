/**
 * 进程内 store（重启即失）。实现 Store 接口，便于与 SqliteStore 互换。
 */
import { TaskRecord } from "../types";
import { RunMeta, Store } from "./store";

export class MemoryStore implements Store {
  readonly driver = "memory";
  private records = new Map<string, TaskRecord>();
  private runs = new Map<string, RunMeta>();

  init(): void {}
  save(r: TaskRecord): void {
    this.records.set(r.task.id, r);
  }
  get(id: string): TaskRecord | undefined {
    return this.records.get(id);
  }
  all(): TaskRecord[] {
    return [...this.records.values()];
  }
  saveRun(run: RunMeta): void {
    this.runs.set(run.id, run);
  }
  getRun(id: string): RunMeta | undefined {
    return this.runs.get(id);
  }
  listRuns(): RunMeta[] {
    return [...this.runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  close(): void {}
}
