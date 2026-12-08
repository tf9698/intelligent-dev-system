/**
 * 崩溃恢复 / 续跑 集成自检（全 mock：不碰 git/网络/模型，零计费，可进 CI）。
 * 覆盖：跳过已完成、续跑未完成、失败向下传导、幂等。
 * 跑法：npm run selftest:resume
 */
import { runPending, ExecCtx } from "./engine";
import { MemoryStore } from "../store/memory";
import { AgentResult, TaskRecord, TaskState } from "../types";
import type { AgentRunner } from "../worker/agentRunner";
import type { RepoProvider } from "../repo/provider";
import type { GitClient } from "../repo/git";

function mkTask(id: string, dependsOn: string[]) {
  return { id, title: id, detail: "", dependsOn, scope: [], acceptance: [{ id: "a", text: "x", machineCheckable: true }] };
}
function rec(id: string, dependsOn: string[], state: TaskState, seedHistory = 2): TaskRecord {
  const hist: TaskRecord["history"] = [];
  for (let i = 0; i < seedHistory; i++) hist.push({ state, at: `t${i}` });
  return { task: mkTask(id, dependsOn), state, history: hist };
}

function fakeRunner(fail: Set<string>): AgentRunner {
  return {
    async run(task) {
      return { taskId: task.id, patchSummary: "fake", selfTestPassed: !fail.has(task.id), filesChanged: ["x.ts"] };
    },
  };
}
const fakeProvider = {
  name: "fake",
  async openPullRequest(task: any, result: any) {
    return { number: 1, webUrl: "https://x/1", state: "open" as const };
  },
  async getPullRequest(n: number) {
    return { number: n, webUrl: "https://x", state: "open" as const };
  },
  async createIssue(task: any) {
    return { number: 0, webUrl: "https://x" };
  },
} as unknown as RepoProvider;
const fakeGit = {
  createWorktree: (id: string) => ({ branch: `agent/${id}`, dir: `/tmp/${id}` }),
  commitAll: () => "deadbeef",
  push: () => true,
  removeWorktree: () => {},
  baseBranch: () => "main",
} as unknown as GitClient;

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok  " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}
const stateOf = async (s: MemoryStore, id: string) => (await s.get(id))!.state;
const histLen = async (s: MemoryStore, id: string) => (await s.get(id))!.history.length;

async function scenario(name: string, fn: () => Promise<void>): Promise<void> {
  console.log(`\n[${name}]`);
  await fn();
}

async function main(): Promise<void> {
  // 1) 全 PLANNED → 全 MERGED
  await scenario("跳过/续跑：全部完成", async () => {
    const s = new MemoryStore();
    [rec("T1", [], TaskState.PLANNED), rec("T2", ["T1"], TaskState.PLANNED), rec("T3", ["T1"], TaskState.PLANNED), rec("T4", ["T2", "T3"], TaskState.PLANNED)].forEach((r) => s.save(r));
    const ctx: ExecCtx = { runner: fakeRunner(new Set()), provider: fakeProvider, git: fakeGit, store: s, autoApprove: true };
    const sum = await runPending(s, ctx);
    assert(sum.merged === 4 && sum.blocked === 0, "4 任务全部 MERGED");
  });

  // 2) T2 失败 → T2/T4 BLOCKED，T1/T3 MERGED
  await scenario("失败向下传导", async () => {
    const s = new MemoryStore();
    [rec("T1", [], TaskState.PLANNED), rec("T2", ["T1"], TaskState.PLANNED), rec("T3", ["T1"], TaskState.PLANNED), rec("T4", ["T2", "T3"], TaskState.PLANNED)].forEach((r) => s.save(r));
    const ctx: ExecCtx = { runner: fakeRunner(new Set(["T2"])), provider: fakeProvider, git: fakeGit, store: s, autoApprove: true };
    await runPending(s, ctx);
    assert(await stateOf(s, "T1") === TaskState.MERGED && await stateOf(s, "T3") === TaskState.MERGED, "T1/T3 MERGED");
    assert(await stateOf(s, "T2") === TaskState.BLOCKED, "T2 BLOCKED(自身失败)");
    assert(await stateOf(s, "T4") === TaskState.BLOCKED, "T4 BLOCKED(上游 T2 失败传导)");
  });

  // 3) 崩溃态混合 → 续跑全 MERGED，且已完成的 T1 不被重复推进
  await scenario("崩溃恢复：混合中间态", async () => {
    const s = new MemoryStore();
    s.save(rec("T1", [], TaskState.MERGED, 5)); // 已完成，历史 5
    s.save(rec("T2", ["T1"], TaskState.IN_PROGRESS, 3)); // 崩在干活中
    s.save(rec("T3", ["T1"], TaskState.REVIEW_PENDING, 4)); // 崩在待审
    s.save(rec("T4", ["T2", "T3"], TaskState.PLANNED, 2)); // 还没跑
    const ctx: ExecCtx = { runner: fakeRunner(new Set()), provider: fakeProvider, git: fakeGit, store: s, autoApprove: true };
    const sum = await runPending(s, ctx);
    assert(sum.wasPending === 3, "识别出 3 个未完成(T2/T3/T4)，T1 被跳过");
    assert(await histLen(s, "T1") === 5, "已完成的 T1 历史未被追加(幂等跳过)");
    assert(await stateOf(s, "T2") === TaskState.MERGED && await stateOf(s, "T3") === TaskState.MERGED && await stateOf(s, "T4") === TaskState.MERGED, "T2/T3/T4 全部续跑到 MERGED");
  });

  // 4) 幂等：再跑一次不产生新状态迁移
  await scenario("幂等：重复 resume 无副作用", async () => {
    const s = new MemoryStore();
    [rec("T1", [], TaskState.PLANNED), rec("T2", ["T1"], TaskState.PLANNED)].forEach((r) => s.save(r));
    const ctx: ExecCtx = { runner: fakeRunner(new Set()), provider: fakeProvider, git: fakeGit, store: s, autoApprove: true };
    await runPending(s, ctx);
    const h1 = await histLen(s, "T1") + await histLen(s, "T2");
    const sum2 = await runPending(s, ctx);
    const h2 = await histLen(s, "T1") + await histLen(s, "T2");
    assert(sum2.wasPending === 0, "第二次无待办");
    assert(h1 === h2, "第二次未追加任何历史(幂等)");
  });

  console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
