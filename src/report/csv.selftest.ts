import { strictEqual } from "node:assert";
import { TaskState } from "../types";
import type { TaskRecord } from "../types";
import { exportTasksToCsv } from "./index";

const record: TaskRecord = {
  task: {
    id: "T1",
    title: 'Export CSV, "quoted"\nsecond line',
    detail: "",
    acceptance: [],
    dependsOn: ["T0", "T2"],
  },
  state: TaskState.REVIEW_PENDING,
  result: {
    taskId: "T1",
    patchSummary: "",
    branch: 'feature/"csv"',
    commitSha: "abc123",
    selfTestPassed: true,
    filesChanged: ["src/report/line\nbreak.ts"],
  },
  prNumber: 42,
  prUrl: "https://example.com/pulls/42",
  history: [],
};

const expected =
  "Task ID,Title,State,Depends On,Branch,Commit SHA,PR Number,PR URL,Has Result,Self-Test Passed,Files Changed\r\n" +
  'T1,"Export CSV, ""quoted""\nsecond line",REVIEW_PENDING,"T0,T2","feature/""csv""",abc123,42,https://example.com/pulls/42,true,true,"src/report/line\nbreak.ts"';

strictEqual(
  exportTasksToCsv([record]),
  expected,
  "CSV preserves header order, CRLF record separators, and escaped fields"
);

console.log("  ok - CSV header and field escaping");
