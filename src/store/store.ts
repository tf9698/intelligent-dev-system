/**
 * 持久化抽象。编排引擎只依赖 Store 接口，底层可换 sqlite / memory / postgres。
 * 全异步：兼容 Postgres（异步驱动）；SQLite/内存实现内部同步、对外返回 Promise。
 */
import { TaskRecord } from "../types";

export interface RunMeta {
  id: string;
  requirement: string;
  waves: string[][];
  totalCostUsd: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  startedAt: string;
}

export interface Store {
  readonly driver: string;
  init(): Promise<void>;
  save(record: TaskRecord): Promise<void>;
  get(id: string): Promise<TaskRecord | undefined>;
  all(): Promise<TaskRecord[]>;
  saveRun(run: RunMeta): Promise<void>;
  getRun(id: string): Promise<RunMeta | undefined>;
  listRuns(): Promise<RunMeta[]>;
  close(): Promise<void>;
}
