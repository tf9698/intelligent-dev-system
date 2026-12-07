/**
 * Postgres 持久化（pg）。异步接口，与 SqliteStore 同 schema 语义。
 * init() 自动跑幂等迁移（CREATE TABLE IF NOT EXISTS）。
 * JSON 字段(deps/scope/acceptance/waves)以 TEXT 存，跨后端一致。
 */
import { Pool } from "pg";
import { AgentResult, AcceptanceCriterion, Task, TaskRecord, TaskState } from "../types";
import { RunMeta, Store } from "./store";

const MIGRATION = `
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, title TEXT, detail TEXT, state TEXT,
  depends_on TEXT, scope TEXT, acceptance TEXT,
  pr_number INTEGER, branch TEXT, commit_sha TEXT,
  cost_usd DOUBLE PRECISION, input_tokens INTEGER, output_tokens INTEGER, turns INTEGER,
  updated_at TEXT, run_id TEXT
);
CREATE TABLE IF NOT EXISTS history(task_id TEXT, state TEXT, at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS runs(
  id TEXT PRIMARY KEY, requirement TEXT, waves TEXT, total_cost_usd DOUBLE PRECISION,
  started_at TEXT, total_input_tokens INTEGER, total_output_tokens INTEGER
);
`;

export class PostgresStore implements Store {
  readonly driver = "postgres";
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async init(): Promise<void> {
    await this.pool.query(MIGRATION);
  }

  async save(r: TaskRecord): Promise<void> {
    const t = r.task;
    await this.pool.query(
      `INSERT INTO tasks(id,title,detail,state,depends_on,scope,acceptance,pr_number,branch,commit_sha,cost_usd,input_tokens,output_tokens,turns,updated_at,run_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,detail=EXCLUDED.detail,state=EXCLUDED.state,
         depends_on=EXCLUDED.depends_on,scope=EXCLUDED.scope,acceptance=EXCLUDED.acceptance,
         pr_number=EXCLUDED.pr_number,branch=EXCLUDED.branch,commit_sha=EXCLUDED.commit_sha,
         cost_usd=EXCLUDED.cost_usd,input_tokens=EXCLUDED.input_tokens,output_tokens=EXCLUDED.output_tokens,
         turns=EXCLUDED.turns,updated_at=EXCLUDED.updated_at,run_id=EXCLUDED.run_id`,
      [
        t.id, t.title, t.detail, r.state,
        JSON.stringify(t.dependsOn), JSON.stringify(t.scope || []), JSON.stringify(t.acceptance),
        r.prNumber ?? null, r.result?.branch ?? null, r.result?.commitSha ?? null,
        r.result?.costUsd ?? null, r.result?.inputTokens ?? null, r.result?.outputTokens ?? null,
        r.result?.turns ?? null, new Date().toISOString(), r.runId ?? null,
      ]
    );
    await this.pool.query(`DELETE FROM history WHERE task_id=$1`, [t.id]);
    for (const h of r.history) {
      await this.pool.query(`INSERT INTO history(task_id,state,at,note) VALUES($1,$2,$3,$4)`, [t.id, h.state, h.at, h.note ?? null]);
    }
  }

  async get(id: string): Promise<TaskRecord | undefined> {
    return (await this.all()).find((r) => r.task.id === id);
  }

  async all(): Promise<TaskRecord[]> {
    const tasks = (await this.pool.query(`SELECT * FROM tasks`)).rows;
    const hist = (await this.pool.query(`SELECT * FROM history ORDER BY at`)).rows;
    return tasks.map((row: any) => {
      const task: Task = {
        id: row.id, title: row.title, detail: row.detail,
        dependsOn: JSON.parse(row.depends_on || "[]"),
        scope: JSON.parse(row.scope || "[]"),
        acceptance: JSON.parse(row.acceptance || "[]") as AcceptanceCriterion[],
      };
      const result: AgentResult | undefined = row.branch
        ? { taskId: row.id, branch: row.branch, commitSha: row.commit_sha, patchSummary: "", selfTestPassed: true, filesChanged: [], costUsd: row.cost_usd ?? undefined, inputTokens: row.input_tokens ?? undefined, outputTokens: row.output_tokens ?? undefined, turns: row.turns ?? undefined }
        : undefined;
      return {
        task, state: row.state as TaskState, prNumber: row.pr_number ?? undefined, runId: row.run_id ?? undefined, result,
        history: hist.filter((h: any) => h.task_id === row.id).map((h: any) => ({ state: h.state, at: h.at, note: h.note ?? undefined })),
      };
    });
  }

  async saveRun(run: RunMeta): Promise<void> {
    await this.pool.query(
      `INSERT INTO runs(id,requirement,waves,total_cost_usd,started_at,total_input_tokens,total_output_tokens) VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT(id) DO UPDATE SET requirement=EXCLUDED.requirement,waves=EXCLUDED.waves,total_cost_usd=EXCLUDED.total_cost_usd,total_input_tokens=EXCLUDED.total_input_tokens,total_output_tokens=EXCLUDED.total_output_tokens`,
      [run.id, run.requirement, JSON.stringify(run.waves), run.totalCostUsd, run.startedAt, run.totalInputTokens ?? null, run.totalOutputTokens ?? null]
    );
  }

  async getRun(id: string): Promise<RunMeta | undefined> {
    const r = (await this.pool.query(`SELECT * FROM runs WHERE id=$1`, [id])).rows[0];
    if (!r) return undefined;
    return { id: r.id, requirement: r.requirement, waves: JSON.parse(r.waves), totalCostUsd: r.total_cost_usd, totalInputTokens: r.total_input_tokens ?? undefined, totalOutputTokens: r.total_output_tokens ?? undefined, startedAt: r.started_at };
  }

  async listRuns(): Promise<RunMeta[]> {
    const rows = (await this.pool.query(`SELECT * FROM runs ORDER BY started_at DESC`)).rows;
    return rows.map((r: any) => ({ id: r.id, requirement: r.requirement, waves: JSON.parse(r.waves), totalCostUsd: r.total_cost_usd, totalInputTokens: r.total_input_tokens ?? undefined, totalOutputTokens: r.total_output_tokens ?? undefined, startedAt: r.started_at }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
