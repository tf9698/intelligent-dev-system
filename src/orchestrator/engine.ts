/**
 * 共享执行引擎：把"单个任务从 PLANNED 跑到（自动）合入"的逻辑抽出，
 * dev 首跑 与 resume 续跑 复用同一段，避免逻辑漂移。
 * 每步推进后立即 store.save —— 崩溃可恢复（这正是持久化的意义）。
 */
import { advance } from "./stateMachine";
import { AgentResult, TaskRecord, TaskState } from "../types";
import type { AgentRunner } from "../worker/agentRunner";
import type { RepoProvider } from "../repo/provider";
import type { GitClient } from "../repo/git";
import type { Store } from "../store";

export interface ExecCtx {
  runner: AgentRunner;
  provider: RepoProvider;
  git: GitClient;
  store: Store;
  autoApprove: boolean;
}

/** 执行（或续跑）一个任务记录。已是终态则直接返回。 */
export async function executeRecord(r: TaskRecord, ctx: ExecCtx): Promise<void> {
  const { runner, provider, git, store, autoApprove } = ctx;
  if (r.state === TaskState.MERGED || r.state === TaskState.BLOCKED) return;

  // 工作阶段：PLANNED 或崩溃残留的 IN_PROGRESS 都从这里（重）跑
  if (r.state === TaskState.PLANNED || r.state === TaskState.IN_PROGRESS) {
    if (r.state === TaskState.PLANNED) advance(r, TaskState.IN_PROGRESS, "worker 开始");
    const { branch, dir } = git.createWorktree(r.task.id);
    const out = await runner.run(r.task, dir);
    const sha = git.commitAll(dir, `feat(${r.task.id}): ${r.task.title} [agent]`);
    const pushed = git.push(branch);
    r.result = { ...out, branch, commitSha: sha, pushed } as AgentResult;
    git.removeWorktree(dir);

    if (!out.selfTestPassed || !sha) {
      advance(r, TaskState.BLOCKED, "自测失败/无改动");
      store.save(r);
      return;
    }
    advance(r, TaskState.REVIEW_PENDING, "PR 已开");
    const pr = await provider.openPullRequest(r.task, r.result);
    r.prNumber = pr.number;
    r.prUrl = pr.webUrl;
    store.save(r); // 落库：即使此刻崩溃，resume 也能从 REVIEW_PENDING 续
  }

  // 审核阶段：mock 自动合入；否则停在 REVIEW_PENDING 等 resume/人工
  if (r.state === TaskState.REVIEW_PENDING && autoApprove) {
    advance(r, TaskState.MERGED, "人审核通过并合入(mock)");
    store.save(r);
  }
}
