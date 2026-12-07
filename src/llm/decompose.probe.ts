/**
 * LLMPlanner 验证：只测"真模型需求分解"这一步（1 次 chat/completions，计费），不触发 worker。
 * 跑法：RUN_MODE=live LLM_USE_CODEX_AUTH=true LLM_MODEL=gpt-6.2-sol npm run decompose:probe "需求"
 */
import { config } from "../config";
import { createPlanner } from "../orchestrator/planner";

async function main(): Promise<void> {
  if (!config.llm.configured) {
    console.log("LLM 未配置：需 RUN_MODE=live + LLM_USE_CODEX_AUTH=true + LLM_MODEL");
    process.exit(1);
  }
  const req = process.argv[2] || "给用户中心加一个导出用户列表为 CSV 的功能，含权限校验";
  console.log(`LLMPlanner 验证：model=${config.llm.model}（计费 1 次）`);
  console.log(`需求：${req}`);
  const t0 = Date.now();
  const tasks = await createPlanner().decompose(req);
  console.log(`\n用时 ${((Date.now() - t0) / 1000).toFixed(1)}s，分解出 ${tasks.length} 个任务：`);
  for (const t of tasks) {
    const mc = t.acceptance.filter((a) => a.machineCheckable).length;
    console.log(`  ${t.id} "${t.title}" deps[${t.dependsOn.join(",") || "-"}] scope[${(t.scope || []).join(",") || "-"}] 验收${t.acceptance.length}(机器${mc})`);
  }
}

main().catch((e) => {
  console.error(`失败：${String(e?.message || e).slice(0, 300)}`);
  process.exit(1);
});
