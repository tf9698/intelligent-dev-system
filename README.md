# 智能开发系统 (intelligent-dev-system)

一个 **AI 写代码、人审核合入** 的开发编排工具。自用 / 小团队内部使用。

从「确定分工」到「功能实现」把能自动化的自动化，人在关键闸门处把关。

> 装/配/命令/大陆网络/计费开关/故障排查 → 见 **[RUNBOOK.md](RUNBOOK.md)**。

## 现在能跑什么

一个可运行的**编排引擎**，端到端跑通**多任务闭环**：

```
需求 → 分工(多任务+依赖) → 拓扑分波 → 逐波[真实 git 分支 + agent 写码 + commit + push + 开 PR] → 人审核合入
```

`mock` 模式**零凭据、零网络即可跑**（`npm run dev`）。git 分支/commit 是真的，PR/推送/真模型/真 worker 因无凭据或未授权计费而走 DRY-RUN。真实调用都留好了接口。

## 快速开始

```bash
npm install
npm run dev "给系统加一个导出 CSV 报告的功能"   # 跑通多任务分工→编排→分支→PR→合入
npm run selftest                                # 调度器逻辑自检(分波/成环/失败传导)
```

崩溃/续跑演示（持久化真用起来）：
```bash
AUTO_APPROVE=false npm run dev "某需求"   # 任务停在 REVIEW_PENDING 并落库
npm run store:inspect                     # 另一进程读回，确认已落盘
npm run resume                            # 从库里续跑未完成 → MERGED
npm run sync:prs                          # 轮询 PR 状态回流(merged→MERGED/closed→BLOCKED)；无 PAT 走 DRY-RUN
npm run ui                                # 本地看板 http://localhost:5178（读库画依赖图/状态/成本）
```

会打印每一步和状态机迁移：`INTAKE -> PLANNED -> IN_PROGRESS -> REVIEW_PENDING -> MERGED`。

## 目录结构

```
src/
  types.ts              核心领域类型 + 任务状态枚举
  config.ts             .env 读取；mock/live 判定
  orchestrator/
    stateMachine.ts     任务状态机（允许迁移 + 留痕）——系统脊柱
    scheduler.ts        依赖拓扑分波 + 成环/悬空检测 + 失败向下传导（分工编排核心）
    engine.ts           共享执行引擎（单任务 PLANNED→合入 + runPending 续跑；dev/resume 复用，每步落库）
    resume.ts           从持久化库续跑未完成的任务（崩溃恢复）
    resume.selftest.ts  崩溃恢复回归自检（全 mock：跳过/续跑/失败传导/幂等）
    planner.ts          需求分解（MockPlanner 分层链 + LLMPlanner 真模型，强制三段式）
  worker/
    agentRunner.ts      coding agent 抽象（MockAgentRunner；按门控切真 worker）
    cliAgent.ts         真实 headless worker：claude / codex 适配器（含命令构造 + 探活）
    dryrun.ts           免费 dry：打印将执行命令 + `--version` 探活，不调模型
  repo/
    provider.ts         RepoProvider 接口（平台抽象）+ PR 文案构造
    github.ts           GitHub 适配（fine-grained PAT，默认主战场）
    gitee.ts            Gitee 适配（第二适配，PR 状态靠轮询）
    git.ts              本地 git 集成：worktree 建分支 / commit / push（无远端 DRY-RUN）
    index.ts            provider 工厂（按 REPO_PROVIDER 选）
  store/
    store.ts            Store 接口（任务/历史/编排元信息持久化抽象）
    sqlite.ts           SQLite 实现（node:sqlite，零依赖真落盘，默认）
    memory.ts           进程内实现（重启即失，可切换）
    inspect.ts          跨进程读回持久化状态（验证落盘）
  live.ts               接 GitHub 真仓：只读连通校验 + 推送 agent 分支 + 开真 PR（不回显 token）
  ui/
    server.ts           M2 本地看板：node:http+node:sqlite，渲染任务依赖图/状态/分支/PR/成本
  index.ts              闭环入口
```

## 三条铁律（设计约束）

1. **绝不 auto-merge**：AI 产出永远落到 PR，人审核是最后防线。
2. **worker 只写独立分支/worktree**：并发改代码互不踩踏，主干干净。
3. **需求三段式验收**：planner 强制"输入/输出/可机器验证"，垃圾需求直接拒绝，不硬编。

## 路线图

- **M0（本骨架）**：状态机 + RepoProvider 抽象（GitHub 主/Gitee 备）+ 闭环跑通（mock）。
- **M1（进行中）**：✅ **git 集成已完成**——真实 worktree 建 `agent/*` 分支 + commit（无远端时 push DRY-RUN，隔离铁律已实测）。✅ **多任务分工 + 依赖编排已完成**——需求拆成带依赖的子任务、拓扑分波、逐波执行、失败向下传导 BLOCKED（调度器 selftest 全过）。✅ **真 worker 适配器已接**——claude/codex headless，含命令构造 + 免费探活（`npm run worker:dry`），但被 `ALLOW_BILLED_AGENT_RUNS` 硬闸挡住，未授权不触发计费。待办：授权后跑首个真 agent、PR 状态轮询回流、store→Postgres、配远端后开真 PR。✅ **持久化已完成**：`Store` 抽象（异步）+ SQLite（`node:sqlite`）+ **Postgres（PG18，自动迁移，真验证跨进程读回）**；memory 可切换。✅ **真 worker 已实跑**（claude 降本 6.2x / codex 大陆路线，tsc 通过）。✅ **接 GitHub 真 PR + CI + 人合入 + 轮询回流端到端跑通**（PR#1/#2 真合入、sync 自动翻 MERGED/BLOCKED）。✅ **LLMPlanner 真分解验证通过**。待办（M3）：webhook 事件驱动、多人权限分工到人。✅ **联调契约冲突检测已完成**：删掉仍被引用的导出 → 该任务标 BLOCKED 交人工（纯新增不触发；含 git 集成自检）。✅ **Phase 2 语言感知**：契约检测现按文件扩展名分派——`.ts/.tsx` 用 TS 分析器、`.java` 用 Java 分析器（public 类/接口/方法 的删除→breaking、签名变更且被引用→notable PR 提醒），未知语言跳过不臆断；可用 `CONTRACT_CHECK=off` 整体关闭。PR base 不再硬编码 `main`，改用目标仓默认分支（Gitee 常为 `master`）。契约自检 22 项全过（含 Java 真 git 集成）。

## 成本控制（已接线）

worker 真调模型按 token 计费，首次实测：**单任务 claude ≈ $2.17 / 37万 input tokens**（大头是满仓探索）。已加三道闸：

1. **scoped 上下文包**（`worker/contextPack.ts`）：编排引擎预取仓库浅层 outline + `scope` 内已有文件直接喂入，prompt 明确"禁止扫描全仓/读 node_modules"。实测把喂入上下文压到 **≈473 tokens**（vs 让 agent 自己满仓读）。
2. **per-task `scope`**：planner 产出每个任务的触碰范围，同时用于限域与预取。
3. **`WORKER_MODEL` 覆盖**：可切更便宜的模型；`WORKER_CONTEXT_BUDGET` 控上下文预算。

> 注：API input tokens 仍随 agent 多轮历史累加，最终成本以真跑实测为准（需逐项授权计费）。
>
> **成本可观测**：claude 解析 `--output-format json` 的 `total_cost_usd/usage`；codex（大陆默认 worker）解析 `--json` 的 `token_usage_record`（input/output/total tokens，经 `selftest:codex` 用真实事件结构验证）。codex 走词元，stdout 无 USD，故成本列对 codex 显示 token 数。
- **M2**：多任务依赖排序、CI 闸门、联调/契约冲突检测、最简 Web UI。

## 模型接入（大陆路线）

- **worker**：codex（默认）→ 经 `~/.codex/config.toml` 的 custom provider 打到 `token.zhisuaninfo.com/v1`（gpt-6.1-sol），大陆可达、吃词元。
- **需求分解 LLMPlanner**：复用同一 zhisuaninfo 凭据（`~/.codex/auth.json` 的 `OPENAI_API_KEY`，**opt-in**：仅当 `LLM_USE_CODEX_AUTH=true` 才读，绝不打印 key）。`probe:llm` 免费只读列模型；`decompose:probe` 真分解验证通过（gpt-6.2-sol，产出带依赖 DAG + scope + 机器可验证验收标准的任务）。
- claude 在大陆不可直连，故不作默认。

## 关键现实约束（诚实标注）

- Gitee 的 webhook 面比 GitHub 薄，事件驱动不稳时**用轮询 PR 状态兜底**（见 `gitee.ts` 的 `getPullRequest`）。GitHub 为默认主战场，Gitee 作第二适配。
- **CI 闸门随平台不同**：GitHub 走 `.github/workflows/ci.yml`（Actions，跑本仓 typecheck+selftest+e2e）；**Gitee 没有 Actions**，agent-cg 这类仓的合入闸门是**分支保护（审查+测试两道）**——AI 开的 PR 同样被拦、必经人工点通过，天然符合"绝不 auto-merge"。工具不在本地替你跑 Java/Jenkins 构建，那是目标仓 CI 的职责。
- **大陆网络实测**：`api.github.com` 可达，但 `github.com:443` 的 git-over-HTTPS 常被 reset。可靠通道 = **SSH over 443**：`git remote add origin ssh://git@ssh.github.com:443/<owner>/<repo>.git`（账号里需有 SSH key）。引擎 `git.push` 与 `live:pr` 已优先走 `origin`；PR 创建/轮询走 `api.github.com`（可达）。
- "不挂现有项目、独立自建"→ 工具第一个试点对象是**它自身**（吃自己的狗粮），目标仓库通过 `GITHUB_REPO` 配置。
- 本机算力（RTX 3050Ti/2GB）**不承担模型推理**，推理走 `LLM_BASE_URL` 代理；本地只跑编排 + worker 容器。

## 接 GitHub 真 PR（凭据你本人管，工具不回显 token）

1. **建 PAT**：GitHub → Settings → Developer settings → **Fine-grained personal access token**
   - Repository access：只选下面这一个仓库
   - 权限：`Contents: Read and write`、`Pull requests: Read and write`（`Issues` 可选）
   - **不要**用账号密码；token 过期设短一点
2. **建空仓库**（不要勾选自动生成 README/.gitignore，保持真空，便于首次 push main）：仓库名 `intelligent-dev-system`，显示名可写「智能开发系统」。
3. **自己填 `.env`**（助手不会读它）：

```bash
cp .env.example .env
# 在 .env 里填： GITHUB_TOKEN=<你的PAT>  GITHUB_OWNER=<你的用户名>  RUN_MODE=live
```

4. **免费连通校验**（只读 GET，不写入不计费）：

```bash
npm run verify:github
```

5. **推 agent 分支并开真 PR**（写你的账号，PR 需你人工审核合入，不 auto-merge）：

```bash
npm run live:pr              # 推最新 agent/* 分支；空仓会自动先 push main
npm run live:pr agent/T1-xxx # 指定分支
```
