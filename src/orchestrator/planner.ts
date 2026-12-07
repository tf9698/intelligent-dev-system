/**
 * 需求分解器。把一句需求 → 多个有依赖关系的可执行任务 + 验收标准。
 * M0 内置 MockPlanner（离线可跑，给出典型分层依赖链演示分工）；
 * LLMPlanner 走 zhisuaninfo OpenAI 兼容代理，强制"三段式 + 结构化 JSON"。
 * 注意：LLMPlanner 会发**计费的 POST**，仅在 RUN_MODE=live 且配齐 key 时启用，绝不擅自触发。
 */
import { config, hasLLM } from "../config";
import { AcceptanceCriterion, Task } from "../types";

export interface Planner {
  decompose(requirement: string): Promise<Task[]>;
}

/** 离线 mock：拆成"接口→业务→(文档)→测试"的分层依赖链，演示分工与编排。 */
class MockPlanner implements Planner {
  async decompose(requirement: string): Promise<Task[]> {
    const topic = requirement.slice(0, 30) || "未命名需求";
    const mk = (
      id: string,
      title: string,
      dependsOn: string[],
      machineCheckableText: string,
      scope: string[]
    ): Task => ({
      id,
      title,
      detail: `[${topic}] ${title}`,
      dependsOn,
      scope,
      acceptance: [
        { id: `${id}-ac1`, text: machineCheckableText, machineCheckable: true },
        { id: `${id}-ac2`, text: "CI 通过", machineCheckable: true },
        { id: `${id}-ac3`, text: "人工 review 语义正确", machineCheckable: false },
      ],
    });
    return [
      mk("T1", "定义数据模型与接口契约", [], "接口与类型定义编译通过", ["src/report"]),
      mk("T2", "实现核心业务逻辑", ["T1"], "单元测试通过", ["src/report"]),
      mk("T3", "编写使用文档", ["T1"], "文档链接可达", ["docs"]), // 与 T2 并行(同依赖 T1)
      mk("T4", "补集成测试并合入主干", ["T2", "T3"], "集成测试全绿", ["src/report"]),
    ];
  }
}

function normalizeTask(raw: any): Task {
  const acceptance: AcceptanceCriterion[] = Array.isArray(raw?.acceptance)
    ? raw.acceptance.map((a: any, i: number) => ({
        id: String(a.id ?? `ac${i}`),
        text: String(a.text ?? ""),
        machineCheckable: a.machineCheckable === true,
      }))
    : [];
  // 三段式底线：至少一条可机器验证，否则拒绝该任务（垃圾进不出货）。
  if (!acceptance.some((a) => a.machineCheckable)) {
    throw new Error(
      `任务 ${raw?.id} 缺少可机器验证的验收标准（三段式不达标），拒绝编排。`
    );
  }
  return {
    id: String(raw?.id ?? ""),
    title: String(raw?.title ?? ""),
    detail: String(raw?.detail ?? ""),
    dependsOn: Array.isArray(raw?.dependsOn) ? raw.dependsOn.map(String) : [],
    scope: Array.isArray(raw?.scope) ? raw.scope.map(String) : [],
    acceptance,
  };
}

/** 真接模型的分解（计费 POST，仅 live 模式启用）。 */
class LLMPlanner implements Planner {
  async decompose(requirement: string): Promise<Task[]> {
    const { baseUrl, apiKey, model } = config.llm;
    const system =
      "你是研发任务编排器。把需求拆成可独立验证的子任务。" +
      '严格只输出 JSON: {"tasks":[{"id","title","detail","dependsOn":[],"scope":["src/..."],"acceptance":[{"id","text","machineCheckable":true|false}]}]}。' +
      "scope=该任务预计触碰的目录/文件(用于限定 worker 工作范围、控上下文)。" +
      "每个任务至少 1 条 machineCheckable=true 的验收标准；" +
      "所有任务必须是可由 coding agent 直接产出代码/测试/文档文件的可实现任务；" +
      "除非需求存在阻断性歧义，否则禁止产出纯'澄清/确认'类任务(那种没有可写代码，会卡住流水线)。" +
      "若需求总体清晰，直接拆成 实现/测试/集成 等可编码任务。";
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: requirement },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLMPlanner 调用失败: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as any;
    const content = data?.choices?.[0]?.message?.content ?? "";
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed?.tasks)) throw new Error("LLMPlanner 返回非预期结构(缺 tasks 数组)");
    return parsed.tasks.map(normalizeTask);
  }
}

export function createPlanner(): Planner {
  return hasLLM() ? new LLMPlanner() : new MockPlanner();
}
