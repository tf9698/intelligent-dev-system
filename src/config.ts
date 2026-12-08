/** 读环境配置。无 dotenv 依赖，手动解析 .env 以免 M0 引入额外包。 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// 运行时从 codex 的 auth.json 取 zhisuaninfo key（仅当显式开启，且绝不打印值）。
function readCodexAuthKey(): string {
  try {
    const p = path.join(os.homedir(), ".codex", "auth.json");
    if (fs.existsSync(p)) return (JSON.parse(fs.readFileSync(p, "utf8")).OPENAI_API_KEY || "").trim();
  } catch {
    /* 读不到就算了 */
  }
  return "";
}

function loadDotEnv(): void {
  const p = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(p)) return;
  for (const raw of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadDotEnv();

export const config = {
  runMode: (process.env.RUN_MODE || "mock") as "mock" | "live",
  provider: (process.env.REPO_PROVIDER || "github") as "github" | "gitee",

  github: {
    token: process.env.GITHUB_TOKEN || "",
    owner: process.env.GITHUB_OWNER || "",
    repo: process.env.GITHUB_REPO || "intelligent-dev-system",
    get configured(): boolean {
      return !!(this.token && this.owner && this.repo);
    },
  },
  gitee: {
    token: process.env.GITEE_TOKEN || "",
    owner: process.env.GITEE_OWNER || "",
    repo: process.env.GITEE_REPO || "intelligent-dev-system",
    // 推送 HTTPS 用的账号名（Gitee 用 私人令牌当密码时通常填你的登录名）；留空回退 x-access-token。
    user: process.env.GITEE_USER || "",
    get configured(): boolean {
      return !!(this.token && this.owner && this.repo);
    },
  },

  llm: {
    baseUrl: process.env.LLM_BASE_URL || "https://token.zhisuaninfo.com/v1",
    // 优先 .env 的 LLM_API_KEY；否则仅当 LLM_USE_CODEX_AUTH=true 时复用 codex auth.json 的 key。
    get apiKey(): string {
      return process.env.LLM_API_KEY || (process.env.LLM_USE_CODEX_AUTH === "true" ? readCodexAuthKey() : "");
    },
    model: process.env.LLM_MODEL || "",
    get configured(): boolean {
      return !!(this.baseUrl && this.apiKey && this.model);
    },
  },

  git: {
    // 工具驱动的目标仓库本地路径。默认指向自身（吃自己的狗粮）。
    targetPath: process.env.TARGET_REPO_PATH || process.cwd(),
    remoteName: process.env.GIT_REMOTE || "origin",
  },

  store: {
    // 持久化驱动：sqlite（默认，零依赖真持久化）| memory（进程内，重启即失）| postgres（需服务）
    driver: (process.env.STORE || "sqlite") as "sqlite" | "memory" | "postgres",
    path: process.env.STORE_PATH || "state/dev.db",
    // postgres 连接串（driver=postgres 时用；本机当前无 PG 服务，留作未来）
    pgUrl: process.env.PG_URL || "",
  },

  // mock 审核闸门：true=自动把 REVIEW_PENDING 推进到 MERGED（演示用）；
  // false=停在 REVIEW_PENDING，留给 `resume` 或人工合入。
  autoApprove: (process.env.AUTO_APPROVE || "true") !== "false",

  // 契约冲突检测：auto（按文件语言感知，默认）| on | off（非 TS/Java 或想关掉时）。
  contractCheck: (process.env.CONTRACT_CHECK || "auto") as "auto" | "on" | "off",

  worker: {
    // headless coding agent：codex（默认，大陆可用）| claude（大陆可能不可用）。
    kind: (process.env.AGENT_WORKER || "codex") as "claude" | "codex",
    // 可选：指定更便宜/更快的模型以降成本（留空=用 CLI 默认）。
    model: process.env.WORKER_MODEL || "",
    // 预取上下文包字符预算（控 token 的硬闸）。默认 12k 字符 ≈ ~3k tokens。
    contextBudget: parseInt(process.env.WORKER_CONTEXT_BUDGET || "12000", 10),
    // 真 worker 默认关闭——只有 live + 显式计费开关同时满足才发模型请求。
    get real(): boolean {
      return (
        config.runMode === "live" && process.env.ALLOW_BILLED_AGENT_RUNS === "true"
      );
    },
  },
};

/** 当前选定 provider 在 live 模式下是否已配置凭据。 */
export function providerConfigured(): boolean {
  if (config.runMode !== "live") return false;
  return config.provider === "gitee" ? config.gitee.configured : config.github.configured;
}

export function hasLLM(): boolean {
  return config.runMode === "live" && config.llm.configured;
}
