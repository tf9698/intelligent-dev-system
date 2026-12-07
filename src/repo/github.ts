/**
 * GitHub 适配（主战场）。用 REST + fine-grained PAT（Authorization: Bearer）。
 * 未配置 / mock 模式 -> DRY-RUN，只打印不发请求；配置后走真 api.github.com。
 * 注意：开 PR 前该 head 分支必须已 push 到远端（M1 的 git 集成负责），否则 GitHub 报 422。
 */
import { config, providerConfigured } from "../config";
import { AgentResult, Task } from "../types";
import { buildPrMeta, IssueRef, PRState, PullRequestRef, RepoProvider } from "./provider";

const API = "https://api.github.com";

function mapState(raw: string, mergedAt: unknown): PRState {
  if (raw === "closed" && mergedAt) return "merged";
  if (raw === "closed") return "closed";
  return "open";
}

export class GithubProvider implements RepoProvider {
  readonly name = "github";
  private dry = !providerConfigured();

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${config.github.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    };
  }
  private path(): string {
    return `${config.github.owner}/${config.github.repo}`;
  }
  private log(msg: string): void {
    console.log(`  [github${this.dry ? ":DRY-RUN" : ""}] ${msg}`);
  }

  async openPullRequest(task: Task, result: AgentResult, base = "main"): Promise<PullRequestRef> {
    const { title, body } = buildPrMeta(task, result);
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/pulls  title="${title}" head=${result.branch} base=${base}`);
      return { number: 0, webUrl: "https://github.com/DRY-RUN", state: "open" };
    }
    const res = await fetch(`${API}/repos/${this.path()}/pulls`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ title, head: result.branch, base, body }),
    });
    if (!res.ok) throw new Error(`GitHub 开 PR 失败: ${res.status} ${await res.text()}`);
    const j = (await res.json()) as any;
    return { number: j.number, webUrl: j.html_url, state: "open" };
  }

  async getPullRequest(number: number): Promise<PullRequestRef> {
    if (this.dry) {
      this.log(`would GET /repos/${this.path()}/pulls/${number}`);
      return { number, webUrl: "https://github.com/DRY-RUN", state: "open" };
    }
    const res = await fetch(`${API}/repos/${this.path()}/pulls/${number}`, { headers: this.headers() });
    if (!res.ok) throw new Error(`GitHub 读 PR 失败: ${res.status}`);
    const j = (await res.json()) as any;
    return { number, webUrl: j.html_url, state: mapState(j.state, j.merged_at) };
  }

  async createIssue(task: Task): Promise<IssueRef> {
    const title = `[智能开发系统] ${task.id}: ${task.title}`;
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/issues  title="${title}"`);
      return { number: 0, webUrl: "https://github.com/DRY-RUN" };
    }
    const res = await fetch(`${API}/repos/${this.path()}/issues`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ title, body: task.detail }),
    });
    if (!res.ok) throw new Error(`GitHub 建 issue 失败: ${res.status} ${await res.text()}`);
    const j = (await res.json()) as any;
    return { number: j.number, webUrl: j.html_url };
  }

  async commentOnPullRequest(number: number, body: string): Promise<void> {
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/issues/${number}/comments (${body.length} 字符)`);
      return;
    }
    const res = await fetch(`${API}/repos/${this.path()}/issues/${number}/comments`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ body }),
    });
    if (!res.ok) throw new Error(`GitHub PR 评论失败: ${res.status} ${await res.text()}`);
  }
}
