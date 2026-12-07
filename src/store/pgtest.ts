/** 连接测试：用 .env 的 PG_URL 连 PG，读版本+当前库。不回显密码。 */
import { config } from "../config";
import { Pool } from "pg";

async function main(): Promise<void> {
  if (!config.store.pgUrl) {
    console.log("❌ PG_URL 未配置");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: config.store.pgUrl });
  try {
    const r = await pool.query("select version() as v, current_database() as db, current_user as u");
    console.log(`✅ 连接成功 | db=${r.rows[0].db} user=${r.rows[0].u} | ${(r.rows[0].v as string).slice(0, 30)}`);
  } catch (e: any) {
    console.log(`❌ 连接失败: ${String(e.message).slice(0, 200)}`);
    process.exit(1);
  } finally {
    await pool.end();
  }
}
main();
