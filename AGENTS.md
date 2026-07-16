# AGENTS

## 项目结构
- backend/main.py 为兼容入口，重新导出 backend/app/main.py。
- backend/app/main.py 作为 FastAPI app 初始化与 include_router 入口层。
- backend/app/features/<feature>/routes.py 为路由层，仅做请求/响应编排与调用 service。
- backend/app/features/<feature>/service.py 为业务层，尽量返回普通 Python 数据。
- backend/app/core/config.py / models.py / storage.py / database.py / utils.py 为基础支撑层。

## 修改规则
- 不擅自修改 API path。
- 不擅自修改 SSE 事件名。
- STORE_LOCK 保持现有边界，除非明确要求。
- 优先小改动，避免无关重构。

## 输出格式规则
1. Logic Trace
2. 修改文件清单
3. 每个文件改动说明
4. 完整代码
5. 验证步骤

## 测试规则
- 改动后优先建议运行 `smoke_test.ps1`。
- 不编造未运行结果。

# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## 开发与路演部署约定

### 环境职责
- 本机 Windows 是唯一的日常开发环境和代码源。先在本机修改、构建和验证，再发布到服务器。
- 腾讯云 Ubuntu 服务器只承载正式后端、患者数据和 Nginx，不作为日常开发环境。
- Cloudflare Pages 项目为 `voxsense`，稳定公开入口为 `https://voxsense.pages.dev`。
- 前端生产环境使用同源 API 请求；保留 `frontend/functions/[[path]].ts`，由 Pages Function 转发 API 到后端。不要在生产构建中把腾讯云 IP 写入 `VITE_API_BASE`。

### 每次任务开始前
- 先确认改动属于前端、后端、数据结构、环境变量还是部署配置；只有后两类会直接影响线上数据或可用性。
- 先阅读相关模块和现有配置，优先沿用本项目的 API 路径、认证方式、存储格式和组件模式。
- 本机工作区可能包含用户尚未提交的改动。不得重置、覆盖、格式化或删除这些改动；只在本次任务必要的文件中修改。
- 不把临时路演架构当作永久生产架构。发现 Quick Tunnel、Pages 配额、SSE 或中国网络可达性风险时，明确说明风险和替代方案。

### 本机开发
- 前端：在 `frontend` 运行 `npm.cmd run dev`；发布前运行 `npm.cmd run build`。
- 后端：从 `backend` 启动 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --env-file .env`。`backend/main.py` 仅是兼容入口，不能作为正式启动命令。
- Windows 与 Linux 的常见差异是路径分隔符、文件大小写、权限、环境变量和依赖版本。新增脚本必须跨平台，或明确标注其运行环境。
- 本机 Vite 开发服务器通过 `vite.config.ts` 转发 API 到本机 `127.0.0.1:8001`；生产环境则通过 Pages Function 同源转发。不能为了“本机好用”而改坏生产代理路径。
- Windows 专用脚本如 `run_dev.ps1`、`smoke_test.ps1` 不能直接拿到 Ubuntu 执行；Linux 服务必须使用 `.venv` 中的 Python 和 systemd 配置。
- 涉及文件路径、静态资源文件名、导入语句时，按 Linux 大小写敏感规则书写；本机能运行不代表 Ubuntu 必然能运行。

### 变更边界
- 纯前端样式或交互改动：通常只需要本机构建并发布 Pages，不应触碰服务器数据。
- 后端路由、服务或模型改动：本机验证后，只同步必要的 `backend/app`、依赖清单或脚本；不得用整目录同步覆盖线上 `data`、`.env` 和 `.secrets`。
- 数据模型、迁移、用户认证、患者记录、评分逻辑改动：先备份线上数据库和 JSON 存储，再发布；需要明确回滚方案。
- 新增 API 时，同时检查本机 Vite 代理列表和 `frontend/functions/[[path]].ts` 的 API 前缀列表。两处缺一会导致“本机可用、线上 Failed to fetch”。
- 新增或修改音频、图片、下载和导出接口时，验证响应头、相对 URL、Range 请求和 Canvas 跨域导出，不能只验证 JSON 接口。

### 发布流程
1. 本机完成改动，运行相关测试和 `npm.cmd run build`。
2. 前端发布：在 `frontend` 运行 `npx.cmd wrangler pages deploy dist --project-name voxsense --branch main --commit-dirty=true`。
3. 后端发布：仅同步必要的代码和依赖到 `/home/ubuntu/voice-chat-project/backend`，然后执行 `sudo systemctl restart voice-chat`。
4. 验证 `https://voxsense.pages.dev/health`、登录、患者记录、筛查音频和导出流程。
- Pages 的 Dashboard 直接上传不会编译项目根目录的 `functions/`；发布必须使用 Wrangler，且必须从 `frontend` 目录执行。
- 前端发布成功只代表静态资源和 Function 已上传，不代表后端可用。每次发布都要检查 `/health`，再进行登录和关键业务流程测试。
- 后端发布后先在服务器检查 `curl -sS http://127.0.0.1:8001/health`，再通过公开 `https://voxsense.pages.dev/health` 检查完整链路。
- 不得把 `dist/`、`.wrangler/`、虚拟环境、数据库、临时音频或密钥当作源码提交。发布前注意区分构建产物和应提交的源文件。

### 正式后端保护
- 服务器服务名为 `voice-chat`；排查使用 `sudo systemctl status voice-chat` 和 `sudo journalctl -u voice-chat -n 50 --no-pager`。
- 不得覆盖、删除或从服务器同步回本机的 `backend/data/`、`backend/.env`、`.secrets/`，除非用户明确授权并先完成备份。
- 不得把 `.env`、令牌、密码、患者数据、`app.sqlite3`、`users.json` 或聊天记录提交到 Git、发布到 Pages，或输出到日志。
- Pages 的 `BACKEND_ORIGIN` 是 Cloudflare 项目密钥；Tunnel 地址变更时，只在 Cloudflare 中更新该密钥后重新发布，不把地址硬编码到前端代码。
- 后端 Uvicorn 仅监听 `127.0.0.1:8001`，公网流量只应经 Nginx 和 Tunnel 转发；不要开放或要求用户开放 8001、5173 等开发端口。
- 如果线上紧急修改了服务器文件，必须在下一次本机发布前把同等源码改动补回本机，并明确告知用户存在环境漂移。
- `has_auc_env:false` 或 `has_chat_model:false` 表示相应外部能力未配置，不得将其描述为已上线或正常；修改密钥前不得打印或复述现有 `.env` 内容。

### 配置与密钥
- 本机 `.env` 和服务器 `.env` 可以不同。新增配置项时，记录变量名、用途、是否必需和缺失时的降级行为，但不要记录变量值。
- `BACKEND_ORIGIN` 只保存在 Cloudflare Pages Secret 中，指向当前可达的 HTTPS 后端入口；每次更新后重新发布 Pages Function。
- 需要给客户端生成公开回调、音频或下载链接时，使用稳定页面入口 `https://voxsense.pages.dev`，不要继续使用 ngrok、裸 IP、`sslip.io` 或 `nip.io`。
- 任何要求用户粘贴密钥、密码或患者数据的操作，都应优先改为用户在自己的终端或控制台输入，避免在对话、命令历史或仓库中暴露。

### 临时 Tunnel 约束
- 当前路演后端经 `cloudflared tunnel --url http://127.0.0.1:80` 暴露。该 Quick Tunnel 必须保持进程运行，重启后地址会变化。
- Quick Tunnel 仅用于短期路演验证，不保证可用性，也不支持 SSE。涉及流式对话时，先验证功能；长期上线应迁移到带自有域名的 Named Tunnel。
- 用户只对外分享 `https://voxsense.pages.dev`，不分享 `trycloudflare.com`、`sslip.io`、`nip.io` 或服务器裸 IP。
- Tunnel 停止、服务器重启或 Tunnel URL 变更时的恢复顺序：启动 Nginx 与 `voice-chat` 服务，重新启动 `cloudflared`，获取新 URL，更新 `BACKEND_ORIGIN`，重新发布 `voxsense`，最后验证 `/health` 和登录。

### 上线故障排查顺序
1. 访问 `https://voxsense.pages.dev/health`，区分 Pages 静态站点、Function 代理和后端三类问题。
2. 在腾讯云检查 `sudo systemctl is-active voice-chat`、`curl -sS http://127.0.0.1:8001/health`、`sudo nginx -t`。
3. 检查运行中的 cloudflared 终端是否仍显示已注册连接；不要为了排错随意停止 Tunnel。
4. 查看 `sudo tail -n 50 /var/log/nginx/access.log` 和 `sudo tail -n 50 /var/log/nginx/error.log`，以真实状态码判断，不把浏览器缓存或 `499` 误判为数据丢失。
5. 只有确认数据源有问题时才检查 `backend/data/`；前端空列表和 `Failed to fetch` 默认先按连通性故障处理。
