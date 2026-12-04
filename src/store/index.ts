/** store 工厂。默认 sqlite（零依赖真持久化，本机已验证可用）。 */
import { config } from "../config";
import { MemoryStore } from "./memory";
import { SqliteStore } from "./sqlite";
import { Store } from "./store";

export * from "./store";

export function createStore(): Store {
  if (config.store.driver === "memory") return new MemoryStore();
  if (config.store.driver === "postgres") {
    // 诚实标注：PG 是异步驱动，与当前同步 Store 接口不兼容，且本机无 PG 服务。
    // 属后续工作（需把 Store 接口改 async 或接同步网关）。这里不假装能用。
    throw new Error("postgres driver 尚未实现：需异步 Store 接口 + 运行中的 PG 服务（本机当前没有）。先用 sqlite。");
  }
  const s = new SqliteStore(config.store.path);
  s.init();
  return s;
}
