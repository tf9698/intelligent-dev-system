/**
 * 免费 dry 验证：证明真实 worker 链路已接好，但**不调用计费模型**。
 * 1) 打印 live+计费开关下将执行的完整命令（claude/codex 二选一，按 AGENT_WORKER）。
 * 2) 跑 `<cli> --version` 探活（免费）。
 * 跑法：npm run worker:dry   或   AGENT_WORKER=codex npm run worker:dry
 */
import { config } from "../config";
import { buildInvocation, probeWorker } from "./cliAgent";
import { buildContextPack, estimateTokens } from "./contextPack";
import { Task } from "../types";

const demoTask: Task = {
  id: "T1",
  title: "定义数据模型与接口契约",
  detail: "为导出 CSV 报告功能定义行/列模型与接口签名",
  acceptance: [{ id: "a1", text: "接口定义编译通过", machineCheckable: true }],
  dependsOn: [],
  scope: ["src/report"],
};

function main(): void {
  console.log(`=== worker dry 验证 (AGENT_WORKER=${config.worker.kind}${config.worker.model ? ", model=" + config.worker.model : ""}) ===`);
  const probe = probeWorker();
  console.log(`探活 ${config.worker.kind} --version : ${probe.ok ? "OK" : "FAIL"} -> ${probe.version}`);

  // 用真实仓库根构建上下文包（免费，纯本地读）
  const root = config.git.targetPath;
  const ctx = buildContextPack(root, demoTask, config.worker.contextBudget);
  console.log(`\n上下文包: ${ctx.chars} 字符 ≈ ${ctx.estTokens} tokens (预算 ${config.worker.contextBudget} 字符)`);
  console.log(`  内嵌文件: ${ctx.filesIncluded.join(", ") || "(仅仓库 outline)"}`);

  const dir = ".worktrees\\T1-<timestamp>";
  const inv = buildInvocation(demoTask, dir, ["Read", "Edit", "Write"], ctx);
  console.log(`\nlive+ALLOW_BILLED_AGENT_RUNS=true 时将执行(prompt 经 stdin，本次未运行模型)：`);
  console.log(`  cwd  = ${inv.cwd}`);
  console.log(`  $ ${inv.command} ${inv.args.join(" ")}`);
  console.log(`  stdin <<< 含 scope 约束 + 上下文包的完整 prompt（${inv.stdin.length} 字符 ≈ ${estimateTokens(inv.stdin.length)} tokens）`);
  console.log(`\n门控现状: RUN_MODE=${config.runMode} | worker.real=${config.worker.real}`);
  console.log(`→ 真跑一次需: 设 RUN_MODE=live 且 ALLOW_BILLED_AGENT_RUNS=true（计费，逐项授权）`);
}

main();

