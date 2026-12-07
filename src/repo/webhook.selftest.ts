/**
 * webhook 接收端自检（免费、本地、无网络）。
 * 跑法：npm run selftest:webhook
 */
import { createHmac } from "crypto";
import { verifySignature, parsePrEvent, applyPrEvent } from "./webhook";
import { MemoryStore } from "../store/memory";
import { TaskRecord, TaskState } from "../types";

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok  " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}

// 1) 签名校验
const secret = "test-secret";
const raw = JSON.stringify({ action: "closed", pull_request: { number: 5, merged: true } });
const good = "sha256=" + createHmac("sha256", secret).update(raw, "utf8").digest("hex");
assert(verifySignature(raw, good, secret), "正确签名通过");
assert(!verifySignature(raw + "x", good, secret), "篡改 body 被拒");
assert(!verifySignature(raw, "sha256=deadbeef", secret), "错误签名被拒");
assert(!verifySignature(raw, undefined, secret), "缺签名被拒");

// 2) 事件解析
assert(JSON.stringify(parsePrEvent(JSON.parse(raw))) === JSON.stringify({ prNumber: 5, outcome: "merged" }), "merged 事件解析");
assert(parsePrEvent({ action: "opened", pull_request: { number: 1 } }) === null, "非 closed 事件忽略");
assert(parsePrEvent(JSON.parse(JSON.stringify({ action: "closed", pull_request: { number: 6, merged: false } })))?.outcome === "closed", "未合并关闭→closed");

// 3) 状态推进
async function main(): Promise<void> {
  const store = new MemoryStore();
  const rec: TaskRecord = { task: { id: "rX/T1", title: "t", detail: "", dependsOn: [], acceptance: [] }, state: TaskState.REVIEW_PENDING, prNumber: 5, history: [{ state: TaskState.REVIEW_PENDING, at: "t" }] };
  await store.save(rec);
  const r1 = await applyPrEvent(store, { prNumber: 5, outcome: "merged" });
  assert(r1.matched && r1.state === TaskState.MERGED, "PR#5 merged → 任务 MERGED");
  const rec2: TaskRecord = { task: { id: "rX/T2", title: "t2", detail: "", dependsOn: [], acceptance: [] }, state: TaskState.REVIEW_PENDING, prNumber: 7, history: [{ state: TaskState.REVIEW_PENDING, at: "t" }] };
  await store.save(rec2);
  const r2 = await applyPrEvent(store, { prNumber: 7, outcome: "closed" });
  assert(r2.matched && r2.state === TaskState.BLOCKED, "PR#7 closed → 任务 BLOCKED");
  assert((await applyPrEvent(store, { prNumber: 999, outcome: "merged" })).matched === false, "无匹配 PR → 不动");

  console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
}
main();
