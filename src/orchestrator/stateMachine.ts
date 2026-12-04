/**
 * 任务状态机。定义"允许的状态迁移"，杜绝跳步（例如 IN_PROGRESS 直接到 MERGED）。
 * 这是编排引擎的第一块基石，后续所有调度都走这里。
 */
import { TaskRecord, TaskState } from "../types";

const ALLOWED: Record<TaskState, TaskState[]> = {
  [TaskState.INTAKE]: [TaskState.PLANNED, TaskState.BLOCKED],
  [TaskState.PLANNED]: [TaskState.IN_PROGRESS, TaskState.BLOCKED],
  [TaskState.IN_PROGRESS]: [TaskState.REVIEW_PENDING, TaskState.BLOCKED],
  [TaskState.REVIEW_PENDING]: [
    TaskState.CHANGES_REQUESTED,
    TaskState.MERGED,
    TaskState.BLOCKED,
  ],
  [TaskState.CHANGES_REQUESTED]: [TaskState.IN_PROGRESS, TaskState.BLOCKED],
  [TaskState.MERGED]: [],
  [TaskState.BLOCKED]: [TaskState.IN_PROGRESS, TaskState.PLANNED],
};

export function canTransition(from: TaskState, to: TaskState): boolean {
  return ALLOWED[from].includes(to);
}

/** 推进状态并留痕。非法迁移直接抛错（防御性：宁可崩也不悄悄跳步）。 */
export function advance(record: TaskRecord, to: TaskState, note?: string): TaskRecord {
  if (!canTransition(record.state, to)) {
    throw new Error(`非法状态迁移: ${record.state} -> ${to} (task ${record.task.id})`);
  }
  record.state = to;
  record.history.push({ state: to, at: new Date().toISOString(), note });
  return record;
}
