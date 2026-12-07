/**
 * 接 GitHub 真仓。两种凭据路径，都**不经我手回显密钥**：
 *  A) GCM（推荐）：本机 credential.helper=manager 已存 GitHub 凭据 → git push 直接复用，无需 token。
 *     此路径无 PAT 时，推送后打印 GitHub 一键开 PR 的 compare 链接。
 *  B) PAT：若 .env 配了 GITHUB_TOKEN，则额外用 REST 自动开 PR。
 *
 * 用法（owner/repo 走 .env 的 GITHUB_OWNER/GITHUB_REPO，或命令行参数）：
 *   npm run verify:github [owner/repo]   只读 ls-remote / GET，验证可达，不写入不计费
 *   npm run live:pr       [owner/repo]   推送 main + 最新 agent/* → 开 PR(自动或一键链接)
 */
import { execFileSync } from "child_process";
import { config } from "./config";
import { createRepoProvider } from "./repo";
import { createGitClient } from "./repo/git";

const API = "https://api.github.com";

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${config.github.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/** owner/repo 解析：命令行 "owner/repo" 优先，其次 .env。 */
function resolveRepo(argv?: string): { owner: string; repo: string } {
  if (argv && argv.includes("/")) {
    const [owner, repo] = argv.split("/");
    return { owner, repo };
  }
  return { owner: config.github.owner, repo: config.github.repo };
}

function hasToken(): boolean {
  return !!config.github.token;
}

/** 只读可达性检查：有 token 用 API GET，否则用 git ls-remote（GCM 认证）。 */
async function verify(argv?: string): Promise<void> {
  const { owner, repo } = resolveRepo(argv);
  if (!owner || !repo) throw new Error("需提供 owner/repo（.env 的 GITHUB_OWNER，或命令行 owner/repo）");
  if (hasToken()) {
    console.log(`只读校验(API) GET /repos/${owner}/${repo}`);
    const res = await fetch(`${API}/repos/${owner}/${repo}`, { headers: authHeaders() });
    if (res.status === 404) throw new Error("仓库不存在或 token 无权限(404)");
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const j = (await res.json()) as any;
    console.log(`✅ 可达: ${j.full_name} | 默认分支=${j.default_branch} | size=${j.size}KB${j.size === 0 ? "(空仓)" : ""}`);
  } else {
    console.log(`只读校验(ls-remote, GCM 认证) https://github.com/${owner}/${repo}.git`);
    try {
      const out = execFileSync("git", ["ls-remote", "--heads", `https://github.com/${owner}/${repo}.git`], {
        encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000,
      });
      console.log(out.trim() ? `✅ 可达且已有分支:\n${out.trim().slice(0, 300)}` : `✅ 可达(空仓，无分支)`);
    } catch (e: any) {
      throw new Error(`ls-remote 失败：仓库不存在 或 GCM 未认证 GitHub。${String(e?.stderr || e).slice(0, 200)}`);
    }
  }
}

/** 用 GCM（不带 token）推送一个 refspec。返回 {ok, out}。 */
function pushGcm(url: string, refspec: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync("git", ["push", url, refspec], {
      cwd: config.git.targetPath, encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"], timeout: 120000,
    });
    return { ok: true, out };
  } catch (e: any) {
    return { ok: false, out: String(e?.stderr || e?.message || e) };
  }
}

async function pr(ownerRepoArg?: string): Promise<void> {
  const { owner, repo } = resolveRepo(ownerRepoArg);
  if (!owner || !repo) throw new Error("需提供 owner/repo");
  await verify(ownerRepoArg);

  const git = createGitClient();
  if (!git.isRepo()) throw new Error(`本地目标非 git 仓: ${config.git.targetPath}`);
  // 分支：命令行第 4 个参数(argv[4])可选指定，否则取最新 agent/* 分支。
  const branch = process.argv[4] || git.latestAgentBranch();
  if (!branch) throw new Error("没有可推送的 agent/* 分支（先跑 worker:pilot）");

  console.log(`\n将推送: branch=${branch}`);
  if (git.hasRemote()) {
    // 优先 origin（推荐 SSH over 443，避开大陆 github.com 被 reset）
    const mp = pushGcm(config.git.remoteName, "main:main");
    console.log(`  push main(${config.git.remoteName}): ${mp.ok ? "OK" : "跳过/已存在"}`);
    const bp = pushGcm(config.git.remoteName, `${branch}:${branch}`);
    if (!bp.ok) throw new Error(`push ${branch} 失败: ${bp.out.slice(0, 300)}`);
    console.log(`  push ${branch}(${config.git.remoteName}): OK`);
  } else {
    const url = hasToken()
      ? `https://x-access-token:${config.github.token}@github.com/${owner}/${repo}.git`
      : `https://github.com/${owner}/${repo}.git`;
    const mainPush = pushGcm(url, "main:main");
    console.log(`  push main: ${mainPush.ok ? "OK" : "跳过/已存在或需非空"}`);
    const brPush = pushGcm(url, `${branch}:${branch}`);
    if (!brPush.ok) throw new Error(`push ${branch} 失败: ${brPush.out.slice(0, 300)}`);
    console.log(`  push ${branch}: OK`);
  }

  if (hasToken()) {
    const provider = createRepoProvider();
    const fakeTask = { id: branch.split("/")[1] || "pilot", title: "agent 产出（试点 PR）", detail: `智能开发系统 pilot 生成 ${branch}`, dependsOn: [], acceptance: [] };
    const result = { taskId: fakeTask.id, branch, patchSummary: `推送自 ${branch}`, selfTestPassed: true, filesChanged: [] };
    const ref = await provider.openPullRequest(fakeTask as any, result as any, "main");
    console.log(`\n✅ 已自动开 PR #${ref.number}: ${ref.webUrl}`);
  } else {
    const compare = `https://github.com/${owner}/${repo}/compare/main...${encodeURIComponent(branch)}?expand=1`;
    console.log(`\nℹ 未配 PAT，已推分支。点下面链接一键开 PR（review 后再合，不 auto-merge）：\n  ${compare}`);
  }
}

async function main(): Promise<void> {
  const mode = process.argv[2] || "verify";
  const arg = process.argv[3];
  if (mode === "verify") await verify(arg);
  else if (mode === "pr") await pr(arg);
  else throw new Error(`未知模式 ${mode}（verify|pr）`);
}

main().catch((e) => {
  console.error(`\n❌ ${e.message || e}`);
  process.exit(1);
});
