# 语音聊天项目

一个基于 FastAPI + React (Vite) 的语音/文字聊天原型，支持文本流式回复、语音上传转写、历史会话与 TTS 播放。

## 当前项目状态（摘要）
- 后端已完成路由/业务模块化：`backend/app/main.py` 入口 + `backend/app/features/<feature>/routes.py|service.py`。
- 前端已完成展示层组件拆分与核心聊天逻辑 hooks 化（仍由 App.tsx 装配）。
- 文本聊天走 `/chat/text/stream`，结束后调用 `/tts/full` 生成整段音频。
- 语音聊天走 `/chat/audio/stream`，支持转写与回复。
- 历史会话、音频回放、会话删除保持可用。
- 当前支持登录/注册与多账号会话隔离（本地最小实现）。
- 可用 `backend/smoke_test.ps1` 做最小回归验证。

## 账号系统（最小本地实现）
- 支持：登录、注册、多账号会话隔离。
- 用户数据文件：`backend/data/users.json`（仅本地 JSON，不是生产级账号系统）。

### Demo 用户
- demo1 / demo2
- 密码：`demo1234`
- 注意：`users.json` 中存储的是密码哈希，不存明文。

### 如何注册新用户
1. 打开前端登录页。
2. 点击“去注册”切换到注册模式。
3. 输入用户名与密码完成注册（注册后自动登录）。

### 如何登录
1. 使用 demo 用户或你注册的新用户登录。
2. 登录后进入主界面即可使用聊天功能。

## 当前主链路说明
- 主链路为 `/chat/text/stream` + `/tts/full`，用于文本流式回复后整段 TTS 播报。
- `/chat/text/stream-tts` 保留为可选链路，但当前主流程不切换到分段 TTS。
- 语音链路为 `/chat/audio/stream`（上传录音 → AUC 转写 → Ark 生成 → 前端播放）。

## 环境变量说明
- 完整示例见 `.env.example`。
- AUC（语音识别）：`VOLC_APP_ID`、`VOLC_ACCESS_TOKEN`。
- Ark（文本模型）：`ARK_API_KEY`、`ARK_MODEL`、`ARK_BASE_URL`、`ARK_SYSTEM_PROMPT`（可覆盖默认系统提示词）。
- TTS：`TTS_APP_ID`、`TTS_ACCESS_TOKEN`、`TTS_RESOURCE_ID`、`TTS_VOICE_TYPE`、`TTS_UNI_URL`。
- 音频与跨域：`FFMPEG_BIN`、`ALLOW_ORIGINS`。

## Vite 代理说明
- 已在 `frontend/vite.config.ts` 里配置本机开发代理。前缀清单由 `frontend/src/shared/apiProxyPrefixes.ts` 维护，开发请求转发到本机 `http://127.0.0.1:8001`；新增顶级前缀时还要同步更新 `deploy/nginx/voice-chat`。

## 后端模块结构
- `backend/main.py`：兼容入口，重新导出 `backend/app/main.py`
- `backend/app/main.py`：FastAPI app 初始化与 include_router
- `backend/app/features/<feature>/routes.py`：路由层，仅做请求/响应编排与调用 service
- `backend/app/features/<feature>/service.py`：业务层，尽量返回普通 Python 数据
- `backend/app/core/config.py` / `models.py` / `storage.py` / `database.py` / `utils.py`：基础支撑层

## 启动方式
### 后端（启动或重新开启）
在仓库根目录执行：
```bash
cd backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run_dev.ps1 -Reload
```
如果你之前把后端进程关闭了，直接重新执行上面的命令即可重新开启。

### 前端
```bash
cd frontend
npm install
npm run dev
```
浏览器访问：
```
http://127.0.0.1:5173
```

### 对外演示与生产访问
本机开发服务器只用于本机验证，不对外开放端口。对外入口固定为 `https://voxsense.pages.dev`，Cloudflare Pages 只托管静态前端；生产构建通过 `frontend/.env.production` 的 `VITE_API_BASE`、`VITE_STREAM_ORIGIN` 和 `VITE_AD_TEST_RESULT_WS_ORIGIN` 将所有业务请求直连腾讯云 Nginx 443。不得恢复 Pages Function、ngrok 或临时 Tunnel。

正式发布必须来自指定 Git SHA 的干净 release worktree。在该 worktree 的 `frontend` 目录使用锁文件安装、测试和构建，再调用项目固定的本地 Wrangler：

```powershell
npm.cmd ci
npm.cmd run test:sketch-canvas
npm.cmd run build
.\node_modules\.bin\wrangler.cmd pages deploy dist `
  --project-name voxsense `
  --branch main `
  --commit-hash $releaseCommit
```

Wrangler 只能在本机 Windows 运行；不得在腾讯云安装或登录 Wrangler。发布前后均需确认工作区干净，不得绕过 dirty 检查。

## Smoke Test
在仓库根目录运行：
```powershell
.\backend\smoke_test.ps1
```
如需指定后端地址：
```powershell
$env:SMOKE_BASE_URL="http://127.0.0.1:8001"
.\backend\smoke_test.ps1
```

## 本地启动与最小联调步骤
1. 在 `backend` 启动后端：`python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --env-file .env --reload`。
2. 在 `frontend` 启动前端：`npm.cmd run dev`。
3. 打开 `http://127.0.0.1:5173`，发送文本或语音消息，确认流式回复与 TTS 播放。
4. 如需最小回归验证，运行 `backend/smoke_test.ps1`。
