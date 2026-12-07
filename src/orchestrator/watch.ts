/**
 * 定时自动同步：本地常驻轮询 PR 状态并回流，免手动点"同步"。
 * 非计费（只读 GET PR 状态），不需要公网服务（方向是 你→api.github.com）。
 * 跑法：RUN_MODE=live npm run sync:watch   （Ctrl+C 停止；默认每 120s 一次）
 * 间隔：SYNC_INTERVAL_SEC=60 npm run sync:watch
 */
import { config } from "../config";
import { createStore } from "../store";
import { createRepoProvider } from "../repo";
import { syncFromPRs } from "./poller";

const intervalSec = parseInt(process.env.SYNC_INTERVAL_SEC || "120", 10);

async function tick(): Promise<void> {
  const store = await createStore();
  const provider = createRepoProvider();
  try {
    const r = await syncFromPRs(store, provider);
    const line = `[${new Date().toLocaleTimeString()}] 检查 ${r.checked} → merged ${r.merged} / blocked ${r.blocked} / open ${r.stillOpen}${r.dryRun ? " [DRY-RUN]" : ""}`;
    console.log(line);
  } catch (e: any) {
    console.log(`[${new Date().toLocaleTimeString()}] 同步出错: ${String(e?.message || e).slice(0, 120)}`);
  } finally {
    await store.close();
  }
}

async function main(): Promise<void> {
  const once = process.argv.includes("--once");
  console.log(`sync:watch ${once ? "(单次)" : "启动"}：provider=${config.provider} live=${config.runMode === "live"} 间隔=${intervalSec}s${once ? "" : "（Ctrl+C 停止）"}`);
  await tick();
  if (once) return;
  setInterval(tick, intervalSec * 1000);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
