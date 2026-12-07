/**
 * Coding agent 执行器的抽象 + 离线 mock 实现。
 * 铁律：worker 永远产出到一个独立分支/worktree，绝不直接写主干。
 * M1 起把 MockAgentRunner 换成真 worker（OpenHands / Codex CLI headless）。
 */
import * as fs from "fs";
import * as path from "path";
import { config } from "../config";
import { AgentOutput, Task } from "../types";
import { CliAgentRunner } from "./cliAgent";

export interface AgentRunner {
  /** 把代码改动写进给定的 worktree 目录（分支由 GitClient 创建）。 */
  run(task: Task, worktreeDir: string): Promise<AgentOutput>;
}

/**
 * 离线 mock：真的在 worktree 里落一个文件，模拟"agent 写了一段代码"。
 * 不再生成分支名——分支归 git 层，避免职责重叠。
 */
class MockAgentRunner implements AgentRunner {
  async run(task: Task, worktreeDir: string): Promise<AgentOutput> {
    fs.mkdirSync(worktreeDir, { recursive: true });
    const safe = task.id.replace(/[^\w.-]/g, "_"); // 命名空间 id 含 '/' 时净化，避免嵌套路径/非法符号
    const outFile = path.join(worktreeDir, `gen_${safe}.ts`);
    const body =
      `// 由 MockAgentRunner 生成（占位，M1 换成真 coding agent）\n` +
      `// task: ${task.id} - ${task.title}\n` +
      `export function impl_${safe}(): string {\n` +
      `  return "TODO: implement acceptance criteria";\n}\n`;
    fs.writeFileSync(outFile, body, "utf8");
    return {
      taskId: task.id,
      patchSummary: `新增 ${path.basename(outFile)}（占位实现，含验收标准提示）`,
      selfTestPassed: true,
      filesChanged: [path.basename(outFile)],
    };
  }
}

export function createAgentRunner(): AgentRunner {
  // 真 worker 仅在 live + 显式计费开关满足时启用；否则 mock（零成本、离线可跑）。
  if (config.worker.real) {
    console.log(`  [worker] 使用真实 headless agent: ${config.worker.kind} (计费)`);
    return new CliAgentRunner();
  }
  return new MockAgentRunner();
}
