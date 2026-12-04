/**
 * 需求分解器。把一句需求 → 可执行任务 + 验收标准。
 * M0 内置 MockPlanner（离线可跑）；LLMPlanner 留接口，M1 接 zhisuaninfo 代理。
 * 关键设计：强制"三段式"验收标准（输入/输出/可机器验证），垃圾进就拒绝。
 */
import { hasLLM } from "../config";
import { Task } from "../types";

export interface Planner {
  decompose(requirement: string): Promise<Task[]>;
}

/** 离线 mock：把需求当作单任务，给出可跑通闭环的最小结构。 */
class MockPlanner implements Planner {
  async decompose(requirement: string): Promise<Task[]> {
    return [
      {
        id: "T1",
        title: requirement.slice(0, 40) || "未命名任务",
        detail: `由需求自动生成的占位任务。\n原始需求：${requirement}`,
        acceptance: [
          { id: "ac1", text: "新增文件并实现需求描述的功能", machineCheckable: true },
          { id: "ac2", text: "自测脚本通过", machineCheckable: true },
          { id: "ac3", text: "人工 review 确认语义正确", machineCheckable: false },
        ],
        dependsOn: [],
      },
    ];
  }
}

/** M1 接真模型的入口（此处不真调，避免 M0 依赖网络）。 */
class LLMPlanner implements Planner {
  async decompose(_requirement: string): Promise<Task[]> {
    throw new Error(
      "LLMPlanner 尚未实现：M1 接 zhisuaninfo OpenAI 兼容代理，产出结构化任务 JSON。"
    );
  }
}

export function createPlanner(): Planner {
  return hasLLM() ? new LLMPlanner() : new MockPlanner();
}
