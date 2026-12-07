/**
 * 从持久化库续跑：读回上次编排，把未到终态的任务接着跑完。
 * 逻辑全在 engine.runPending（与 dev 复用），本文件只做装配 + 打印。
 * 用法：npm run resume   （配合 dev 时 AUTO_APPROVE=false 制造"未完成"再续跑）
 */
import { config } from "../config";
import { runPending } from "./engine";
import { createAgentRunner } from "../worker/agentRunner";
import { createRepoProvider } from "../repo";
import { createGitClient } from "../repo/git";
import { createStore } from "../store";

async function main(): Promise<void> {
  const store = await createStore();
  const all = await store.all();
  if (!all.length) {
    console.log(`库(${config.store.driver}:${config.store.path})无任务。先跑 npm run dev "<需求>"`);
    await store.close();
    return;
  }
  const ctx = {
    runner: createAgentRunner(),
    provider: createRepoProvider(),
    git: createGitClient(),
    store,
    autoApprove: config.autoApprove,
  };
  console.log(`resume: driver=${config.store.driver} autoApprove=${config.autoApprove}`);
  const s = await runPending(store, ctx);
  console.log(`续跑完成：共 ${s.total} | 本次待办 ${s.wasPending} → 合入 ${s.merged} | BLOCKED ${s.blocked}`);
  for (const r of await store.all()) console.log(`  ${r.task.id}: ${r.state}`);
  await store.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
