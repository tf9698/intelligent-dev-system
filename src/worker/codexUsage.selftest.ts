/**
 * codex --json 用量解析自检（免费，用真实事件结构做 fixture）。
 * 跑法：npm run selftest:codex
 */
import { parseCodexUsage } from "./cliAgent";

// 取自本机 codex 会话日志的真实 token_usage_record 结构（input 17139 / output 52 / total 17191）
const realLine =
  '{"timestamp":"2026-12-07T07:28:57.214Z","ordinal":7,"type":"token_usage_record","payload":{"thread_id":"x","usage":{"input_tokens":17139,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":52,"reasoning_output_tokens":34,"total_tokens":17191},"turn_token_usage":{"input_tokens":17139,"output_tokens":52,"total_tokens":17191},"thread_token_usage":{"input_tokens":17139,"output_tokens":52,"total_tokens":17191}}}';
const noise = '{"type":"session_meta","payload":{"id":"x"}}\nnot-json-line\n{"type":"response_item","payload":{"type":"message","role":"user","content":[]}}';

let failed = 0;
function assert(cond: boolean, msg: string): void {
  console.log(`${cond ? "  ok  " : "  FAIL"} - ${msg}`);
  if (!cond) failed++;
}

const u = parseCodexUsage(noise + "\n" + realLine);
assert(u.inputTokens === 17139, `input_tokens=17139 (实际 ${u.inputTokens})`);
assert(u.outputTokens === 52, `output_tokens=52 (实际 ${u.outputTokens})`);
assert(u.totalTokens === 17191, `total_tokens=17191 (实际 ${u.totalTokens})`);

// 取累计最大者（多条 usage 时返回最终值）
const multi = parseCodexUsage(
  '{"payload":{"usage":{"input_tokens":100,"output_tokens":10,"total_tokens":110}}}\n' +
    '{"payload":{"usage":{"input_tokens":900,"output_tokens":80,"total_tokens":980}}}'
);
assert(multi.totalTokens === 980, `多条 usage 取最大 total=980 (实际 ${multi.totalTokens})`);

// 无 usage 时安全返回空
const none = parseCodexUsage('{"type":"session_meta"}\ngarbage');
assert(none.inputTokens === undefined && none.totalTokens === undefined, "无 usage 安全返回空");

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
