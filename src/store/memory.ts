/**
 * 进程内 store（重启即失）。实现异步 Store 接口，内部同步、返回 Promise。
 */
import { TaskRecord } from "../types";
import { RunMeta, Store } from "./store";

export class MemoryStore implements Store {
  readonly driver = "memory";
  private records = new Map<string, TaskRecord>();
  private runs = new Map<string, RunMeta>();

  async init(): Promise<void> {}
  async save(r: TaskRecord): Promise<void> {
    this.records.set(r.task.id, r);
  }
  async get(id: string): Promise<TaskRecord | undefined> {
    return this.records.get(id);
  }
  async all(): Promise<TaskRecord[]> {
    return [...this.records.values()];
  }
  async saveRun(run: RunMeta): Promise<void> {
    this.runs.set(run.id, run);
  }
  async getRun(id: string): Promise<RunMeta | undefined> {
    return this.runs.get(id);
  }
  async listRuns(): Promise<RunMeta[]> {
    return [...this.runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  async close(): Promise<void> {}
}
