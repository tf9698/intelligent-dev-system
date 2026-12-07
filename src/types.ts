/**
 * 核心领域类型。M0 只建最小必要结构，字段随 M1/M2 演进。
 */

/** 任务在编排引擎里的状态。这是整个系统的脊柱（状态机）。 */
export enum TaskState {
  INTAKE = "INTAKE", // 收到需求
  PLANNED = "PLANNED", // 已分解为可执行任务 + 验收标准
  IN_PROGRESS = "IN_PROGRESS", // coding agent 正在写代码
  REVIEW_PENDING = "REVIEW_PENDING", // 已开 PR，等待人审核（铁律：不 auto-merge）
  CHANGES_REQUESTED = "CHANGES_REQUESTED", // 人打回，回流给 agent
  MERGED = "MERGED", // 人审核通过并合入
  BLOCKED = "BLOCKED", // 联调/契约冲突，需人介入
}

export interface AcceptanceCriterion {
  id: string;
  text: string;
  /** 可由机器验证（测试/CI）还是必须人看。 */
  machineCheckable: boolean;
}

/** planner 分解出来的一个可独立验证的任务。 */
export interface Task {
  id: string;
  title: string;
  detail: string;
  acceptance: AcceptanceCriterion[];
  /** 依赖的其它任务 id（联调排序用）。 */
  dependsOn: string[];
  /**
   * 该任务允许触碰的文件/目录（相对仓库根）。用于：
   * 1) 限定 worker 工作范围；2) 预取这些文件作为上下文，避免满仓探索（控 token）。
   */
  scope?: string[];
}

/** coding agent 一次执行的原始产物（不含分支，分支由 git 层拥有）。 */
export interface AgentOutput {
  taskId: string;
  patchSummary: string;
  selfTestPassed: boolean;
  filesChanged: string[];
  /** 计费/用量观测（claude/codex JSON 解析，若可得）。 */
  costUsd?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  outputTokens?: number;
  turns?: number;
}

/** 编排引擎组装后的完整执行产物（含 git 信息）。 */
export interface AgentResult extends AgentOutput {
  branch: string;
  commitSha?: string;
  pushed?: boolean;
}

/** 引擎内部维护的任务记录。 */
export interface TaskRecord {
  task: Task;
  state: TaskState;
  result?: AgentResult;
  prNumber?: number;
  prUrl?: string;
  /** 所属编排 run（多需求隔离用）。 */
  runId?: string;
  history: Array<{ state: TaskState; at: string; note?: string }>;
}
