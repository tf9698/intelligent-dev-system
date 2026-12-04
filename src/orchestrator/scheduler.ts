/**
 * 编排调度：把"分工"落到依赖图上。
 * - topoWaves：按 dependsOn 做拓扑分波。同一波内任务相互独立(可并行)，波间串行。
 * - 检测环 / 悬空依赖：无法满足的任务返回在 cyclic 中，由上层标记 BLOCKED。
 * 这是本工具区别于"单线程 coding agent"的核心：分工 + 按依赖编排。
 */
import { Task } from "../types";

export interface WavePlan {
  waves: Task[][];
  /** 因依赖成环或依赖了不存在的任务而永远无法就绪的任务 id。 */
  cyclic: string[];
}

export function topoWaves(tasks: Task[]): WavePlan {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const placed = new Set<string>();
  const remaining = new Set(tasks.map((t) => t.id));
  const waves: Task[][] = [];

  while (remaining.size > 0) {
    const wave: Task[] = [];
    for (const id of remaining) {
      const t = byId.get(id)!;
      // 仅当所有依赖都已就绪(已入过波)才算 ready。悬空/成环依赖永远进不了任何波。
      const ready = t.dependsOn.every((d) => placed.has(d));
      if (ready) wave.push(t);
    }
    if (wave.length === 0) break; // 没有任何任务能就绪 -> 剩下的都是环/悬空
    for (const t of wave) {
      placed.add(t.id);
      remaining.delete(t.id);
    }
    waves.push(wave);
  }

  return { waves, cyclic: [...remaining] };
}

/** 给定一组被阻塞/失败的任务，返回所有受牵连的下游任务 id（传递闭包）。 */
export function downstreamOf(tasks: Task[], failedIds: Set<string>): Set<string> {
  const affected = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of tasks) {
      if (affected.has(t.id)) continue;
      if (t.dependsOn.some((d) => failedIds.has(d) || affected.has(d))) {
        affected.add(t.id);
        changed = true;
      }
    }
  }
  return affected;
}
