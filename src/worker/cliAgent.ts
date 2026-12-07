/**
 * 真实 headless coding agent worker 适配器。支持 claude / codex。
 * 关键安全设计：
 *  - 只在 worktree 目录内运行（cwd 锁定），绝不碰基线分支。
 *  - run() 会发**计费模型请求**，因此上层用 config.worker.real(live+ALLOW_BILLED_AGENT_RUNS) 严格门控。
 *  - 本文件不主动触发 run()；dry 验证只调 buildInvocation + `--version`（免费）。
 */
import { spawnSync, execFileSync } from "child_process";
import { config } from "../config";
import { AgentOutput, Task } from "../types";
import { buildContextPack, ContextPack } from "./contextPack";

export interface Invocation {
  command: string;
  args: string[];
  cwd: string;
  /** 任务 prompt 走 stdin，绝不拼进命令行 —— 消除 shell 注入面。 */
  stdin: string;
}

function buildPrompt(task: Task, ctx: ContextPack): string {
  const acc = task.acceptance.map((a) => `- ${a.text}${a.machineCheckable ? " (可机器验证)" : ""}`).join("\n");
  const scope = (task.scope && task.scope.length)
    ? `只在以下范围内新建/修改文件：${task.scope.join(", ")}。`
    : "尽量把改动限制在最相关的目录内。";
  return (
    `你在一个 git worktree 内工作（当前目录即仓库根）。\n` +
    `严格约束（为控成本）：\n` +
    `- ${scope}\n` +
    `- 禁止遍历/扫描整个仓库；禁止读取 node_modules、.git、锁文件、二进制。\n` +
    `- 下面的"仓库结构 + 相关已有文件"已提供，能据此完成就不要再去 Read 额外文件。\n` +
    `- 只创建/修改本任务必需的文件，保持最小改动。\n\n` +
    `【任务】${task.title}\n【详情】${task.detail}\n【验收标准】\n${acc}\n\n` +
    `${ctx.pack}\n\n完成后简述你改了哪些文件。`
  );
}

/** 构造将执行的命令（不执行）。prompt 走 stdin；claude 用 cwd 锁目录，codex 用 -C。 */
export function buildInvocation(
  task: Task,
  worktreeDir: string,
  tools: string[] = ["Read", "Edit", "Write"],
  ctx?: ContextPack
): Invocation {
  const pack = ctx || buildContextPack(worktreeDir, task, config.worker.contextBudget);
  const stdin = buildPrompt(task, pack);
  if (config.worker.kind === "codex") {
    // codex 0.164.0 无 --full-auto；用 workspace-write 沙箱(限本 worktree)+ approve-for-me 自动审批(不卡 TTY)
    return { command: "codex", args: ["exec", "-C", worktreeDir, "-s", "workspace-write", "--approve-for-me", "--skip-git-repo-check"], cwd: worktreeDir, stdin };
  }
  const args = ["-p", "--output-format", "json", "--allowedTools", ...tools, "--dangerously-skip-permissions"];
  if (config.worker.model) args.splice(1, 0, "--model", config.worker.model); // claude -p --model X ...
  return { command: "claude", args, cwd: worktreeDir, stdin };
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

    // claude --output-format json 是单个 JSON；解析 cost/usage 做可观测。
    let costUsd: number | undefined,
      inputTokens: number | undefined,
      cacheReadTokens: number | undefined,
      outputTokens: number | undefined,
      turns: number | undefined,
      resultText = stdout.replace(/\s+/g, " ").slice(0, 300);
    try {
      const j = JSON.parse(stdout);
      costUsd = j.total_cost_usd;
      turns = j.num_turns;
      resultText = (typeof j.result === "string" ? j.result : stdout).replace(/\s+/g, " ").slice(0, 300);
      if (j.usage) {
        inputTokens = j.usage.input_tokens;
        cacheReadTokens = j.usage.cache_read_input_tokens;
        outputTokens = j.usage.output_tokens;
      }
    } catch {
      /* 非 JSON 输出，保留原文摘要 */
    }

    return {
      taskId: task.id,
      patchSummary:
        resultText + `  [${config.worker.kind} ${((Date.now() - started) / 1000).toFixed(1)}s]`,
      selfTestPassed: ok,
      filesChanged: files,
      costUsd,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      turns,
    };
  }
}
