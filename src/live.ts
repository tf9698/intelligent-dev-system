/**
 * 接 GitHub 真仓：只读连通校验 + 推送 agent 分支 + 开真 PR。
 * 凭据只从 .env 读，绝不打印/回显 token（推送输出已屏蔽）。
 * 用法：
 *   RUN_MODE=live npm run verify:github          # 免费只读 GET，验证 token+仓库可达
 *   RUN_MODE=live npm run live:pr                # 推送最新 agent 分支 + main → 开 PR（写你账号）
 *   RUN_MODE=live npm run live:pr agent/T1-xxxx  # 指定分支
 *
 * 前置：GitHub 建 fine-grained PAT（仅该仓 Pull requests/Contents 读写）+ 一个**空仓库**。
 */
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

function requireCreds(): void {
  if (!config.github.configured) {
    throw new Error("未配置 GITHUB_TOKEN / GITHUB_OWNER（.env）。请先建 PAT 并填 .env。");
  }
}

async function verify(): Promise<void> {
  requireCreds();
  const { owner, repo } = config.github;
  console.log(`只读校验 GET /repos/${owner}/${repo} （不写入、不计费）`);
  const res = await fetch(`${API}/repos/${owner}/${repo}`, { headers: authHeaders() });
  if (res.status === 404) throw new Error(`仓库不存在或 token 无权限 (404)`);
  if (!res.ok) throw new Error(`GitHub 返回 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as any;
  const empty = j.size === 0;
  console.log(`✅ 连通成功: ${j.full_name} | 默认分支=${j.default_branch} | size=${j.size}KB${empty ? "（空仓，未初始化）" : ""}`);
  console.log(`   提示: 空仓可直接 push main; 非空且无匹配提交会被拒(不会 force)。`);
}

async function pr(branchArg?: string): Promise<void> {
  requireCreds();
  await verify();
  const { owner, repo, token } = config.github;
  const git = createGitClient();
  if (!git.isRepo()) throw new Error(`本地目标非 git 仓: ${config.git.targetPath}`);

  const branch = branchArg || git.latestAgentBranch();
  if (!branch) throw new Error("没有可推送的 agent/* 分支（先跑 worker:pilot 生成）");
  console.log(`\n将推送分支: ${branch}`);

  const pushUrl = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;

  // 1) 先确保 base(main) 存在（空仓首次需要）。失败不致命（可能已存在）。
  const mainPush = git.pushRefWithToken("main:main", pushUrl, token);
  console.log(`  push main: ${mainPush.ok ? "OK" : "跳过/已存在"}${mainPush.ok ? "" : " -> " + mainPush.masked.slice(0, 120)}`);

  // 2) 推送 agent 分支
  const brPush = git.pushRefWithToken(`${branch}:${branch}`, pushUrl, token);
  if (!brPush.ok) throw new Error(`push ${branch} 失败: ${brPush.masked}`);
  console.log(`  push ${branch}: OK`);

  // 3) 开真 PR（provider 走 REST，base=main，不 auto-merge）
  const provider = createRepoProvider();
  const fakeTask = { id: branch.split("/")[1] || "pilot", title: "agent 产出（试点 PR）", detail: `由智能开发系统 pilot 生成的 ${branch}`, dependsOn: [], acceptance: [] };
  const result = { taskId: fakeTask.id, branch, patchSummary: `推送自本地试点分支 ${branch}`, selfTestPassed: true, filesChanged: [] };
  const prRef = await provider.openPullRequest(fakeTask as any, result as any, "main");
  console.log(`\n✅ 已开真 PR #${prRef.number}: ${prRef.webUrl}`);
  console.log("   请在 GitHub 上人工 review 后合入（系统不 auto-merge）。");
}

async function main(): Promise<void> {
  const mode = process.argv[2] || "verify";
  if (mode === "verify") await verify();
  else if (mode === "pr") await pr(process.argv[3]);
  else throw new Error(`未知模式 ${mode}（verify|pr）`);
}

main().catch((e) => {
  console.error(`\n❌ ${e.message || e}`);
  process.exit(1);
});
