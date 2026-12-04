/**
 * 智能开发系统 - M0 入口。
 * 跑通"一条单任务闭环"：需求 → 分解 → agent 写代码(到分支) → 开 PR → 人审核合入。
 * 默认 mock 模式，零凭据即可运行；打印每一步与状态机迁移。
 *
 * 用法：
 *   npm run dev "给仓库加一个导出 CSV 报告的小功能"
 */
import { config } from "./config";
import { createPlanner } from "./orchestrator/planner";
import { advance } from "./orchestrator/stateMachine";
import { createAgentRunner } from "./worker/agentRunner";
import { createRepoProvider } from "./repo";
import { createGitClient } from "./repo/git";
import { MemoryStore } from "./store/memory";
import { AgentResult, TaskRecord, TaskState } from "./types";

function hr(t: string): void {
  console.log(`\n=== ${t} ===`);
}

async function main(): Promise<void> {
  const requirement = process.argv[2] || "示例需求：加一个导出 CSV 报告的功能";
  hr("智能开发系统 M0");
  console.log(`模式: ${config.runMode}`);
  console.log(`需求: ${requirement}`);

  const planner = createPlanner();
  const runner = createAgentRunner();
  const provider = createRepoProvider();
  const git = createGitClient();
  const store = new MemoryStore();
  hr("托管平台");
  console.log(`  provider = ${provider.name}  (live 凭据: ${require("./config").providerConfigured() ? "已配置" : "未配置/DRY-RUN"})`);
  console.log(`  git 目标仓库 = ${config.git.targetPath} | 基线分支 = ${git.isRepo() ? git.baseBranch() : "非 git 仓"}`);

  // 1) INTAKE -> PLANNED
  hr("1. 需求分解 (planner)");
  const tasks = await planner.decompose(requirement);
  const records: TaskRecord[] = tasks.map((t) => ({
    task: t,
    state: TaskState.INTAKE,
    history: [{ state: TaskState.INTAKE, at: new Date().toISOString() }],
  }));
  records.forEach((r) => {
    advance(r, TaskState.PLANNED, "已生成任务与验收标准");
    store.save(r);
    console.log(`  任务 ${r.task.id}: "${r.task.title}" 验收标准 ${r.task.acceptance.length} 条`);
  });

  // 2) PLANNED -> IN_PROGRESS  (git 建真实 worktree 分支 → agent 写码 → commit → push)
  hr("2. Coding agent 执行 (真实 worktree 分支 + commit)");
  for (const r of records) {
    advance(r, TaskState.IN_PROGRESS, "worker 开始");
    if (!git.isRepo()) throw new Error(`目标仓库不是 git 仓: ${config.git.targetPath}（先 git init）`);
    const { branch, dir } = git.createWorktree(r.task.id); // 真建 agent/* 分支
    const out = await runner.run(r.task, dir); // agent 落文件到 worktree
    const sha = git.commitAll(dir, `feat(${r.task.id}): ${r.task.title} [agent]`); // 真提交
    const pushed = git.push(branch); // 无远端则 DRY-RUN
    r.result = { ...out, branch, commitSha: sha, pushed } as AgentResult;
    console.log(`  ${r.task.id} -> 分支 ${branch}`);
    console.log(`  commit: ${sha ? sha.slice(0, 8) : "（无改动）"} | push: ${pushed ? "OK" : "DRY-RUN"}`);
    console.log(`  自测: ${out.selfTestPassed ? "PASS" : "FAIL"} | 改动文件: ${out.filesChanged.join(", ")}`);
    git.removeWorktree(dir); // 分支保留作证据，worktree 收尾
  }

  // 3) IN_PROGRESS -> REVIEW_PENDING (自动开 PR)
  hr("3. 自动开 PR (不 auto-merge)");
  for (const r of records) {
    advance(r, TaskState.REVIEW_PENDING, "PR 已开");
    const pr = await provider.openPullRequest(r.task, r.result!);
    console.log(`  ${r.task.id} PR #${pr.number}  ${pr.webUrl}`);
  }

  // 4) REVIEW_PENDING -> MERGED  (模拟人工审核通过；live 模式改为轮询 PR 状态)
  hr("4. 人工审核 (mock 模拟你点了[合入])");
  for (const r of records) {
    advance(r, TaskState.MERGED, "人审核通过并合入");
    console.log(`  ${r.task.id} 状态: ${r.state}`);
  }

  hr("闭环完成 - 最终状态");
  for (const r of store.all()) {
    console.log(`  ${r.task.id}: ${r.history.map((h) => h.state).join(" -> ")}`);
  }
  console.log(
    "\nM1 进度：git 集成已完成（真实 worktree 建 agent/* 分支 + commit，无远端时 push DRY-RUN）。" +
      "\n剩余：MockPlanner→真模型、MockAgentRunner→真 coding agent、第4步→轮询 PR 状态、store→Postgres、" +
      "配远端后 push+开真 PR。"
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
