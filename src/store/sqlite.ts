/**
 * SQLite 持久化（node:sqlite，Node 24 内置，零第三方依赖）。
 * 表：tasks（任务+状态+PR+用量）、history（状态迁移审计）、runs（每次编排元信息）。
 * 真落盘、跨进程可查——用 store:inspect 在另一个进程读回即证。
 */
import * as fs from "fs";
import * as path from "path";
import { DatabaseSync } from "node:sqlite";
import { AgentResult, AcceptanceCriterion, Task, TaskRecord, TaskState } from "../types";
import { RunMeta, Store } from "./store";

export class SqliteStore implements Store {
  readonly driver = "sqlite";
  private db!: DatabaseSync;

  constructor(private file: string) {}

  init(): void {
    fs.mkdirSync(path.dirname(path.resolve(this.file)), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks(
        id TEXT PRIMARY KEY, title TEXT, detail TEXT, state TEXT,
        depends_on TEXT, scope TEXT, acceptance TEXT,
        pr_number INTEGER, branch TEXT, commit_sha TEXT,
        cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER, turns INTEGER,
        updated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS history(
        task_id TEXT, state TEXT, at TEXT, note TEXT
      );
      CREATE TABLE IF NOT EXISTS runs(
        id TEXT PRIMARY KEY, requirement TEXT, waves TEXT, total_cost_usd REAL, started_at TEXT
      );
    `);
    // 兼容旧库：补 run_id 列（已存在则忽略）
    try {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN run_id TEXT`);
    } catch {
      /* 列已存在 */
    }
    try {
      this.db.exec(`ALTER TABLE runs ADD COLUMN total_input_tokens INTEGER`);
    } catch {
      /* 列已存在 */
    }
    try {
      this.db.exec(`ALTER TABLE runs ADD COLUMN total_output_tokens INTEGER`);
    } catch {
      /* 列已存在 */
    }
  }

  save(r: TaskRecord): void {
    const t = r.task;
    this.db
      .prepare(
        `INSERT INTO tasks(id,title,detail,state,depends_on,scope,acceptance,pr_number,branch,commit_sha,cost_usd,input_tokens,output_tokens,turns,updated_at,run_id)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,detail=excluded.detail,state=excluded.state,
           depends_on=excluded.depends_on,scope=excluded.scope,acceptance=excluded.acceptance,
           pr_number=excluded.pr_number,branch=excluded.branch,commit_sha=excluded.commit_sha,
           cost_usd=excluded.cost_usd,input_tokens=excluded.input_tokens,output_tokens=excluded.output_tokens,
           turns=excluded.turns,updated_at=excluded.updated_at,run_id=excluded.run_id`
      )
      .run(
        t.id, t.title, t.detail, r.state,
        JSON.stringify(t.dependsOn), JSON.stringify(t.scope || []), JSON.stringify(t.acceptance),
        r.prNumber ?? null, r.result?.branch ?? null, r.result?.commitSha ?? null,
        r.result?.costUsd ?? null, r.result?.inputTokens ?? null, r.result?.outputTokens ?? null,
        r.result?.turns ?? null, new Date().toISOString(), r.runId ?? null
      );
    this.db.prepare(`DELETE FROM history WHERE task_id=?`).run(t.id);
    const ins = this.db.prepare(`INSERT INTO history(task_id,state,at,note) VALUES(?,?,?,?)`);
    for (const h of r.history) ins.run(t.id, h.state, h.at, h.note ?? null);
  }

  get(id: string): TaskRecord | undefined {
    return this.all().find((r) => r.task.id === id);
  }

  all(): TaskRecord[] {
    const rows = this.db.prepare(`SELECT * FROM tasks`).all() as any[];
    const hist = this.db.prepare(`SELECT * FROM history ORDER BY at`).all() as any[];
    return rows.map((row) => {
      const task: Task = {
        id: row.id,
        title: row.title,
        detail: row.detail,
        dependsOn: JSON.parse(row.depends_on || "[]"),
        scope: JSON.parse(row.scope || "[]"),
        acceptance: JSON.parse(row.acceptance || "[]") as AcceptanceCriterion[],
      };
      const result: AgentResult | undefined = row.branch
        ? {
            taskId: row.id,
            branch: row.branch,
            commitSha: row.commit_sha,
            patchSummary: "",
            selfTestPassed: true,
            filesChanged: [],
            costUsd: row.cost_usd,
            inputTokens: row.input_tokens,
            outputTokens: row.output_tokens,
            turns: row.turns,
          }
        : undefined;
      return {
        task,
        state: row.state as TaskState,
        prNumber: row.pr_number ?? undefined,
        runId: row.run_id ?? undefined,
        result,
        history: hist.filter((h) => h.task_id === row.id).map((h) => ({ state: h.state, at: h.at, note: h.note ?? undefined })),
      };
    });
  }

  listRuns(): RunMeta[] {
    const rows = this.db.prepare(`SELECT * FROM runs ORDER BY started_at DESC`).all() as any[];
    return rows.map((row) => ({
      id: row.id,
      requirement: row.requirement,
      waves: JSON.parse(row.waves),
      totalCostUsd: row.total_cost_usd,
      totalInputTokens: row.total_input_tokens ?? undefined,
      totalOutputTokens: row.total_output_tokens ?? undefined,
      startedAt: row.started_at,
    }));
  }

  saveRun(run: RunMeta): void {
    this.db
      .prepare(
        `INSERT INTO runs(id,requirement,waves,total_cost_usd,started_at,total_input_tokens,total_output_tokens) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET requirement=excluded.requirement,waves=excluded.waves,total_cost_usd=excluded.total_cost_usd,total_input_tokens=excluded.total_input_tokens,total_output_tokens=excluded.total_output_tokens`
      )
      .run(run.id, run.requirement, JSON.stringify(run.waves), run.totalCostUsd, run.startedAt, run.totalInputTokens ?? null, run.totalOutputTokens ?? null);
  }

  getRun(id: string): RunMeta | undefined {
    const row = this.db.prepare(`SELECT * FROM runs WHERE id=?`).get(id) as any;
    if (!row) return undefined;
    return { id: row.id, requirement: row.requirement, waves: JSON.parse(row.waves), totalCostUsd: row.total_cost_usd, totalInputTokens: row.total_input_tokens ?? undefined, totalOutputTokens: row.total_output_tokens ?? undefined, startedAt: row.started_at };
  }

  close(): void {
    this.db?.close();
  }
}
