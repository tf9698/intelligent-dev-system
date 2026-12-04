/**
 * 调度器自检（纯逻辑，不碰 git/网络）。验证：拓扑分波、成环/悬空检测、失败向下游传导。
 * 跑法：npx tsx src/orchestrator/scheduler.selftest.ts
 */
import { downstreamOf, topoWaves } from "./scheduler";
import { Task } from "../types";

function mk(id: string, dependsOn: string[] = []): Task {
  return { id, title: id, detail: "", acceptance: [], dependsOn };
}

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}

// 1) 正常 DAG 分波
const dag = [mk("T1"), mk("T2", ["T1"]), mk("T3", ["T1"]), mk("T4", ["T2", "T3"])];
const w1 = topoWaves(dag);
assert(
  JSON.stringify(w1.waves.map((x) => x.map((t) => t.id))) ===
    JSON.stringify([["T1"], ["T2", "T3"], ["T4"]]),
  "DAG 分成 3 波 [T1]->[T2,T3]->[T4]"
);
assert(w1.cyclic.length === 0, "无环");

// 2) 成环
const cyc = [mk("A", ["C"]), mk("B", ["A"]), mk("C", ["B"])];
const w2 = topoWaves(cyc);
assert(w2.waves.length === 0 && w2.cyclic.length === 3, "成环 -> 0 波、3 任务不可满足");

// 3) 悬空依赖(依赖不存在的任务)
const dang = [mk("X"), mk("Y", ["NOT_EXIST"])];
const w3 = topoWaves(dang);
assert(w3.cyclic.includes("Y") && !w3.cyclic.includes("X"), "悬空依赖任务被标记，正常任务不受影响");

// 4) 失败向下游传导
const chain = [mk("T1"), mk("T2", ["T1"]), mk("T3", ["T1"]), mk("T4", ["T2", "T3"])];
const down = downstreamOf(chain, new Set(["T2"]));
assert(down.has("T4") && !down.has("T1") && !down.has("T3"), "T2 失败 -> 下游 T4 受牵连，T1/T3 不受影响");

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
