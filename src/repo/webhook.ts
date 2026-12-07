/**
 * GitHub webhook 接收端（事件驱动回流的接收侧）。
 * - 校验 X-Hub-Signature-256（HMAC-SHA256，timing-safe），防伪造。
 * - 把 pull_request 事件映射成状态推进：merged→MERGED，closed→BLOCKED。
 * 部署：把 POST /webhook 暴露到公网 HTTPS，在 GitHub 仓库 webhook 里填 URL + 同一 secret。
 * 本机可无公网先开发/自测；上线只差"挂到可达主机"。
 */
import { createHmac, timingSafeEqual } from "crypto";
import { advance } from "../orchestrator/stateMachine";
import { TaskState } from "../types";
import type { Store } from "../store";

export function verifySignature(rawBody: string, sigHeader: string | undefined, secret: string): boolean {
  if (!sigHeader || !secret) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(sigHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface PrEvent {
  prNumber: number;
  outcome: "merged" | "closed";
}

/** 从 webhook payload 解析 PR 事件；非关心的返回 null。 */
export function parsePrEvent(payload: any): PrEvent | null {
  const pr = payload?.pull_request;
  if (!pr || typeof pr.number !== "number") return null;
  const action = payload?.action;
  if (action === "closed") {
    return { prNumber: pr.number, outcome: pr.merged ? "merged" : "closed" };
  }
  return null;
}

export interface ApplyResult {
  matched: boolean;
  taskId?: string;
  state?: TaskState;
}

/** 把 PR 事件落到编排状态：找到对应 REVIEW_PENDING 任务并推进。 */
export async function applyPrEvent(store: Store, ev: PrEvent): Promise<ApplyResult> {
  const rec = (await store.all()).find((r) => r.prNumber === ev.prNumber && r.state === TaskState.REVIEW_PENDING);
  if (!rec) return { matched: false };
  if (ev.outcome === "merged") advance(rec, TaskState.MERGED, "webhook: PR 已合并");
  else advance(rec, TaskState.BLOCKED, "webhook: PR 被关闭");
  await store.save(rec);
  return { matched: true, taskId: rec.task.id, state: rec.state };
}
