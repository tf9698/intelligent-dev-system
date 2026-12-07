/**
 * Gitee 第二适配（团队需要时用）。实现同一个 RepoProvider 接口。
 * 现实约束：Gitee 的 webhook 事件面比 GitHub 薄，PR 状态推进更依赖**轮询** getPullRequest。
 * 未配置 / mock -> DRY-RUN。
 */
import { config, providerConfigured } from "../config";
import { AgentResult, Task } from "../types";
import { buildPrMeta, IssueRef, PRState, PullRequestRef, RepoProvider } from "./provider";

const API = "https://gitee.com/api/v5";

function mapState(raw: string): PRState {
  if (raw === "merged") return "merged";
  if (raw === "closed") return "closed";
  return "open";
}

export class GiteeProvider implements RepoProvider {
  readonly name = "gitee";
  private dry = !providerConfigured();

  private path(): string {
    return `${config.gitee.owner}/${config.gitee.repo}`;
  }
  private log(msg: string): void {
    console.log(`  [gitee${this.dry ? ":DRY-RUN" : ""}] ${msg}`);
  }

  async openPullRequest(task: Task, result: AgentResult, base = "master"): Promise<PullRequestRef> {
    const { title, body } = buildPrMeta(task, result);
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/pulls  title="${title}"`);
      return { number: 0, webUrl: "https://gitee.com/DRY-RUN", state: "open" };
    }
    const res = await fetch(`${API}/repos/${this.path()}/pulls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: config.gitee.token, title, head: result.branch, base, body }),
    });
    if (!res.ok) throw new Error(`Gitee 开 PR 失败: ${res.status} ${await res.text()}`);
    const j = (await res.json()) as any;
    return { number: j.number, webUrl: j.html_url, state: "open" };
  }

  async getPullRequest(number: number): Promise<PullRequestRef> {
    if (this.dry) {
      this.log(`would GET /repos/${this.path()}/pulls/${number}`);
      return { number, webUrl: "https://gitee.com/DRY-RUN", state: "open" };
    }
    const res = await fetch(
      `${API}/repos/${this.path()}/pulls/${number}?access_token=${config.gitee.token}`
    );
    if (!res.ok) throw new Error(`Gitee 读 PR 失败: ${res.status}`);
    const j = (await res.json()) as any;
    return { number, webUrl: j.html_url, state: mapState(j.state) };
  }

  async createIssue(task: Task): Promise<IssueRef> {
    const title = `[智能开发系统] ${task.id}: ${task.title}`;
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/issues  title="${title}"`);
      return { number: 0, webUrl: "https://gitee.com/DRY-RUN" };
    }
    const res = await fetch(`${API}/repos/${this.path()}/issues`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: config.gitee.token, title, body: task.detail }),
    });
    if (!res.ok) throw new Error(`Gitee 建 issue 失败: ${res.status} ${await res.text()}`);
    const j = (await res.json()) as any;
    return { number: j.number, webUrl: j.html_url };
  }

  async commentOnPullRequest(number: number, body: string): Promise<void> {
    if (this.dry) {
      this.log(`would POST /repos/${this.path()}/pulls/${number}/comments (${body.length} 字符)`);
      return;
    }
    const res = await fetch(`${API}/repos/${this.path()}/pulls/${number}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: config.gitee.token, body }),
    });
    if (!res.ok) throw new Error(`Gitee PR 评论失败: ${res.status} ${await res.text()}`);
  }
}
