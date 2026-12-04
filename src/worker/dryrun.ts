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

function shellQuote(s: string): string {
  return `"${s.replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

function main(): void {
  console.log(`=== worker dry 验证 (AGENT_WORKER=${config.worker.kind}) ===`);
  const probe = probeWorker();
  console.log(`探活 ${config.worker.kind} --version : ${probe.ok ? "OK" : "FAIL"} -> ${probe.version}`);

  const dir = ".worktrees\\T1-<timestamp>";
  const inv = buildInvocation(demoTask, dir);
  const display = [inv.command, ...inv.args.map((a) => (a.includes(" ") || a.includes("\n") ? shellQuote(a) : a))].join(" ");
  console.log(`\nlive+ALLOW_BILLED_AGENT_RUNS=true 时将执行(下面仅展示，本次未运行模型)：`);
  console.log(`  cwd = ${dir}`);
  console.log(`  $ ${display.length > 300 ? display.slice(0, 300) + " …" : display}`);
  console.log(`\n门控现状: RUN_MODE=${config.runMode} | worker.real=${config.worker.real}`);
  console.log(`→ 真跑一次需: 设 RUN_MODE=live 且 ALLOW_BILLED_AGENT_RUNS=true（计费，逐项授权）`);
}

main();
