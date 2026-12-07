/**
 * e2e 冒烟测试（CI 安全：纯 mock、零网络、零 GitHub、零计费）。
 * 起真实 UI 子进程 → 探活 → POST /api/run(mock worker) → 断言 /api/state、/api/runs、首页能渲染真数据。
 * 跑法：npm run e2e
 */
import { spawn, execFileSync, ChildProcess } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}`;
const dbPath = path.join(os.tmpdir(), `ids-e2e-${Date.now().toString(36)}.db`);
const repoPath = path.join(os.tmpdir(), `ids-e2e-repo-${Date.now().toString(36)}`);

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok  " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}

async function waitForReady(child: ChildProcess, timeoutMs = 30000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) return false; // 子进程提前退出
    try {
      const r = await fetch(`${BASE}/api/state`);
      if (r.ok) return true;
    } catch {
      /* 还没起来 */
    }
    await new Promise((res) => setTimeout(res, 300));
  }
  return false;
}

async function main(): Promise<void> {
  // 隔离用临时 git 仓（无 origin）：mock worker 的 worktree/commit 都落这里，绝不碰真仓/真 GitHub
  fs.mkdirSync(repoPath, { recursive: true });
  const g = (args: string[]) => execFileSync("git", args, { cwd: repoPath, stdio: "ignore" });
  g(["init", "-q"]); g(["config", "user.email", "e2e@t"]); g(["config", "user.name", "e2e"]);
  fs.writeFileSync(path.join(repoPath, "seed.txt"), "seed\n");
  g(["add", "-A"]); g(["commit", "-q", "-m", "seed"]);

  const tsxCli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  // 直接 spawn node 跑 tsx cli（不用 npx 包装）→ child.kill() 能直接终止服务进程
  const child = spawn(process.execPath, [tsxCli, "src/ui/server.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), STORE: "sqlite", STORE_PATH: dbPath, TARGET_REPO_PATH: repoPath, RUN_MODE: "mock", ALLOW_BILLED_AGENT_RUNS: "", GITHUB_TOKEN: "" },
    stdio: "ignore",
  });

  try {
    const ready = await waitForReady(child);
    assert(ready, "UI 子进程起来并响应 /api/state");
    if (!ready) { console.error("服务未就绪，终止"); return; }

    // 初始库空
    const s0 = await (await fetch(`${BASE}/api/state`)).json();
    assert(s0.ok && s0.nodes.length === 0, `初始 0 任务（实际 ${s0.nodes?.length}）`);

    // POST 跑一轮（mock worker，零计费）
    const runRes = await (await fetch(`${BASE}/api/run`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requirement: "e2e 冒烟：导出报告功能" }),
    })).json();
    assert(runRes.ok && runRes.summary.merged >= 1, `POST /api/run 合入 ${runRes.summary?.merged} 个任务`);

    // 看板应能渲染真数据
    const s1 = await (await fetch(`${BASE}/api/state`)).json();
    assert(s1.nodes.length >= 4, `/api/state 现有 ${s1.nodes.length} 个任务`);
    assert(s1.nodes.every((n: any) => ["MERGED", "BLOCKED", "REVIEW_PENDING"].includes(n.state)), "所有任务处于合法终态/待审态");
    assert(s1.edges.length >= 1, `依赖边 ${s1.edges.length} 条（DAG 已渲染）`);

    // runs 列表 + 波次
    const rs = await (await fetch(`${BASE}/api/runs`)).json();
    assert(rs.ok && rs.runs.length >= 1 && rs.runs[0].waves.length >= 1, `runs ${rs.runs.length} 条，首条含波次`);

    // 首页含操作台按钮
    const html = await (await fetch(BASE)).text();
    assert(html.includes("btnRun") && html.includes("/api/run"), "首页含操作台按钮与接口");
  } finally {
    child.kill();
  }
}

main().then(() => {
  console.log(failed === 0 ? "\ne2e 全部通过" : `\ne2e ${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}).catch((e) => {
  console.error("e2e 异常:", e);
  process.exit(1);
});
