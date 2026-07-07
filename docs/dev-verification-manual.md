# 专业全栈开发验证效果手册

读者：刚开始做 FastAPI + React/TypeScript + Vite 的本科一年级同学。目标不是背概念，而是在本仓库里知道“我改完了，怎么证明它真的生效”。

本手册对应仓库根目录：

```powershell
C:\Users\ZYX\project\voice-chat-project
```

## 0. 先认清本项目的运行边界

本项目不是单页前端假数据项目。它由两个进程配合：

- 后端 FastAPI：`backend/app/main.py` 创建 `app` 并注册路由。
- 前端 Vite：`frontend/vite.config.ts` 启动开发服务器，并把 `/api`、`/auth`、`/admin`、`/chat`、`/audio`、`/tts` 等路径代理到 `http://127.0.0.1:8001`。
- AD 筛查页：`frontend/src/features/ad-test/pages/AdTestPage.tsx`。
- MoCA Stage 8-11 SSE 流程：`frontend/src/features/ad-test/hooks/useSseDrivenMocaStage.ts` + `backend/app/features/ad_test/*_routes.py`。
- SSE 事件总线：`backend/app/features/ad_test/runtime/sse.py`，后端用 `EventSourceResponse` 发送事件名和 JSON 数据。

本地常用地址：

```text
前端: http://127.0.0.1:5173
开发直达筛查题: http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001&battery=moca-8.3-mandarin
后端 Swagger: http://127.0.0.1:8001/docs
后端健康检查: http://127.0.0.1:8001/health
```

## 1. 启动和最小验证

后端：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run_dev.ps1 -Reload
```

`backend/run_dev.ps1` 最后实际执行的是：

```powershell
python -m uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

前端：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\frontend
npm install
npm run dev
```

最小命令验证：

```powershell
Invoke-WebRequest http://127.0.0.1:8001/health -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:5173 -UseBasicParsing
```

前端构建验证：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\frontend
npm run build
```

后端语法验证：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\backend
.\venv\Scripts\python.exe -m compileall app tests
```

Stage 8-11 合同测试：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\backend
.\venv\Scripts\python.exe -m unittest tests.test_stage8_11_contracts
```

后端 smoke test：

```powershell
cd C:\Users\ZYX\project\voice-chat-project
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\backend\smoke_test.ps1
```

`backend/scripts/smoke_test.ps1` 默认只测健康检查、登录、当前用户、会话和音频索引。Ark/TTS 这类外部服务默认不跑；需要时再设置：

```powershell
$env:SMOKE_EXTERNAL="1"
.\backend\smoke_test.ps1
```

## 2. Browser DevTools：不要靠肉眼猜状态

打开 Chrome/Edge DevTools：`F12` 或右键 Inspect。

### Elements 面板

用 Elements 验证“按钮到底能不能点”：

1. 打开 `http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001&battery=moca-8.3-mandarin`。
2. 在 Elements 里选中 `Dev 下一题` 或 `播放/重播当前提示语`。
3. 看按钮是否有 `disabled` 属性。
4. 看是否被别的元素覆盖：在 Console 里临时运行：

```js
Array.from(document.querySelectorAll("button")).map((button) => {
  const rect = button.getBoundingClientRect();
  return {
    text: button.textContent?.trim(),
    disabled: button.disabled,
    hitText: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.textContent?.trim(),
  };
}).filter((x) => x.text?.includes("Dev") || x.text?.includes("播放/重播"));
```

如果 `text` 是 `播放/重播当前提示语`，但 `hitText` 是 `点我说话`，说明按钮被底部录音按钮盖住，不是点击 handler 的问题。

### Console 面板

Console 用来验证运行时错误，不是用来堆临时 `console.log`。

本项目里你可能看到：

- Vite HMR 日志，例如 `hmr update /src/...`。
- 音频调试日志，来自 `frontend/src/shared/audio/exclusiveAudio.ts`。
- ASR 或录音错误，例如麦克风权限、`AudioContext` 无法启动。

判断规则：

- 红色异常要先解决，再讨论 UI。
- 如果点击按钮没有任何 Console 错误，再去 Network 或 React DevTools 查状态。
- 不要长期保留一次性 `console.log`。临时定位后要删除，或改成明确的 debug 面板。

### Network 面板：重点看 SSE

本项目有两类流：

1. `fetch` 读取 `text/event-stream`，例如聊天接口 `frontend/src/features/chat/api/chatApi.ts` 里的 `streamSSE()`。
2. `EventSource`，例如 `frontend/src/features/ad-test/hooks/useSseDrivenMocaStage.ts` 连接：
   - `/api/v1/ad-test/fluency/stream?token=...`
   - `/api/v1/ad-test/abstraction/stream?token=...`
   - `/api/v1/ad-test/recall/stream?token=...`
   - `/api/v1/ad-test/orientation/stream?token=...`

看 SSE 的步骤：

1. 打开 DevTools -> Network。
2. 勾选 Preserve log。
3. 过滤 `stream` 或选择 Fetch/XHR。
4. 点击一条 `/stream?token=...` 请求。
5. 如果浏览器显示 EventStream 子面板，看里面的事件名和 data。
6. 如果没有 EventStream 子面板，看 Response，应该类似：

```text
event: play_audio
data: {"type":"play_audio","file":"...mp3"}

event: start_recording
data: {"type":"start_recording","label":"..."}

event: task_complete
data: {"type":"task_complete", ...}
```

后端事件名来自 `backend/app/features/ad_test/runtime/sse.py`：

```python
yield {"event": event["type"], "data": json.dumps(event, ensure_ascii=False)}
```

前端监听点在 `useSseDrivenMocaStage.ts`：

```ts
eventSource.addEventListener("play_audio", ...)
eventSource.addEventListener("start_recording", ...)
eventSource.addEventListener("task_complete", ...)
```

所以排查 Stage 9 “详情区显示旧文案”时，不要先重构。先看 Network：

- 后端有没有发 `play_audio` 或 `start_recording`？
- `data.label` 是否是新文案？
- 前端 `onPlayAudio` / `onStartRecording` 有没有把 label 写进 state？

## 3. React DevTools：直接看 state/props

安装方式：

1. Chrome/Edge 打开扩展商店。
2. 安装 `React Developer Tools`。
3. 刷新 `http://127.0.0.1:5173`。
4. DevTools 里会出现 `Components` 和 `Profiler`。

本项目里常看的组件：

- `AdTestPage`：当前筛查页总状态，例如题号、是否 Dev 直达、患者 ID。
- `AdTestContainer`：根据题号决定渲染哪个 stage 组件。
- `MocaMultiStepStage`：Stage 4-7 这类多小题流程，关注 `stepIndex`、`isWaitingNext`、`isSubmittingStep`。
- `MocaAbstractionStage`：Stage 9，关注 `phase`、`promptLabel`、`scores`。
- `MocaRecallStage` / `MocaOrientationStage`：Stage 10/11，关注 SSE phase、转写文本和 task complete 结果。

例子：详情区显示旧文案

1. 先在 Network 里确认 SSE 的 `data.label` 已经是新文案。
2. 打开 React DevTools -> Components。
3. 找到 `MocaAbstractionStage`。
4. 看 state 里的 `promptLabel` 是否更新。
5. 如果 `promptLabel` 已更新但页面没变，问题在 JSX 渲染或 CSS。
6. 如果 `promptLabel` 没更新，问题在 `onPlayAudio` / `onStartRecording` 或 SSE payload 解析。
7. 再往上看 `AdTestContainer` 的 props，确认 `stage` 是否还是旧题号。

这比“感觉没刷新，所以重构一遍”可靠得多。

## 4. Vite HMR：什么时候自动生效，什么时候手动刷新

前端 HMR 来自 Vite，配置在 `frontend/vite.config.ts`。常见日志：

```text
[vite] (client) hmr update /src/features/ad-test/...
```

可以指望 HMR 的情况：

- 改组件 JSX。
- 改 CSS。
- 改大部分普通 hook 内部逻辑。

建议手动刷新页面的情况：

- 改了路由，例如 `frontend/src/app/App.tsx`。
- 改了 `vite.config.ts`。
- 改了 `.env.local` 或 `VITE_API_BASE`。
- 改了和音频、录音、`EventSource` 生命周期相关的代码。
- 页面已经持有旧的 SSE 连接或旧的录音对象。
- HMR 后按钮状态看起来很奇怪，但 Console 没报错。

HMR 失效常见原因：

- TypeScript 编译失败，Vite overlay 会显示错误。
- 组件模块有顶层副作用，热替换后旧对象没释放。
- 浏览器保留了旧 SSE 连接。
- 后端代码改了，但只刷新前端，不会让 FastAPI 进程更新，除非后端用 `-Reload` 启动。

## 5. FastAPI `/docs`：直接测后端，不要每次从前端点完整流程

打开：

```text
http://127.0.0.1:8001/docs
```

先测简单接口：

- `GET /health`
- `POST /auth/login`
- `GET /auth/me`

登录 body 示例：

```json
{
  "username": "demo1",
  "password": "demo1234"
}
```

拿到 token 后：

- 需要 `Authorization: Bearer <token>` 的接口，在 Swagger 的 Authorize 或 headers 中填。
- Stage 8-11 的 SSE runtime 路由用 query 参数 `token`，例如：
  - `POST /api/v1/ad-test/abstraction/init?token=<token>`
  - `POST /api/v1/ad-test/abstraction/audio-done?token=<token>`
  - `POST /api/v1/ad-test/abstraction/respond?token=<token>`

注意：Swagger 适合测普通 GET/POST，不适合观察长时间 SSE。SSE 要去浏览器 Network 看 `/stream?token=...`，或者用专门的 SSE 客户端。

## 6. 后端日志和一次筛查的追踪 ID

后端开发启动后，uvicorn 会在终端输出请求日志。看日志时先确认：

- 请求是否打到后端，状态码是多少。
- 是否 401：通常是 token 缺失或过期。
- 是否 500：看异常栈。
- 是否是 Vite proxy 错误：例如前端终端出现 `/api/... ECONNRESET`，可能是后端连接断了或请求中途取消。

本项目已有局部 request id：

- `backend/app/features/audio/service.py` 里会生成 `request_id` 并写入音频临时路径和返回字段。
- `backend/app/features/ad_test/routes.py` 的音频流接口也有局部 `request_id`。

但当前还没有“整个筛查会话统一 trace id”的全链路中间件。建议做法：

1. 在前端 API 层加统一 header，例如 `X-Debug-Trace-Id`。
2. 在 `frontend/src/features/ad-test/api/adTestApi.ts` 的 `getAuthHeaders()` 附近统一合并。
3. 在 `backend/app/main.py` 加 FastAPI middleware，读取或生成 trace id。
4. 后端日志、SSE payload、音频上传结果都带同一个 trace id。

示例思路：

```python
# backend/app/main.py
import uuid
from fastapi import Request

@app.middleware("http")
async def attach_trace_id(request: Request, call_next):
    trace_id = request.headers.get("X-Debug-Trace-Id") or uuid.uuid4().hex
    request.state.trace_id = trace_id
    response = await call_next(request)
    response.headers["X-Debug-Trace-Id"] = trace_id
    return response
```

这段还没有正式落库到当前代码。写之前要先定日志格式，避免把临时 debug 代码散落到每个 route。

## 7. git diff / git log 的真实工作流

改完不要直接相信自己。按这个顺序：

```powershell
cd C:\Users\ZYX\project\voice-chat-project
git status --short
git diff -- frontend/src/features/ad-test/pages/AdTestPage.tsx
git diff -- frontend/src/features/ad-test/components/moca/MocaMultiStepStage.tsx
```

看 diff 时问三件事：

- 这行是不是用户要求的？
- 有没有把别人的已有改动顺手格式化了？
- 有没有把 debug 临时代码提交进产品路径？

提交前看已 staged 内容：

```powershell
git diff --cached
```

看最近提交：

```powershell
git log --oneline -5
git show --stat --oneline HEAD
```

本次大任务要求一个小改动一个 commit，所以不要攒一堆无关文件一起提交。

## 8. 测试能替代哪些手点页面

当前真实可用：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\frontend
npm run build
npm run test:sketch-canvas
```

```powershell
cd C:\Users\ZYX\project\voice-chat-project\backend
.\venv\Scripts\python.exe -m compileall app tests
.\venv\Scripts\python.exe -m unittest tests.test_stage8_11_contracts
```

```powershell
cd C:\Users\ZYX\project\voice-chat-project
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\backend\smoke_test.ps1
```

`npm run lint` 也是项目里的真实命令，但当前不是绿色检查：它会扫描 `frontend/src-backup-2026-05-30` 和当前 `src`，并报告已有 lint 债务。因此它适合用来发现问题，暂时不能当作“必须全绿”的提交门禁：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\frontend
npm run lint
```

这些能替代：

- TypeScript 类型错误。
- Vite 生产构建错误。
- Stage 8-11 纯业务合同，例如 `task_complete`、MIS 分数、Stage 8 stop_llm。
- 后端核心接口是否还活着。

这些不能完全替代手动验证：

- 麦克风权限。
- 浏览器 autoplay 限制。
- 实际音频是否听得见。
- SSE 在真实浏览器 Network 里的事件顺序。
- 患者端布局有没有遮挡按钮。

当前前端没有配置 vitest/jest。如果以后引入，优先测纯函数和 hook 边界，例如：

- SSE payload 解析。
- 题号 URL 参数解析。
- MoCA 计分函数。
- React 组件是否在 `task_complete` 后调用 `onAudioReady(...shouldAdvanceStage: true)`。

不要一开始就写巨大的端到端测试覆盖所有录音流程。先把纯逻辑测稳。

## 9. 环境区分：不要到处写死 localhost

后端环境变量示例在仓库根目录 `.env.example`：

- `ALLOW_ORIGINS`
- `FFMPEG_BIN`
- `VOLC_APP_ID`
- `VOLC_ACCESS_TOKEN`
- `ARK_API_KEY`
- `TTS_APP_ID`
- `TTS_ACCESS_TOKEN`

前端示例在 `frontend/.env.example`：

```text
VITE_API_BASE=https://your-backend-ngrok-url
```

本地开发时，`frontend/src/shared/config.ts` 里 `API_BASE` 默认为空字符串，浏览器请求 `/api/...`，再由 Vite proxy 转到 `http://127.0.0.1:8001`。

这就是为什么业务代码里不应该到处写死：

```ts
fetch("http://127.0.0.1:8001/api/...")
```

正确套路：

- 本地：`API_BASE=""`，走 Vite proxy。
- 临时公网：`VITE_API_BASE=https://your-backend-ngrok-url`。
- 后端 CORS：用 `ALLOW_ORIGINS=https://your-frontend-url`。
- 生产：前端和后端地址由部署环境配置，不写死在组件里。

## 10. AD 筛查开发直达 URL

为了不用每次登录、开始筛查、一路跳题，本项目现在支持开发直达：

```text
http://127.0.0.1:5173/dev/ad-test?stage=6&patientId=10001&battery=moca-8.3-mandarin
```

参数：

- `stage=6`：打开第 6 题。
- `patientId=10001`：显示用患者 ID，不走正式存储。
- `battery=moca-8.3-mandarin`：题库。

这个入口在 `frontend/src/app/App.tsx` 注册。具体逻辑在 `AdTestPage.tsx`：

- 不要求登录。
- 不写 intake draft。
- 不上传音频。
- URL 会随着 `Dev 上一题` / `Dev 下一题` 更新。
- 刷新后仍停留在当前题。

验证方式：

1. 打开上面的 URL。
2. 点击 `Dev 下一题`，URL 应该变成 `stage=7`，页面应显示第 7 题。
3. 点击浏览器刷新，仍然是第 7 题。
4. 点击 `播放/重播当前提示语`，按钮应命中自身，不应被底部录音按钮覆盖。

这个入口是开发补丁，正式上线前要从路由和页面逻辑里删掉或用严格环境开关保护。

## 11. 一次完整排查的推荐顺序

以“Stage 9 说完后没有跳下一题”为例：

1. Network：看 `/api/v1/ad-test/abstraction/stream?token=...` 有没有 `task_complete`。
2. React DevTools：看 `MocaAbstractionStage` 的 `phase` 是否变成 `done`。
3. React DevTools：看 `AdTestPage` 的当前题号是否改变。
4. Console：看是否有 401、500、playback rejected、recording error。
5. 后端日志：看 `/respond` 有没有返回 200，是否 ASR 失败。
6. 单元测试：如果是纯业务判断错，补 `backend/tests/test_stage8_11_contracts.py`。
7. 最后才改 UI 或重构。

这样排查能避免“看起来没变，所以乱改一堆”的问题。
