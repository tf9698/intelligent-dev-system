/**
 * 从持久化库续跑：读回上次编排的任务，把未到终态的任务接着跑完。
 * 复用 executeRecord（与 dev 同一引擎），每步落库。
 * 用法：npm run resume   （配合 dev 时 AUTO_APPROVE=false 制造"未完成"再续跑）
 */
import { config } from "../config";
import { advance } from "./stateMachine";
import { topoWaves, downstreamOf } from "./scheduler";
import { executeRecord } from "./engine";
import { createAgentRunner } from "../worker/agentRunner";
import { createRepoProvider } from "../repo";
import { createGitClient } from "../repo/git";
import { createStore } from "../store";
import { TaskState } from "../types";

async function main(): Promise<void> {
  const store = createStore();
  const records = store.all();
  if (!records.length) {
    console.log(`库(${config.store.driver}:${config.store.path})无任务。先跑 npm run dev "<需求>"`);
    store.close();
    return;
  }
  const tasks = records.map((r) => r.task);
  const byId = new Map(records.map((r) => [r.task.id, r]));
  const pending = records.filter((r) => r.state !== TaskState.MERGED && r.state !== TaskState.BLOCKED);
  console.log(`resume: 共 ${records.length} 任务，未完成 ${pending.length} | autoApprove=${config.autoApprove}`);
  if (!pending.length) {
    console.log("无待办，全部已终态。");
    store.close();
    return;
  }

  const ctx = {
    runner: createAgentRunner(),
    provider: createRepoProvider(),
    git: createGitClient(),
    store,
    autoApprove: config.autoApprove,
  };

  const { waves, cyclic } = topoWaves(tasks);
  cyclic.forEach((id) => {
    const rr = byId.get(id)!;
    if (rr.state !== TaskState.BLOCKED && rr.state !== TaskState.MERGED) {
      advance(rr, TaskState.BLOCKED, "依赖无法满足");
      store.save(rr);
    }
  });

  for (const wave of waves) {
    for (const t of wave) {
      const r = byId.get(t.id)!;
      if (r.state === TaskState.MERGED || r.state === TaskState.BLOCKED) continue;
      await executeRecord(r, ctx);
      console.log(`  ${t.id}: → ${r.state}`);
    }
    const failed = new Set(store.all().filter((x) => x.state === TaskState.BLOCKED).map((x) => x.task.id));
    if (failed.size) {
      downstreamOf(tasks, failed).forEach((id) => {
        const rr = byId.get(id)!;
        if (rr.state !== TaskState.BLOCKED && rr.state !== TaskState.MERGED) {
          advance(rr, TaskState.BLOCKED, "上游失败");
          store.save(rr);
        }
      });
    }
  }

  console.log("\nresume 后状态:");
  for (const r of store.all()) console.log(`  ${r.task.id}: ${r.state}`);
  store.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
