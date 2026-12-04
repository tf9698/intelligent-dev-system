/**
 * M0 用内存 store 跑通闭环，避免一上来就依赖数据库服务。
 * M1 换成 Postgres（Prisma），持久化任务状态机 + 审计历史。
 */
import { TaskRecord } from "../types";

export class MemoryStore {
  private records = new Map<string, TaskRecord>();
  save(r: TaskRecord): void {
    this.records.set(r.task.id, r);
  }
  get(id: string): TaskRecord | undefined {
    return this.records.get(id);
  }
  all(): TaskRecord[] {
    return [...this.records.values()];
  }
}
