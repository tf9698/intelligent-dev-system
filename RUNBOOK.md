# 运行手册（RUNBOOK）

面向：自己 / 小团队内部使用「智能开发系统」。覆盖安装、配置、命令、大陆网络注意、计费开关、完整闭环操作、故障排查。

---

## 0. 前置依赖（本机已具备）
| 依赖 | 用途 | 校验 |
|------|------|------|
| Node ≥ 22（实测 24） | 运行编排引擎 + `node:sqlite` | `node -v` |
| Git ≥ 2.x | worktree 隔离 / 提交 / 推送 | `git --version` |
| codex CLI（实测 0.164.0） | headless 写码 worker | `codex --version` |
| GitHub 账号 + 已注册 SSH key | 推送（走 SSH-over-443） | 见 §2 |
| zhisuaninfo 凭据（在 `~/.codex/auth.json`） | 模型推理（worker + 需求分解） | `npm run probe:llm` |

> 持久化三选一：`STORE=sqlite`（默认，零依赖）/ `postgres`（本机 PG18，见 §3.1）/ `memory`（进程内）。claude 在大陆不可直连 → worker 默认 codex。

---

## 1. 安装
```bash
cd intelligent-dev-system
npm install
npm run test        # 4 套自检应全过
```

## 2. 配置 GitHub 推送通道（大陆关键）
大陆环境 `github.com` 的 git-over-HTTPS 常被 reset，但 `ssh.github.com:443` 可达。把 origin 设成 SSH-over-443：
```bash
git remote add origin ssh://git@ssh.github.com:443/<你的用户名>/intelligent-dev-system.git
# 验证认证（应回 "Hi <用户名>! You've successfully authenticated"）
ssh -T -p 443 -o StrictHostKeyChecking=accept-new git@ssh.github.com
```
前提：你的 GitHub 账号里已加过这台机器的 `~/.ssh/id_ed25519.pub`（没加就去 Settings→SSH keys 加一下）。

## 3. 配置 `.env`（复制模板后填）
```bash
copy .env.example .env   # 或 cp
```
关键项：
```ini
RUN_MODE=live                       # live=接真 GitHub/模型；mock=全离线零成本演示
REPO_PROVIDER=github
GITHUB_TOKEN=github_pat_xxx         # fine-grained PAT，仅本仓 Contents+Pull requests R&W，30天过期
GITHUB_OWNER=<你的用户名>
GITHUB_REPO=intelligent-dev-system

AGENT_WORKER=codex                  # 大陆默认；claude 不可直连
ALLOW_BILLED_AGENT_RUNS=            # ★计费总闸：填 true 才会真调 codex 写码（消耗词元）
LLM_USE_CODEX_AUTH=                 # ★复用 codex 的 zhisuaninfo key 做需求分解；填 true 才启用真分解
LLM_MODEL=gpt-6.2-sol               # 真分解用的模型
AUTO_APPROVE=true                   # false=任务停在 REVIEW_PENDING 等人工合入（演示堆叠/回流时用）
STORE=sqlite
```
> **两道计费闸**：`ALLOW_BILLED_AGENT_RUNS`（worker 写码）和 `LLM_USE_CODEX_AUTH`（需求分解）。默认都关，只有显式开才花钱。token/key 只进 `.env`（已 gitignore），不进聊天/日志/git。

---

## 3.1 用 Postgres（本机 PG18）
```powershell
# 1) 启动服务(管理员)：Start-Service postgresql-x64-18
# 2) 建专用角色+库(用 psql -U postgres)：
#    CREATE ROLE idsys LOGIN PASSWORD '...'; CREATE DATABASE idsys OWNER idsys;
# 3) .env：STORE=postgres  PG_URL=postgres://idsys:...@127.0.0.1:5432/idsys
```
然后 `npm run dev "<需求>"` → 数据落 PG；`npm run store:inspect` 跨进程读回验证。建表由 `PostgresStore.init()` 自动迁移（幂等）。

## 4. 命令清单
| 命令 | 作用 | 计费 |
|------|------|------|
| `npm run dev "<需求>"` | 完整闭环：分解→编排→worker→推送→开 PR | 开闸才计 |
| `npm run resume` | 从库续跑未完成任务（崩溃恢复） | 同上 |
| `npm run sync:prs` | 轮询 PR 状态回流（merged→MERGED / closed→BLOCKED） | 否（只读） |
| `npm run sync:watch` | 常驻定时自动同步（默认 120s） | 否 |
| `npm run store:inspect` | 跨进程读回持久化状态 | 否 |
| `npm run ui` | 本地看板 http://localhost:5178 | 否 |
| `npm run worker:dry` | 打印将执行的 worker 命令 + 探活（不跑模型） | 否 |
| `npm run worker:pilot "<需求>"` | 单任务 worker 试点（开闸才计） | 视开关 |
| `npm run probe:llm` | 只读列 zhisuaninfo 模型 | 否 |
| `npm run decompose:probe "<需求>"` | 真 LLMPlanner 分解验证（开 LLM 闸才计） | 视开关 |
| `npm run verify:github [owner/repo]` | 只读连通校验 | 否 |
| `npm run live:pr [owner/repo] [分支]` | 推最新 agent 分支 + 开真 PR | 否 |
| `npm test` | 4 套自检（调度/崩溃恢复/codex用量/契约） | 否 |

---

## 5. 完整闭环操作示例（真链路）
```bash
# 1) 跑一个真需求（开两道计费闸 + 停在待审）
set RUN_MODE=live& set AGENT_WORKER=codex& set ALLOW_BILLED_AGENT_RUNS=true& set LLM_USE_CODEX_AUTH=true& set LLM_MODEL=gpt-6.2-sol& set AUTO_APPROVE=false
npm run dev "在 src/report 下新增 exportTasksToCsv(rows) 并补单元测试"
# → 真分解出 implement→test；codex 各写一版；implement→PR#N(base=main)，test→PR#N+1(base=implement分支，堆叠)

# 2) 看板上点"同步 PR"或跑 sync:prs（你在 GitHub 合入后，状态自动翻 MERGED）
npm run sync:prs
```
人工闸门：PR 永远要你在 GitHub review 后手动合（系统绝不 auto-merge）。有依赖时**先合上游 PR，再合下游堆叠 PR**。

---

## 6. 故障排查
| 现象 | 原因 / 处理 |
|------|-------------|
| `git push` 连不上 / Connection reset | 走 SSH-over-443（§2），别用 github.com HTTPS |
| push 弹"选择账户"窗口 | 那是 GCM GUI 在等选账号；用 origin(SSH) 或带 token 的一次性 URL 绕开 |
| `Repository not found` 但认证没被拦 | 缺仓库不是缺凭据 → 先在 GitHub 建**空仓**（勿勾 README/.gitignore/license） |
| 开 PR 报 422 | head 分支没推到远端；先 `live:pr` 或确认 push 成功 |
| 任务停在 BLOCKED | 看 `store:inspect` 的 history note：多为"自测失败/无改动"（worker 没产出可提交改动）或"契约破坏"（删了仍被引用的导出，需人工确认） |
| codex 启动即退出/无改动 | 参数：0.164 无 `--full-auto`，且 `-s` 与 `--approve-for-me` 互斥；本工具已用 `codex exec -C <dir> --approve-for-me --skip-git-repo-check --json -o <tmp>` |
| 看板成本列空 | mock worker 无成本；codex 走词元无 USD（显示 token 数）；claude 才显示 USD |
| 推送后远端没更新 | 网络抽风：先本地 `git commit` 保成果，恢复后一条 `git push origin main:main` 收尾，别空转重试 |

---

## 7. webhook 事件驱动（接收端已就绪，上线只差挂公网）
回流现在靠 `sync:prs` 轮询。要做"合入即自动推进"，用 webhook（接收端代码 + HMAC 校验已实现并自测）：
1. 设 `WEBHOOK_SECRET=<随机串>`，把 UI server 部署到一台**公网可达 HTTPS** 主机（本机内网/VPN 段不行）。
2. GitHub 仓库 → Settings → Webhooks → Add webhook：
   - Payload URL：`https://<你的主机>/webhook`
   - Content type：`application/json`
   - Secret：与 `WEBHOOK_SECRET` 相同
   - Events：选 **Pull requests**
3. 之后 PR 被合并/关闭 → GitHub POST 到 `/webhook` → 自动把对应任务翻 `MERGED`/`BLOCKED`。`sync:prs` 退化为兜底。
> 校验逻辑已测：正确签名放行、篡改/错误签名 401、无 secret 配置 501。

---

## 8. 安全红线（务必遵守）
- 绝不 auto-merge；合入是人工决定。
- worker 只写 `agent/*` 分支，绝不碰 `main`。
- token/key 只进 `.env`（gitignore），不进聊天/日志/git；推送走 SSH 的 URL 不含密钥。
- prompt 走 stdin，避免命令注入。
- 推 Public 仓前先 `git ls-files` 做泄露自检。
