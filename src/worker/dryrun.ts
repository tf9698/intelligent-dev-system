/**
 * 免费 dry 验证：证明真实 worker 链路已接好，但**不调用计费模型**。
 * 1) 打印 live+计费开关下将执行的完整命令（claude/codex 二选一，按 AGENT_WORKER）。
 * 2) 跑 `<cli> --version` 探活（免费）。
 * 跑法：npm run worker:dry   或   AGENT_WORKER=codex npm run worker:dry
 */
import { config } from "../config";
import { buildInvocation, probeWorker } from "./cliAgent";
import { Task } from "../types";

const demoTask: Task = {
  id: "T1",
  title: "定义数据模型与接口契约",
  detail: "为导出 CSV 报告功能定义行/列模型与接口签名",
  acceptance: [{ id: "a1", text: "接口定义编译通过", machineCheckable: true }],
  dependsOn: [],
};

function main(): void {
  console.log(`=== worker dry 验证 (AGENT_WORKER=${config.worker.kind}) ===`);
  const probe = probeWorker();
  console.log(`探活 ${config.worker.kind} --version : ${probe.ok ? "OK" : "FAIL"} -> ${probe.version}`);

  const dir = ".worktrees\\T1-<timestamp>";
  const inv = buildInvocation(demoTask, dir);
  // prompt 走 stdin，命令行不含任何任务文本（无注入面）
  console.log(`\nlive+ALLOW_BILLED_AGENT_RUNS=true 时将执行(prompt 经 stdin，本次未运行模型)：`);
  console.log(`  cwd  = ${inv.cwd}`);
  console.log(`  $ ${inv.command} ${inv.args.join(" ")}`);
  console.log(`  stdin <<< 任务 prompt（${inv.stdin.length} 字符，含【任务】【详情】【验收标准】）`);
  console.log(`\n门控现状: RUN_MODE=${config.runMode} | worker.real=${config.worker.real}`);
  console.log(`→ 真跑一次需: 设 RUN_MODE=live 且 ALLOW_BILLED_AGENT_RUNS=true（计费，逐项授权）`);
}

main();
