/**
 * 共享执行引擎：把"单个任务从 PLANNED 跑到（自动）合入"的逻辑抽出，
 * dev 首跑 与 resume 续跑 复用同一段，避免逻辑漂移。
 * 每步推进后立即 await store.save —— 崩溃可恢复（这正是持久化的意义）。
 */
import { advance } from "./stateMachine";
import { topoWaves, downstreamOf } from "./scheduler";
import { detectContractImpact } from "./contractCheck";
import { config } from "../config";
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
    // 堆叠分支：若某依赖尚未合入(有分支且非 MERGED)，从该依赖分支拉，使下游能看到上游代码
    let stackBase: string | undefined;
    for (const dep of r.task.dependsOn) {
      const d = await store.get(dep);
      if (d && d.state !== TaskState.MERGED && d.result?.branch) {
        stackBase = d.result.branch;
        break;
      }
    }
    const { branch, dir } = git.createWorktree(r.task.id, stackBase);
    const out = await runner.run(r.task, dir);
    const sha = git.commitAll(dir, `feat(${r.task.id}): ${r.task.title} [agent]`);
    const pushed = git.push(branch);
    r.result = { ...out, branch, commitSha: sha, pushed } as AgentResult;

    // 联调契约影响分级：breaking(删了仍被引用)→BLOCKED；notable(改签名且被引用)→PR 上提醒
    let impact = { breaking: [], notable: [] } as ReturnType<typeof detectContractImpact>;
    try {
      impact = detectContractImpact(dir, stackBase || git.baseBranch(), out.filesChanged, config.contractCheck);
    } catch {
      /* 检测失败不阻断主流程 */
    }
    git.removeWorktree(dir);

    if (!out.selfTestPassed || !sha) {
      advance(r, TaskState.BLOCKED, "自测失败/无改动");
      await store.save(r);
      return;
    }
    if (impact.breaking.length) {
      const note = impact.breaking.map((c) => `${c.file}: 删除仍被引用的导出[${c.symbols.join(",")}]`).join("; ");
      advance(r, TaskState.BLOCKED, "契约破坏: " + note);
      await store.save(r);
      return;
    }
    advance(r, TaskState.REVIEW_PENDING, "PR 已开");
    const pr = await provider.openPullRequest(r.task, r.result, stackBase || git.baseBranch());
    r.prNumber = pr.number;
    r.prUrl = pr.webUrl;
    // 非破坏但影响联调的签名变更 → 自动在 PR 贴提醒（失败不阻断）
    if (impact.notable.length && pr.number) {
      const lines = impact.notable.map((c) => `- \`${c.file}\`：签名变更且被引用 → ${c.symbols.join(", ")}`).join("\n");
      try {
        await provider.commentOnPullRequest(pr.number, `## ⚠ 契约影响提醒\n以下导出签名发生变化且仍被其它代码引用，请确认下游联调：\n${lines}`);
      } catch {
        /* 评论失败不影响主流程 */
      }
    }
    await store.save(r); // 落库：即使此刻崩溃，resume 也能从 REVIEW_PENDING 续
  }

  // 审核阶段：mock 自动合入；否则停在 REVIEW_PENDING 等 resume/人工
  if (r.state === TaskState.REVIEW_PENDING && autoApprove) {
    advance(r, TaskState.MERGED, "人审核通过并合入(mock)");
    await store.save(r);
  }
}

export interface PendingSummary {
  total: number;
  wasPending: number;
  merged: number;
  blocked: number;
}

/** 手动重跑单个任务：重置为 PLANNED（管理员动作）后用引擎再跑一遍。 */
export async function rerunTask(store: Store, ctx: ExecCtx, id: string): Promise<TaskRecord | undefined> {
  const r = await store.get(id);
  if (!r) return undefined;
  r.state = TaskState.PLANNED;
  r.result = undefined;
  r.prNumber = undefined;
  r.prUrl = undefined;
  r.history.push({ state: TaskState.PLANNED, at: new Date().toISOString(), note: "手动重跑，重置" });
  await store.save(r);
  await executeRecord(r, ctx);
  return r;
}

/** 续跑编排：从 store 读回任务，按依赖分波，只推进未到终态的任务。 */
export async function runPending(store: Store, ctx: ExecCtx): Promise<PendingSummary> {
  const records = await store.all();
  const tasks = records.map((r) => r.task);
  const byId = new Map(records.map((r) => [r.task.id, r]));
  const wasPending = records.filter(
    (r) => r.state !== TaskState.MERGED && r.state !== TaskState.BLOCKED
  ).length;

  const { waves, cyclic } = topoWaves(tasks);
  for (const id of cyclic) {
    const rr = byId.get(id)!;
    if (rr.state !== TaskState.BLOCKED && rr.state !== TaskState.MERGED) {
      advance(rr, TaskState.BLOCKED, "依赖无法满足");
      await store.save(rr);
    }
  }

  for (const wave of waves) {
    for (const t of wave) {
      const r = byId.get(t.id)!;
      if (r.state === TaskState.MERGED || r.state === TaskState.BLOCKED) continue;
      await executeRecord(r, ctx);
    }
    const failed = new Set((await store.all()).filter((x) => x.state === TaskState.BLOCKED).map((x) => x.task.id));
    if (failed.size) {
      for (const id of downstreamOf(tasks, failed)) {
        const rr = byId.get(id)!;
        if (rr.state !== TaskState.BLOCKED && rr.state !== TaskState.MERGED) {
          advance(rr, TaskState.BLOCKED, "上游失败");
          await store.save(rr);
        }
      }
    }
  }

  const final = await store.all();
  return {
    total: final.length,
    wasPending,
    merged: final.filter((r) => r.state === TaskState.MERGED).length,
    blocked: final.filter((r) => r.state === TaskState.BLOCKED).length,
  };
}
