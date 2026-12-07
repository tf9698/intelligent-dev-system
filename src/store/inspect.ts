/**
 * 跨进程读回持久化状态——证明 store 真落盘、重启不丢。
 * 跑法：npm run store:inspect   （与 dev 是不同进程，能读到上次写的行）
 */
import { config } from "../config";
import { createStore } from "./index";

async function main(): Promise<void> {
  const store = await createStore();
  console.log(`driver=${store.driver} | path=${config.store.path}`);
  const all = await store.all();
  console.log(`持久化任务数: ${all.length}`);
  for (const r of all) {
    console.log(
      `  ${r.task.id} state=${r.state} deps[${r.task.dependsOn.join(",") || "-"}] ` +
        `branch=${r.result?.branch || "-"} cost=${r.result?.costUsd ?? "-"} history=${r.history.length}`
    );
  }
  await store.close();
}
main();
