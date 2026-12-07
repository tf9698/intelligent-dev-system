/** store 工厂（异步）。默认 sqlite；STORE=postgres 用 PG；memory 进程内。 */
import { config } from "../config";
import { MemoryStore } from "./memory";
import { SqliteStore } from "./sqlite";
import { PostgresStore } from "./postgres";
import { Store } from "./store";

export * from "./store";

export async function createStore(): Promise<Store> {
  let store: Store;
  if (config.store.driver === "memory") {
    store = new MemoryStore();
  } else if (config.store.driver === "postgres") {
    if (!config.store.pgUrl) throw new Error("STORE=postgres 但 PG_URL 未配置");
    store = new PostgresStore(config.store.pgUrl);
  } else {
    store = new SqliteStore(config.store.path);
  }
  await store.init();
  return store;
}
