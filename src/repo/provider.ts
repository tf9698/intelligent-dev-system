/**
 * 代码托管平台抽象。编排引擎只依赖这个接口，不关心底层是 GitHub 还是 Gitee。
 * 这是"通用工具"的关键架构决策：平台可插拔。
 */
import { AgentResult, Task } from "../types";

export type PRState = "open" | "merged" | "closed";

export interface PullRequestRef {
  number: number;
  webUrl: string;
  state: PRState;
}

export interface IssueRef {
  number: number;
  webUrl: string;
}

export interface RepoProvider {
  readonly name: string;
  /**
   * 开 PR。前提：result.branch 已在远端存在（真实流程需先 git push 该分支，属 M1 的 git 集成）。
   * base 目标分支默认 main。
   */
  openPullRequest(task: Task, result: AgentResult, base?: string): Promise<PullRequestRef>;
  /** 读 PR 状态，用于轮询人是否合入 / 打回。 */
  getPullRequest(number: number): Promise<PullRequestRef>;
  /** 建 issue，用于登记需求 / 标记阻塞。 */
  createIssue(task: Task): Promise<IssueRef>;
  /** 在 PR 上贴一条评论（如契约影响提醒）。 */
  commentOnPullRequest(number: number, body: string): Promise<void>;
}

/** 两个 provider 共用的 PR 文案构造，避免重复。 */
export function buildPrMeta(task: Task, result: AgentResult): { title: string; body: string } {
  return {
    title: `[智能开发系统] ${task.id}: ${task.title}`,
    body:
      `## 任务\n${task.detail}\n\n## Agent 改动摘要\n${result.patchSummary}\n\n` +
      `## 验收标准\n${task.acceptance.map((a) => `- [ ] ${a.text}`).join("\n")}\n\n` +
      `> 本 PR 由 AI 生成，**必须人工 review 后合入**，不 auto-merge。`,
  };
}
