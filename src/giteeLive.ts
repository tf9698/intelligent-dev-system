/**
 * Phase 0：Gitee 通路验证（针对你个人 Gitee 上的 **fork**，绝不碰团队仓）。
 * 全程不经我手回显 token。
 *
 *   npm run verify:gitee            免费只读：GET /user 确认 token + GET /repos/{owner}/{repo} 确认 fork 存在
 *   npm run gitee:pr  [分支]         从本地克隆(TARGET_REPO_PATH) push 一条 agent/* 分支到 fork → 自动开 PR（base=fork 默认分支）
 *
 * 前置（你来做，我不代做）：
 *   - 把 huangz1s/agent-cg fork 到你自己的 Gitee 账号
 *   - .env 里配：REPO_PROVIDER=gitee  RUN_MODE=live  GITEE_TOKEN=<私人令牌>  GITEE_OWNER=<你的用户名>  GITEE_REPO=agent-cg  TARGET_REPO_PATH=<本地克隆路径>
 *   - 该克隆的 HEAD 是干净的个人工作分支（不要在 hzs_dev 且带未提交改动的状态下跑）
 *
 * 诚实标注：本文件的 API 调用是「编译通过 + 逻辑对齐 Gitee v5」，但**尚未对真 Gitee 运行验证**——
 * Phase 0 的意义就是第一次真跑。push 认证若失败，按报错换 GITEE_USER。
 */
import { execFileSync } from "child_process";
import { config } from "./config";
import { createRepoProvider } from "./repo";
import { createGitClient } from "./repo/git";

const API = "https://gitee.com/api/v5";
const TOKEN = () => config.gitee.token;

function mustConfigured(): { owner: string; repo: string } {
  const { owner, repo } = config.gitee;
  if (!TOKEN() || !owner || !repo) {
    throw new Error("需在 .env 配 GITEE_TOKEN / GITEE_OWNER / GITEE_REPO（且 RUN_MODE=live、REPO_PROVIDER=gitee）");
  }
  return { owner, repo };
}

/** 只读：先验 token 有效，再验目标 fork 可达并取默认分支。 */
async function verify(): Promise<{ owner: string; repo: string; defaultBranch: string }> {
  const { owner, repo } = mustConfigured();

  const u = await fetch(`${API}/user?access_token=${TOKEN()}`);
  if (!u.ok) throw new Error(`GITEE_TOKEN 无效或权限不足 (GET /user ${u.status})`);
  const me = (await u.json()) as any;
  console.log(`✅ token 有效，登录用户 = ${me.login}`);

  const r = await fetch(`${API}/repos/${owner}/${repo}?access_token=${TOKEN()}`);
  if (r.status === 404) throw new Error(`仓库 ${owner}/${repo} 不存在/不可见（先 fork 到你账号，核对 GITEE_OWNER/GITEE_REPO）`);
  if (!r.ok) throw new Error(`Gitee GET /repos ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const j = (await r.json()) as any;
  console.log(`✅ fork 可达: ${j.full_name} | 默认分支=${j.default_branch} | fork=${!!j.fork} | size=${j.size}KB`);
  if (me.login && String(me.login).toLowerCase() !== String(owner).toLowerCase()) {
    console.log(`  ⚠ GITEE_OWNER=${owner} 与登录用户 ${me.login} 不一致——确认你是在往自己的 fork 推，而不是团队仓。`);
  }
  return { owner, repo, defaultBranch: j.default_branch || "master" };
}

/** 用带 token 的 HTTPS URL 浅克隆 fork 到 TARGET_REPO_PATH，随后把 origin 改回不含 token 的干净 URL。 */
function cloneFork(): void {
  const { owner, repo } = mustConfigured();
  const target = config.git.targetPath;
  const fs = require("fs") as typeof import("fs");
  if (fs.existsSync(target)) {
    console.log(`目标已存在，跳过克隆: ${target}`);
    return;
  }
  const user = config.gitee.user || "x-access-token";
  const authUrl = `https://${user}:${TOKEN()}@gitee.com/${owner}/${repo}.git`;
  const cleanUrl = `https://gitee.com/${owner}/${repo}.git`;
  console.log(`浅克隆 fork → ${target} (depth=1)`);
  try {
    execFileSync("git", ["clone", "--depth", "1", authUrl, target], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000,
    });
  } catch (e: any) {
    throw new Error(`clone 失败: ${String(e?.stderr || e?.message || e).replace(TOKEN(), "***")}`);
  }
  // 把 origin 换成不含 token 的干净 URL，避免令牌落进 .git/config。
  execFileSync("git", ["-C", target, "remote", "set-url", "origin", cleanUrl], { stdio: "ignore" });
  const head = execFileSync("git", ["-C", target, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
  console.log(`✅ 克隆完成: ${target} | 当前分支=${head} | origin 已设为干净 URL(不含 token)`);
}

/** 用带 token 的 HTTPS URL 推送一个 refspec（Gitee 无 SSH-over-443 的现成通道，走 HTTPS）。 */
function pushTokenUrl(refspec: string): { ok: boolean; out: string } {
  const user = config.gitee.user || "x-access-token";
  const url = `https://${user}:${TOKEN()}@gitee.com/${config.gitee.owner}/${config.gitee.repo}.git`;
  try {
    const out = execFileSync("git", ["push", url, refspec], {
      cwd: config.git.targetPath,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 180000,
    });
    return { ok: true, out };
  } catch (e: any) {
    return { ok: false, out: String(e?.stderr || e?.message || e).replace(TOKEN(), "***") };
  }
}

async function pr(branchArg?: string): Promise<void> {
  const { defaultBranch } = await verify();

  const git = createGitClient();
  if (!git.isRepo()) throw new Error(`本地目标非 git 仓: ${config.git.targetPath}（把 TARGET_REPO_PATH 指向你的克隆）`);
  const branch = branchArg || git.latestAgentBranch();
  if (!branch) throw new Error("没有可推送的 agent/* 分支（先跑 worker:pilot 或在 live 编排里产出一条）");

  console.log(`\n将推送: branch=${branch} → PR base=${defaultBranch}`);
  const bp = pushTokenUrl(`${branch}:${branch}`);
  if (!bp.ok) throw new Error(`push ${branch} 失败: ${bp.out.slice(0, 300)}`);
  console.log(`  push ${branch}: OK`);

  const provider = createRepoProvider();
  const fakeTask = {
    id: branch.split("/")[1] || "pilot",
    title: "agent 产出（Gitee Phase 0 试点 PR）",
    detail: "智能开发系统 Phase 0 通路验证：证明 push→开PR→回流 在你的 Gitee fork 上成立。",
    dependsOn: [],
    acceptance: [],
  };
  const result = { taskId: fakeTask.id, branch, patchSummary: `推送自 ${branch}`, selfTestPassed: true, filesChanged: [] };
  const ref = await provider.openPullRequest(fakeTask as any, result as any, defaultBranch);
  console.log(`\n✅ 已在你的 Gitee fork 自动开 PR #${ref.number}: ${ref.webUrl}`);
  console.log(`   合入后跑  npm run sync:prs  验证回流（REPO_PROVIDER=gitee）。`);
}

/** 只读查询某个 Gitee PR 的真实状态（证明轮询回流读的是真值，非 DRY-RUN）。 */
async function prState(number: number): Promise<void> {
  mustConfigured();
  const provider = createRepoProvider();
  const pr = await provider.getPullRequest(number);
  console.log(`provider=${provider.name} PR #${number} 真实状态 = ${pr.state} | ${pr.webUrl}`);
}

async function main(): Promise<void> {
  const mode = process.argv[2] || "verify";
  if (mode === "verify") await verify();
  else if (mode === "clone") await cloneFork();
  else if (mode === "state") await prState(parseInt(process.argv[3] || "1", 10));
  else if (mode === "pr") await pr(process.argv[3]);
  else throw new Error(`未知模式 ${mode}（verify|clone|state|pr）`);
}

main().catch((e) => {
  console.error(`\n❌ ${e.message || e}`);
  process.exit(1);
});
