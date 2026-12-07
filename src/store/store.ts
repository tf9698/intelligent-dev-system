/**
 * 持久化抽象。编排引擎只依赖 Store 接口，底层可换 sqlite / memory / postgres。
 * 这是把"内存玩具"升级成"任务/依赖/审计可跨进程留存"的关键。
 */
import { TaskRecord } from "../types";

export interface RunMeta {
  id: string;
  requirement: string;
  /** 每波任务 id 列表（拓扑分波结果）。 */
  waves: string[][];
  totalCostUsd: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  startedAt: string;
}

export interface Store {
  readonly driver: string;
  init(): void;
  save(record: TaskRecord): void;
  get(id: string): TaskRecord | undefined;
  all(): TaskRecord[];
  saveRun(run: RunMeta): void;
  getRun(id: string): RunMeta | undefined;
  listRuns(): RunMeta[];
  close(): void;
}
