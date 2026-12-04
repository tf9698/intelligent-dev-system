/**
 * 真实 headless coding agent worker 适配器。支持 claude / codex。
 * 关键安全设计：
 *  - 只在 worktree 目录内运行（cwd 锁定），绝不碰基线分支。
 *  - run() 会发**计费模型请求**，因此上层用 config.worker.real(live+ALLOW_BILLED_AGENT_RUNS) 严格门控。
 *  - 本文件不主动触发 run()；dry 验证只调 buildInvocation + `--version`（免费）。
 */
import { spawnSync } from "child_process";
import { execFileSync } from "child_process";
import { config } from "../config";
import { AgentOutput, Task } from "../types";

export interface Invocation {
  command: string;
  args: string[];
  cwd: string;
  /** 任务 prompt 走 stdin，绝不拼进命令行 —— 消除 shell 注入面。 */
  stdin: string;
}

function buildPrompt(task: Task): string {
  const acc = task.acceptance.map((a) => `- ${a.text}${a.machineCheckable ? " (可机器验证)" : ""}`).join("\n");
  return (
    `你在一个 git worktree 内工作，只允许修改当前目录文件，禁止切换分支或操作仓库外路径。\n` +
    `请完成以下开发任务并尽量让改动可编译/可通过：\n` +
    `【任务】${task.title}\n【详情】${task.detail}\n【验收标准】\n${acc}\n` +
    `完成后简要说明你改了哪些文件。`
  );
}

/** 构造将执行的命令（不执行）。prompt 走 stdin；claude 用 cwd 锁目录，codex 用 -C。 */
export function buildInvocation(
  task: Task,
  worktreeDir: string,
  tools: string[] = ["Read", "Edit", "Write", "Bash"]
): Invocation {
  const stdin = buildPrompt(task);
  if (config.worker.kind === "codex") {
    return {
      command: "codex",
      args: ["exec", "--full-auto", "-C", worktreeDir],
      cwd: worktreeDir,
      stdin,
    };
  }
  return {
    command: "claude",
    args: [
      "-p",
      "--output-format",
      "json",
      "--allowedTools",
      ...tools,
      "--dangerously-skip-permissions",
    ],
    cwd: worktreeDir,
    stdin,
  };
}

/** 探活：跑 `<cli> --version`（免费），确认 worker 二进制可用。 */
export function probeWorker(): { ok: boolean; version: string } {
  try {
    const out = execFileSync(config.worker.kind, ["--version"], {
      encoding: "utf8",
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 20000,
    }).trim();
    return { ok: true, version: out };
  } catch (e: any) {
    return { ok: false, version: String(e?.message || e).slice(0, 120) };
  }
}

function changedFiles(dir: string): string[] {
  try {
    const out = execFileSync("git", ["status", "--porcelain"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.slice(3).trim());
  } catch {
    return [];
  }
}

/** 计费调用。仅在门控满足时被 worker 工厂启用。 */
export class CliAgentRunner {
  constructor(private tools?: string[]) {}
  async run(task: Task, worktreeDir: string): Promise<AgentOutput> {
    const { command, args, cwd, stdin } = buildInvocation(task, worktreeDir, this.tools);
    const started = Date.now();
    const res = spawnSync(command, args, {
      cwd,
      input: stdin, // prompt 经 stdin 注入，命令行不含任何任务文本
      shell: true, // Windows 下解析 claude.cmd/codex.cmd；argv 无用户数据，注入面已消除
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 10 * 60 * 1000,
    });
    const stdout = res.stdout || "";
    const files = changedFiles(worktreeDir);
    const ok = res.status === 0 && files.length > 0;
    return {
      taskId: task.id,
      patchSummary:
        (stdout.replace(/\s+/g, " ").slice(0, 400) || "(无输出)") +
        `  [${config.worker.kind} ${((Date.now() - started) / 1000).toFixed(1)}s]`,
      selfTestPassed: ok,
      filesChanged: files,
    };
  }
}
