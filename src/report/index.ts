/**
 * 导出 CSV 报告功能的领域模型与接口契约。
 * 本模块定义数据模型、导出器契约及 CSV 编码实现。
 * 实现类只需满足 {@link CsvWriter} 接口，即可被上层调用方替换/测试。
 */

import type { TaskRecord, TaskState } from "../types";

/** 导出目标（现已 CSV，字段收在命名空间里便于将来扩展其它格式）。 */
export type ReportFormat = "csv";

/** 一条落进报表行的任务记录（从 {@link TaskRecord} 里挑出的稳定公开字段）。 */
export interface ReportRow {
  taskId: string;
  title: string;
  /** 状态转成人类可读的字符串（含未知状态的兜底）。 */
  state: string;
  /** 依赖的任务 id 列表，逗号拼接（空则留空）。 */
  dependsOn: string;
  branch: string;
  commitSha: string;
  prNumber: string;
  prUrl: string;
  /** 是否有产品（result 是否已产出）。 */
  hasResult: string;
  selfTestPassed: string;
  filesChanged: string;
}

/** 一次导出输入：从编排引擎/存储层收集到的完整任务快照。 */
export interface ReportInput {
  /** 报告生成的时刻，ISO 8601 字符串。 */
  generatedAt: string;
  tasks: TaskRecord[];
}

/** 单个导出列的元数据，供写表头与定位字段用。 */
export interface ReportColumn {
  key: keyof ReportRow;
  header: string;
}

/** CSV 导出的列契约：顺序即 CSV 列顺序。 */
export const REPORT_COLUMNS: ReportColumn[] = [
  { key: "taskId", header: "Task ID" },
  { key: "title", header: "Title" },
  { key: "state", header: "State" },
  { key: "dependsOn", header: "Depends On" },
  { key: "branch", header: "Branch" },
  { key: "commitSha", header: "Commit SHA" },
  { key: "prNumber", header: "PR Number" },
  { key: "prUrl", header: "PR URL" },
  { key: "hasResult", header: "Has Result" },
  { key: "selfTestPassed", header: "Self-Test Passed" },
  { key: "filesChanged", header: "Files Changed" },
];

/** CSV 导出器的对外契约。实现需保证顺序稳定、字段正确转义。 */
export interface CsvWriter {
  /** 入参 → CSV 文本（含表头）。空任务集时仍须输出表头。 */
  write(input: ReportInput): string;
}

/** 未知/新增状态的兜底展示，避免导出器在枚举扩展后崩溃或漏显。 */
export function stateLabel(state: TaskState): string {
  return state;
}

function escapeCsvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** 按固定列契约导出任务快照，使用 CRLF 分隔记录，不添加 BOM。 */
export function exportTasksToCsv(rows: readonly TaskRecord[]): string {
  const records = [
    REPORT_COLUMNS.map((column) => escapeCsvField(column.header)).join(","),
  ];

  for (const record of rows) {
    const row: ReportRow = {
      taskId: record.task.id,
      title: record.task.title,
      state: stateLabel(record.state),
      dependsOn: record.task.dependsOn.join(","),
      branch: record.result?.branch ?? "",
      commitSha: record.result?.commitSha ?? "",
      prNumber: record.prNumber?.toString() ?? "",
      prUrl: record.prUrl ?? "",
      hasResult: String(record.result !== undefined),
      selfTestPassed: record.result ? String(record.result.selfTestPassed) : "",
      filesChanged: record.result?.filesChanged.join(",") ?? "",
    };
    records.push(
      REPORT_COLUMNS.map((column) => escapeCsvField(row[column.key])).join(","),
    );
  }

  return records.join("\r\n");
}
