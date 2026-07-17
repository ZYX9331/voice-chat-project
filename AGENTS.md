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
- 腾讯云 Ubuntu 服务器承载正式后端、患者数据和 Nginx HTTPS，不作为日常开发环境。
- Cloudflare Pages 项目为 `voxsense`，稳定公开入口为 `https://voxsense.pages.dev`，只托管前端静态文件。
- 生产环境的普通 API、WebSocket、SSE、音频和下载请求全部从浏览器直连 `https://110.40.192.156`。不得恢复 `frontend/functions/[[path]].ts` 或让患者数据经过 Pages Function。

### 每次任务开始前
- 先确认改动属于前端、后端、数据结构、环境变量还是部署配置；只有后两类会直接影响线上数据或可用性。
- 先阅读相关模块和现有配置，优先沿用本项目的 API 路径、认证方式、存储格式和组件模式。
- 本机工作区可能包含用户尚未提交的改动。不得重置、覆盖、格式化或删除这些改动；只在本次任务必要的文件中修改。
- 不把 IP 证书和 Pages 静态入口组成的路演架构当作永久生产架构。发现 Pages 配额、IP 证书续期或中国网络可达性风险时，明确说明风险和自有备案域名方案。

### 本机开发
- 前端：在 `frontend` 运行 `npm.cmd run dev`；发布前运行 `npm.cmd run build`。
- 后端：从 `backend` 启动 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --env-file .env`。`backend/main.py` 仅是兼容入口，不能作为正式启动命令。
- Windows 与 Linux 的常见差异是路径分隔符、文件大小写、权限、环境变量和依赖版本。新增脚本必须跨平台，或明确标注其运行环境。
- 本机 Vite 开发服务器通过 `vite.config.ts` 转发 API 到本机 `127.0.0.1:8001`；生产环境通过 `VITE_API_BASE` 直连腾讯云。两套配置必须隔离，不能让本机开发误连线上患者数据。
- Windows 专用脚本如 `run_dev.ps1`、`smoke_test.ps1` 不能直接拿到 Ubuntu 执行；Linux 服务必须使用 `.venv` 中的 Python 和 systemd 配置。
- 涉及文件路径、静态资源文件名、导入语句时，按 Linux 大小写敏感规则书写；本机能运行不代表 Ubuntu 必然能运行。

### 变更边界
- 纯前端样式或交互改动：通常只需要本机构建并发布 Pages，不应触碰服务器数据。
- 后端路由、服务或模型改动：本机验证后，只同步必要的 `backend/app`、依赖清单或脚本；不得用整目录同步覆盖线上 `data`、`.env` 和 `.secrets`。
- 数据模型、迁移、用户认证、患者记录、评分逻辑改动：先备份线上数据库和 JSON 存储，再发布；需要明确回滚方案。
- 新增顶级 API 前缀时，同时检查 `frontend/src/shared/apiProxyPrefixes.ts` 和 `deploy/nginx/voice-chat` 的正则前缀列表。两处缺一会导致本机或线上请求落入错误处理路径。
- 新增或修改音频、图片、下载和导出接口时，验证响应头、相对 URL、Range 请求和 Canvas 跨域导出，不能只验证 JSON 接口。

### 发布流程
1. 本机完成改动并提交，在指定 Git SHA 的干净 release worktree 中运行 `npm.cmd ci`、相关测试和 `npm.cmd run build`。
2. 前端发布：只在本机 Windows 的 release worktree `frontend` 目录运行 `.\node_modules\.bin\wrangler.cmd pages deploy dist --project-name voxsense --branch main --commit-hash $releaseCommit`。不得绕过 dirty 检查，腾讯云不得安装或运行 Wrangler。
3. 后端发布：仅同步必要的代码和依赖到 `/home/ubuntu/voice-chat-project/backend`，然后执行 `sudo systemctl restart voice-chat`。
4. 验证 `https://voxsense.pages.dev` 加载最新静态资源，再验证 `https://110.40.192.156/health`、登录、患者记录、ASR/LLM WebSocket、Stage 8-11 SSE、筛查音频和导出流程。
- Pages 发布必须使用 Wrangler 并从 `frontend` 目录执行。Wrangler 应显示没有 Functions 路由；若出现 Functions bundle，立即停止并检查是否误恢复了 `frontend/functions/`。
- 前端发布成功只代表静态资源已上传，不代表腾讯云后端可用。每次发布都要单独检查腾讯云 `/health`，再进行登录和关键业务流程测试。
- `https://voxsense.pages.dev/health` 现在是静态 SPA 路由，会返回 HTML，不能再作为后端健康检查。后端发布后先检查 `curl -fsS http://127.0.0.1:8001/health`，再检查 `curl -fsS https://110.40.192.156/health`。
- 不得把 `dist/`、`.wrangler/`、虚拟环境、数据库、临时音频或密钥当作源码提交。发布前注意区分构建产物和应提交的源文件。

### 正式后端保护
- 服务器服务名为 `voice-chat`；排查使用 `sudo systemctl status voice-chat` 和 `sudo journalctl -u voice-chat -n 50 --no-pager`。
- 不得覆盖、删除或从服务器同步回本机的 `backend/data/`、`backend/.env`、`.secrets/`，除非用户明确授权并先完成备份。
- 不得把 `.env`、令牌、密码、患者数据、`app.sqlite3`、`users.json` 或聊天记录提交到 Git、发布到 Pages，或输出到日志。
- 旧的 Pages `BACKEND_ORIGIN` 和 `BACKEND_WEBSOCKET_ORIGIN` Secret 已不再被生产部署使用；不得重新依赖它们。
- 后端 Uvicorn 仅监听 `127.0.0.1:8001`。所有浏览器业务请求只经腾讯云 Nginx 443 转发；不要开放或要求用户开放 8001、5173 等开发端口。
- 如果线上紧急修改了服务器文件，必须在下一次本机发布前把同等源码改动补回本机，并明确告知用户存在环境漂移。
- `has_sauc_env:false`、`has_chat_model:false` 或 `has_tts_env:false` 表示相应外部能力未配置，不得将其描述为已上线或正常；修改密钥前不得打印或复述现有 `.env` 内容。

### 配置与密钥
- 本机 `.env` 和服务器 `.env` 可以不同。新增配置项时，记录变量名、用途、是否必需和缺失时的降级行为，但不要记录变量值。
- 生产构建通过 `frontend/.env.production` 设置 `VITE_API_BASE=https://110.40.192.156`，普通 API、HTTP 回退、音频和下载都必须使用该地址；本机 `.env.example` 保持该变量为空以使用 Vite 代理。
- `VITE_STREAM_ORIGIN=https://110.40.192.156` 用于 ASR、LLM WebSocket、音频流和 Stage 8-11 SSE；配置存在时不得回退到 Pages 同源地址。
- `VITE_AD_TEST_RESULT_WS_ORIGIN=wss://110.40.192.156` 专用于带服务器确认的题目结果保存；该连接不可用时，HTTP 回退仍通过 `VITE_API_BASE` 直连腾讯云。
- 所有直连接口由 `backend/app/main.py` 放行 `voxsense.pages.dev` 及其预览子域的 CORS。SSE 使用短期 `stream-ticket`，不得把长期登录令牌放入流式 URL 或 Nginx 日志。
- 腾讯云公网 IP 已配置 Let's Encrypt 六天期 IP 证书。证书由 `voxsense-ip-cert-renew.timer` 每六小时检查续期；443 安全组端口、Nginx HTTPS 和该 timer 必须保持启用。
- 需要给客户端生成公开回调、音频或下载链接时，使用稳定页面入口 `https://voxsense.pages.dev`，不要继续使用 ngrok、裸 IP、`sslip.io` 或 `nip.io`。
- 任何要求用户粘贴密钥、密码或患者数据的操作，都应优先改为用户在自己的终端或控制台输入，避免在对话、命令历史或仓库中暴露。

### Cloudflare 与停用 Tunnel 约束
- `cloudflared-quick-http2` 已 `disabled` 且 `inactive`。Cloudflare Pages 只提供固定 HTTPS 页面地址和静态文件，不再转发任何业务请求。
- 不得为了排错启动 Quick Tunnel。若确需回滚到 Tunnel 架构，必须由用户明确授权，并同时恢复 Pages Function、Secret、前端同源 API 配置和完整验证。
- 当前生产环境没有 Pages/Tunnel 自动回退。腾讯云 443、IP 证书或 CORS 故障会直接表现为请求失败，应修复直连链路而不是绕回 Cloudflare。
- 用户只对外分享 `https://voxsense.pages.dev`，不分享 `trycloudflare.com`、`sslip.io`、`nip.io` 或服务器裸 IP。
- 绘图结果保存会在用户作答期间预热直连 WSS，服务器确认后才切题；不要改成未确认的“乐观切题”。主存储使用紧凑原子 JSON，HTTP 回退只返回最小确认响应。

### 上线故障排查顺序
1. 访问 `https://voxsense.pages.dev`，确认静态页面和最新资源可以加载；不要用其 `/health` 判断后端状态。
2. 在腾讯云检查 `sudo systemctl is-active voice-chat nginx voxsense-ip-cert-renew.timer`、`curl -fsS http://127.0.0.1:8001/health`、`curl -fsS https://110.40.192.156/health`、`sudo nginx -t`。
3. 检查生产 CORS 是否允许 `https://voxsense.pages.dev`，并确认 `deploy/nginx/voice-chat` 覆盖新增 API 前缀、关闭代理缓冲且保留 WebSocket Upgrade。
4. `cloudflared-quick-http2` 应保持 `disabled` 和 `inactive`；它不再属于正常故障恢复链路。
5. 查看 `sudo tail -n 50 /var/log/nginx/access.log` 和 `sudo tail -n 50 /var/log/nginx/error.log`，以真实状态码判断，不把浏览器缓存或 `499` 误判为数据丢失。
6. 只有确认数据源有问题时才检查 `backend/data/`；前端空列表和 `Failed to fetch` 默认先按 HTTPS、CORS 或 Nginx 路由故障处理。
