/**
 * PR 状态轮询回流：把"人在 GitHub 上点了合入/关闭"这件事，同步回编排引擎的状态机。
 * 这是"全自动无人值守"的最后一块：worker 开 PR → 人 review → 轮询发现 merged → 推进下游。
 * 无 PAT（providerConfigured=false）时 getPullRequest 走 DRY-RUN 返回 open → 状态不变，安全。
 */
import { config } from "../config";
import { createStore } from "../store";
import { createRepoProvider } from "../repo";
import type { RepoProvider } from "../repo/provider";
import { advance } from "./stateMachine";
import { TaskState } from "../types";
import type { Store } from "../store";

export interface SyncResult {
  checked: number;
  merged: number;
  blocked: number;
  stillOpen: number;
  dryRun: boolean;
}

/** 对所有 REVIEW_PENDING 且有 PR 号的任务，轮询 PR 真实状态并推进。 */
export async function syncFromPRs(store: Store, provider: RepoProvider): Promise<SyncResult> {
  const dryRun = !providerConfiguredLive();
  const targets = (await store.all()).filter(
    (r) => r.state === TaskState.REVIEW_PENDING && r.prNumber !== undefined
  );
  const res: SyncResult = { checked: targets.length, merged: 0, blocked: 0, stillOpen: 0, dryRun };
  for (const r of targets) {
    const pr = await provider.getPullRequest(r.prNumber!);
    if (pr.state === "merged") {
      advance(r, TaskState.MERGED, "PR 已合并(轮询回流)");
      await store.save(r);
      res.merged++;
    } else if (pr.state === "closed") {
      advance(r, TaskState.BLOCKED, "PR 被关闭(需人工介入)");
      await store.save(r);
      res.blocked++;
    } else {
      res.stillOpen++;
    }
  }
  return res;
}

function providerConfiguredLive(): boolean {
  return config.runMode === "live" && (config.provider === "gitee" ? config.gitee.configured : config.github.configured);
}

async function main(): Promise<void> {
  const store = await createStore();
  const provider = createRepoProvider();
  console.log(`同步 PR 状态：provider=${provider.name} live=${config.runMode === "live"}`);
  const r = await syncFromPRs(store, provider);
  console.log(
    `检查 ${r.checked} 个待审 → merged ${r.merged} | closed→BLOCKED ${r.blocked} | 仍 open ${r.stillOpen}` +
      (r.dryRun ? "  [DRY-RUN：未配 PAT，PR 状态读不到真实值，保持原状]" : "")
  );
  await store.close();
}

// 仅在作为 CLI 入口直接运行时执行 main（被 UI import 时不跑）
if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
