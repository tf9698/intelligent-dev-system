/**
 * 免费只读探测 zhisuaninfo：GET /v1/models 确认 key 可用 + 列出模型 id。不发消息、不计费。
 * 跑法：LLM_USE_CODEX_AUTH=true npm run probe:llm
 */
import { config } from "../config";

async function main(): Promise<void> {
  const key = config.llm.apiKey;
  if (!key) {
    console.log("未解析到 LLM key（设 LLM_USE_CODEX_AUTH=true 复用 codex auth.json，或在 .env 填 LLM_API_KEY）");
    process.exit(1);
  }
  const url = config.llm.baseUrl.replace(/\/$/, "") + "/models";
  console.log(`只读 GET ${url}（不发消息、不计费）`);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  console.log(`HTTP ${res.status}`);
  if (!res.ok) {
    console.log((await res.text()).slice(0, 200));
    process.exit(1);
  }
  const j = (await res.json()) as any;
  const ids: string[] = (j.data || []).map((m: any) => m.id);
  console.log(`模型数=${ids.length}`);
  console.log(ids.join("\n"));
}

main().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(1);
});
