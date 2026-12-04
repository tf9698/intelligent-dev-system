/**
 * 智能开发系统 - M1 入口。
 * 多任务闭环：需求 → 分解(带依赖) → 拓扑分波 → 逐波(git 建分支+agent 写码+commit+push+开 PR) → 人审核合入。
 * 失败/无改动向下传导 BLOCKED。默认 mock，零凭据可跑。
 *
 * 用法：npm run dev "给系统加一个导出 CSV 报告的功能"
 */
import { config, providerConfigured } from "./config";
import { createPlanner } from "./orchestrator/planner";
import { advance } from "./orchestrator/stateMachine";
import { topoWaves, downstreamOf } from "./orchestrator/scheduler";
import { executeRecord } from "./orchestrator/engine";
import { createAgentRunner } from "./worker/agentRunner";
import { createRepoProvider } from "./repo";
import { createGitClient } from "./repo/git";
import { createStore } from "./store";
import { TaskRecord, TaskState } from "./types";

function hr(t: string): void {
  console.log(`\n=== ${t} ===`);
}

async function main(): Promise<void> {
  const requirement = process.argv[2] || "给系统加一个导出 CSV 报告的功能";
  hr("智能开发系统 M1");
  console.log(`模式: ${config.runMode} | provider: ${config.provider}`);
  console.log(`需求: ${requirement}`);

  const planner = createPlanner();
  const runner = createAgentRunner();
  const provider = createRepoProvider();
  const git = createGitClient();
  const store = createStore();

  if (!git.isRepo()) throw new Error(`目标仓库不是 git 仓: ${config.git.targetPath}（先 git init）`);
  console.log(`git 目标 = ${config.git.targetPath} | 基线 = ${git.baseBranch()} | live凭据 = ${providerConfigured() ? "已配置" : "DRY-RUN"}`);

  // 1) INTAKE -> PLANNED  (分工：多任务 + 依赖)
  hr("1. 需求分解（分工）");
  const tasks = await planner.decompose(requirement);
  const records: TaskRecord[] = tasks.map((t) => ({
    task: t,
    state: TaskState.INTAKE,
    history: [{ state: TaskState.INTAKE, at: new Date().toISOString() }],
  }));
  const byId = new Map(records.map((r) => [r.task.id, r]));
  records.forEach((r) => {
    advance(r, TaskState.PLANNED, "已生成任务与验收标准");
    store.save(r);
    console.log(`  ${r.task.id} "${r.task.title}" 依赖[${r.task.dependsOn.join(",") || "-"}] 验收${r.task.acceptance.length}条`);
  });

  // 2) 拓扑分波
  hr("2. 依赖拓扑分波（编排）");
  const { waves, cyclic } = topoWaves(tasks);
  waves.forEach((w, i) => console.log(`  波${i + 1}: [${w.map((t) => t.id).join(", ")}]  (波内可并行)`));
  if (cyclic.length) {
    console.log(`  ⚠ 成环/悬空依赖，标记 BLOCKED: ${cyclic.join(", ")}`);
    cyclic.forEach((id) => {
      const rr = byId.get(id)!;
      advance(rr, TaskState.BLOCKED, "依赖无法满足");
      store.save(rr);
    });
  }

  // 3) 逐波执行（共享引擎；每步落库，崩溃可 resume）
  const ctx = { runner, provider, git, store, autoApprove: config.autoApprove };
  for (let i = 0; i < waves.length; i++) {
    hr(`3.${i + 1} 执行波${i + 1}`);
    for (const t of waves[i]) {
      const r = byId.get(t.id)!;
      if (r.state === TaskState.BLOCKED) {
        console.log(`  ${t.id}: 已 BLOCKED，跳过`);
        continue;
      }
      await executeRecord(r, ctx);
      console.log(
        `  ${t.id}: ${r.state}` +
          `${r.result?.branch ? " branch=" + r.result.branch.slice(0, 20) : ""}` +
          `${r.prNumber !== undefined ? " PR#" + r.prNumber : ""}` +
          `${!config.autoApprove && r.state === TaskState.REVIEW_PENDING ? " (停在此，待 resume)" : ""}`
      );
    }
    // 上游失败传导下游 BLOCKED
    const failed = new Set(store.all().filter((x) => x.state === TaskState.BLOCKED).map((x) => x.task.id));
    if (failed.size) {
      downstreamOf(tasks, failed).forEach((id) => {
        const rr = byId.get(id)!;
        if (rr.state !== TaskState.BLOCKED && rr.state !== TaskState.MERGED) {
          advance(rr, TaskState.BLOCKED, "上游失败");
          store.save(rr);
        }
      });
    }
  }

  // 4) 汇总
  hr("最终状态");
  for (const r of store.all()) {
    console.log(`  ${r.task.id}: ${r.state}  (${r.history.map((h) => h.state).join(">")})`);
  }
  const merged = store.all().filter((r) => r.state === TaskState.MERGED).length;
  console.log(`\n分工 ${tasks.length} → 合入 ${merged} | BLOCKED ${store.all().filter((r) => r.state === TaskState.BLOCKED).length}`);

  // 持久化本次编排元信息（跨进程可查）
  const runId = `run-${Date.now().toString(36)}`;
  store.saveRun({
    id: runId,
    requirement,
    waves: waves.map((w) => w.map((t) => t.id)),
    totalCostUsd: records.reduce((s, r) => s + (r.result?.costUsd || 0), 0),
    startedAt: new Date().toISOString(),
  });
  console.log(`已持久化到 ${config.store.driver}: run=${runId} | 任务 ${tasks.length} | store 文件 ${config.store.path}`);
  store.close();
  console.log(
    "\nM1 待办：MockPlanner→已就绪真 LLMPlanner(需授权计费调用)、MockAgentRunner→真 coding agent、" +
      "第3步审核→轮询真 PR 状态、store→Postgres、配远端 push+开真 PR。"
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
