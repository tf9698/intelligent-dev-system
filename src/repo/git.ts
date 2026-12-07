/**
 * 本地 git 集成。负责 worktree 建分支 / commit / push——这是"agent 代码真正落到远端"的关键。
 * 铁律：worker 的改动只进 agent/* 分支（独立 worktree），绝不动基线分支。
 * push 是凭据边界：无远端时 DRY-RUN（本地仍真建分支+commit，闭环可验证）。
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { config } from "../config";

function git(args: string[], cwd?: string): string {
  try {
    return execFileSync("git", args, {
      cwd: cwd ?? config.git.targetPath,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (e: any) {
    const err = e?.stderr ? String(e.stderr).trim() : String(e?.message || e);
    throw new Error(`git ${args.join(" ")} 失败: ${err}`);
  }
}

export class GitClient {
  isRepo(): boolean {
    try {
      return git(["rev-parse", "--is-inside-work-tree"]) === "true";
    } catch {
      return false;
    }
  }

  /** 当前基线分支名（worktree 从它拉出）。 */
  baseBranch(): string {
    try {
      return git(["rev-parse", "--abbrev-ref", "HEAD"]);
    } catch {
      return "main";
    }
  }

  hasRemote(): boolean {
    try {
      return !!git(["remote", "get-url", config.git.remoteName]);
    } catch {
      return false;
    }
  }

  /** 从指定基线(默认当前基线分支)建独立 worktree + agent 分支。目录带时间戳，避免与历史残留冲突。 */
  createWorktree(taskId: string, baseRef?: string): { branch: string; dir: string; base: string } {
    const stamp = Date.now().toString(36);
    // 任务 id 可能含命名空间分隔符(如 r-xxx/T1)，落到路径/分支前净化
    const safe = taskId.replace(/[^\w.-]/g, "_");
    const base = baseRef || this.baseBranch();
    const branch = `agent/${safe}-${stamp}`;
    const dir = path.resolve(config.git.targetPath, ".worktrees", `${safe}-${stamp}`);
    git(["worktree", "prune"]); // 只清理失效的旧 worktree 注册，不碰普通目录
    git(["worktree", "add", dir, "-b", branch, base]);
    return { branch, dir, base };
  }

  /** 在 worktree 内提交全部改动，返回 commit sha。 */
  commitAll(dir: string, message: string): string | undefined {
    git(["add", "-A"], dir);
    const status = git(["status", "--porcelain"], dir);
    if (!status) return undefined; // 无改动，跳过空提交
    git(["commit", "-m", message], dir);
    return git(["rev-parse", "HEAD"], dir);
  }

  /** 推分支到远端。优先 origin（可配 SSH over 443，大陆稳）；其次 live+token 的 github.com URL；否则 DRY-RUN。 */
  push(branch: string): boolean {
    // 1) 已配 origin（推荐 SSH over 443，避开 github.com 被 reset）→ 直接走它
    if (this.hasRemote()) {
      try {
        git(["push", "-u", config.git.remoteName, branch]);
        console.log(`  [git] pushed ${branch} via ${config.git.remoteName}`);
        return true;
      } catch (e: any) {
        console.log(`  [git] origin push 失败: ${String(e?.stderr || e).slice(0, 120)}`);
        // 继续尝试 token URL 兜底
      }
    }
    // 2) 无 origin 或 origin 失败：live+GitHub token 时用一次性带 token 的 URL
    const { token, owner, repo } = config.github;
    if (config.runMode === "live" && config.provider === "github" && token && owner && repo) {
      const url = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
      const r = this.pushRefWithToken(`${branch}:${branch}`, url, token);
      if (!r.ok) {
        console.log(`  [git] push ${branch} 失败: ${r.masked.slice(0, 120)}`);
        return false;
      }
      console.log(`  [git] pushed ${branch} (token URL)`);
      return true;
    }
    console.log(`  [git:DRY-RUN] would push ${config.git.remoteName} ${branch}`);
    return false;
  }

  removeWorktree(dir: string): void {
    try {
      if (fs.existsSync(dir)) git(["worktree", "remove", "--force", dir]);
    } catch {
      /* 收尾失败不影响已建分支，忽略 */
    }
  }

  /** 最新一次 agent/* 分支名（按提交时间倒序）。 */
  latestAgentBranch(): string | undefined {
    try {
      const out = git(["branch", "--list", "agent/*", "--sort=-committerdate", "--format=%(refname:short)"]);
      return out.split(/\r?\n/).filter(Boolean)[0];
    } catch {
      return undefined;
    }
  }

  /**
   * 用一次性带 token 的 URL 推送指定分支（不把凭据写进 .git/config）。
   * 对输出做 token 屏蔽，避免回显泄漏。返回是否成功。
   */
  pushRefWithToken(refspec: string, url: string, token: string): { ok: boolean; masked: string } {
    try {
      const raw = execFileSync("git", ["push", url, refspec], {
        cwd: config.git.targetPath,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { ok: true, masked: (raw || "").split(token).join("***") };
    } catch (e: any) {
      const msg = String(e?.stderr || e?.message || e);
      return { ok: false, masked: msg.split(token).join("***").slice(0, 400) };
    }
  }
}

export function createGitClient(): GitClient {
  return new GitClient();
}
