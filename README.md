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
- AUC（语音识别）：`VOLC_APP_ID`、`VOLC_ACCESS_TOKEN`、`NGROK_PUBLIC_URL`。
- Ark（文本模型）：`ARK_API_KEY`、`ARK_MODEL`、`ARK_BASE_URL`、`ARK_SYSTEM_PROMPT`（可覆盖默认系统提示词）。
- TTS：`TTS_APP_ID`、`TTS_ACCESS_TOKEN`、`TTS_RESOURCE_ID`、`TTS_VOICE_TYPE`、`TTS_UNI_URL`。
- 音频与跨域：`FFMPEG_BIN`、`ALLOW_ORIGINS`。

## Vite 代理说明
- 已在 `frontend/vite.config.ts` 里配置代理，前端通过 Vite 将以下路径转发到 `http://127.0.0.1:8001`：
- `/chat`、`/sessions`、`/tts`、`/audio`、`/download`、`/health`、`/audio-registry`、`/api/v1`、`/admin`、`/research`。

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

### 使用 ngrok 开放给他人访问
适用场景：临时把本机开发环境开放到公网，让其他人通过浏览器访问当前前端页面。

前提：
- 后端已启动并监听 `8001`。
- 前端已启动并监听 `5173`。
- `frontend/vite.config.ts` 中已允许外部 host，并通过 Vite 代理把 API 请求转发到 `http://127.0.0.1:8001`。
- 电脑需要保持开机、联网，前端、后端和 ngrok 进程都不能关闭。

首次使用如果本机没有 ngrok，可先安装：
```powershell
winget install --id Ngrok.Ngrok -e
```

如果 ngrok 要求登录或配置 token，到 ngrok 官网获取 authtoken 后执行：
```powershell
ngrok config add-authtoken <你的_ngrok_authtoken>
```

开放前端服务：
```powershell
ngrok http 5173
```

启动后，终端里会出现类似下面的公网地址：
```text
Forwarding  https://xxxx.ngrok-free.app -> http://localhost:5173
```

把 `https://...` 这个地址发给别人即可。别人第一次打开时可能会看到 ngrok 的提示页，点击继续访问即可。

验证公网访问：
```powershell
curl.exe -L https://xxxx.ngrok-free.app/
curl.exe -L https://xxxx.ngrok-free.app/health
```

如果 `ngrok http 5173` 已在后台运行，可用下面命令查看当前公网地址：
```powershell
Invoke-RestMethod http://127.0.0.1:4040/api/tunnels
```

停止对外开放：
```powershell
Get-Process ngrok -ErrorAction SilentlyContinue | Stop-Process
```

### 筛查页开发调试：指定起始题号
- 仅在前端开发环境下生效，即使用 `npm run dev` 启动时可用。
- 用法是在筛查页地址后追加 `debugStage` 参数，然后再点击“开始筛查”。
- 系统会在会话启动成功后，按当前题库直接进入指定题号。

示例：

```text
http://127.0.0.1:5173/ad-test?debugStage=2
```

说明：
- `MoCA-8.3-Mandarin` 当前只支持前 3 题，因此会自动限制在 `1~3`。
- `AD-Voice-7` 题库会自动限制在 `1~7`。
- 非法值会被忽略，例如 `0`、负数、非数字字符串。
- 生产构建下不生效，避免污染正式流程。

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
1. 启动后端（8001）：`uvicorn main:app --host 0.0.0.0 --port 8001 --reload`。
2. 启动前端（5173）：`npm install` 后 `npm run dev`。
3. 打开 `http://127.0.0.1:5173`，发送文本或语音消息，确认流式回复与 TTS 播放。
4. 如需最小回归验证，运行 `backend/smoke_test.ps1`。
