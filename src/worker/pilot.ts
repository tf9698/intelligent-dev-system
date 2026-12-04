/**
 * 试点：单个任务触发一次真·计费 claude worker 运行（用户已逐项授权）。
 * - 分解用 MockPlanner（不花模型钱），只取第一个任务。
 * - 真实 git worktree 建 agent/* 分支 → 调 claude 写码 → commit（不动 main、不 push、不开 PR）。
 * 跑法：RUN_MODE=live ALLOW_BILLED_AGENT_RUNS=true AGENT_WORKER=claude npm run worker:pilot
 */
import { createPlanner } from "../orchestrator/planner";
import { createGitClient } from "../repo/git";
import { CliAgentRunner } from "./cliAgent";
import { buildContextPack, estimateTokens } from "./contextPack";
import { config } from "../config";

async function main(): Promise<void> {
  const requirement = process.argv[2] || "给系统加一个导出 CSV 报告的功能";
  console.log(`=== worker 试点 (${config.worker.kind}) 单任务计费运行 ===`);
  console.log(`需求: ${requirement}`);
  if (config.worker.kind !== "claude") {
    console.log(`⚠ AGENT_WORKER=${config.worker.kind}，本试点预期 claude。如需切 worker 请设 AGENT_WORKER。`);
  }

  // 分解（免费 mock），只取一个任务，严格限制计费调用次数 = 1
  const tasks = await createPlanner().decompose(requirement);
  const task = tasks[0];
  console.log(`选中 ${task.id}: ${task.title}（仅跑这 1 个）`);

  const git = createGitClient();
  if (!git.isRepo()) throw new Error(`目标非 git 仓: ${config.git.targetPath}`);
  const { branch, dir } = git.createWorktree(task.id);
  console.log(`真实分支: ${branch}\nworktree : ${dir}`);

  // 控成本预检：本次将内嵌的上下文规模（免费）
  const ctx = buildContextPack(dir, task, config.worker.contextBudget);
  console.log(`上下文包: ${ctx.chars} 字符 ≈ ${ctx.estTokens} tokens | scope=[${(task.scope || []).join(",")}] | model=${config.worker.model || "默认"}`);

  const runner = new CliAgentRunner(["Read", "Edit", "Write"]); // 去 Bash，降越权面
  const t0 = Date.now();
  console.log(`调用 claude 中……（计费，请稍候）`);
  const out = await runner.run(task, dir);
  console.log(`\n耗时: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`改动文件(${out.filesChanged.length}): ${out.filesChanged.join(", ") || "(无)"}`);
  console.log(`agent 摘要: ${out.patchSummary.slice(0, 400)}`);
  if (out.costUsd !== undefined) {
    console.log(
      `\n用量: cost=$${out.costUsd?.toFixed(4)} | turns=${out.turns ?? "?"} | ` +
        `input=${out.inputTokens ?? "?"} | cache_read=${out.cacheReadTokens ?? "?"} | output=${out.outputTokens ?? "?"}`
    );
  }

  const sha = git.commitAll(dir, `feat(${task.id}): ${task.title} [claude pilot]`);
  console.log(`\ncommit: ${sha || "(无改动，未提交)"}`);
  git.removeWorktree(dir);
  console.log(`分支 ${branch} 已留作证据（main 未受影响）。`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
