# VoxSense Pages 正式环境稳定与性能优化方案

状态：**第一阶段候选已完成本地实现与构建，待独立审查，尚未发布**

日期：2026-07-18

第一阶段候选已纳入 dirty 发布、`preconnect` 生命周期和小样本 P95 三项审查意见；
当前只形成 Git 候选内容，未执行 Cloudflare Preview 或生产发布。

## 1. 决策结论

正式使用入口保持不变：

```text
https://voxsense.pages.dev
```

本方案不将用户重定向到腾讯云 IP，不恢复 Pages Function，不启动 Quick
Tunnel，也不让患者数据经过 Cloudflare。

目标架构保持为：

```text
浏览器
  ├─ HTTPS -> Cloudflare Pages
  │            仅提供 HTML、CSS、JavaScript、Logo 等静态前端文件
  │
  └─ HTTPS/WSS/SSE -> https://110.40.192.156
                       腾讯云 Nginx 443
                         └─ FastAPI 127.0.0.1:8001
                              ├─ 登录与患者数据
                              ├─ 题目结果保存
                              ├─ ASR、LLM、TTS
                              └─ 题库图片、音频和导出
```

优化只发生在以下四个位置：

1. 让 Pages 的带哈希静态资源在浏览器中长期缓存。
2. 根据用户进入“专业入口”的明确意图，提前加载做题页面代码。
3. 提前建立腾讯云 HTTPS 和题目结果 WebSocket 连接。
4. 只预热即将使用的少量题目资源，缩短首题和题间等待。

## 2. 不可变更的安全与稳定边界

以下规则是本方案的硬约束：

- 用户始终从 `https://voxsense.pages.dev` 进入，页面地址不跳转到 IP。
- Cloudflare Pages 只托管静态文件，不得出现 Functions bundle。
- 普通 API、WebSocket、SSE、音频和下载继续由浏览器直连腾讯云 HTTPS。
- 不缓存登录响应、患者信息、筛查记录、录音、报告、令牌或任何个体数据。
- 题目结果必须收到腾讯云服务器的保存确认后才能切换到下一题。
- WebSocket 不可用时继续使用当前 HTTP 回退，不允许保存静默失败。
- 不恢复 ngrok、`trycloudflare.com`、`sslip.io` 或 `nip.io`。
- 不批量预加载全部音频，避免浏览器媒体缓存淘汰和语音开头丢失。
- 本机代码仍是唯一代码源，线上紧急修改不得成为长期分叉。
- 正式部署必须来自可复现的干净 Git 提交，并绑定该提交、构建产物清单和 Cloudflare
  Deployment ID。不得把 dirty 工作区标记为可回滚版本。

## 3. 当前基线

### 3.1 2026-07-17 本机网络实测

下表为单次命令行请求的诊断结果，不等同于浏览器 Core Web Vitals，也不作为
最终验收成绩：

| 请求 | 本次耗时 | 原始文件大小 |
| --- | ---: | ---: |
| Pages 首页 HTML | 约 0.82 秒 | 1.8 KB |
| Pages 主 JavaScript | 约 1.70 秒 | 261 KB |
| Pages 主 CSS | 约 0.90 秒 | 113 KB |
| Pages 做题页异步 JavaScript | 约 1.35 秒 | 113 KB |
| 腾讯云 `/health` | 约 0.17 秒 | 90 B |

浏览器会接收 Pages 提供的 Brotli/Gzip 压缩版本，因此表中的文件大小主要用于
比较构建产物，不代表实际传输字节数。

### 3.2 已确认的等待来源

- `AdTestPage` 已做路由拆包，但目前登录成功后才开始下载做题页代码。
- Pages 当前对静态资源返回
  `Cache-Control: public, max-age=0, must-revalidate`，重复访问仍需发起校验请求。
- `AdTestPage.tsx` 对 MoCA 第一题保留了 1000 ms 的提示语音启动延迟，后续普通
  题目保留 500 ms。
- 音频播放管线还包含约 200 ms 的录音设备释放等待，这是为避免杂音、闷音和开头
  丢失而设置的保护，不能直接删除。
- 绘图结果 WebSocket 目前在绘图题组件挂载后才预热，可以更早建立。
- 腾讯云当前 `ad_test_store` 体积很小，后端健康请求也较快，现阶段没有证据表明
  后端计算是“进入第一题”的主要瓶颈。
- “当前网络较慢”提示读取的是浏览器 `navigator.connection.effectiveType`，
  它不是本项目接口的实时测速结果，不能单独作为性能结论。

### 3.3 当前发布可追溯性基线

2026-07-17 检查本机仓库时，`git status` 中同时存在已跟踪和未跟踪的前后端源码、
生产配置及部署文件改动，并非只有构建产物发生变化。`frontend/dist/` 已被
`.gitignore` 忽略，因此当前 dirty 状态不能归因于 `dist/`。

当前工作区不满足正式发布门禁。下一次正式发布前必须：

1. 审查当前改动，明确本次发布范围。
2. 将应上线的源码、锁文件和不含密钥的生产配置提交到 Git。
3. 保持 `.env`、患者数据、密钥和运行时文件在 Git 之外。
4. 确认工作区干净后，从该提交的独立 release worktree 构建，不得用参数绕过
   dirty 检查。

另外，Wrangler 当前未固定在 `frontend/package.json` 和锁文件中。实施本方案时应将
预览验证通过的 Wrangler 精确版本加入开发依赖，并通过本地锁定版本发布，避免同一
Git 提交因 CLI 自动升级产生不同部署行为。

## 4. 目标指标

所有指标都要在路演现场实际网络和目标设备上重复测试，不能只在开发电脑上通过。

| 场景 | 目标 |
| --- | --- |
| 冷启动打开 Pages 到登录入口可操作 | P95 不超过 2.5 秒 |
| 已缓存后再次打开到登录入口可操作 | P95 不超过 1.2 秒 |
| 登录接口成功到筛查开始表单可操作 | P95 不超过 0.6 秒 |
| 点击“开始测试”到第一题界面出现 | P95 不超过 0.6 秒 |
| 第一题界面出现到提示音开始 | P95 不超过 0.8 秒 |
| 绘图题点击保存到下一题出现 | P95 不超过 0.8 秒 |
| 数据可靠性 | 0 次未确认切题，0 次重复保存，0 次患者记录丢失 |
| 部署链路 | 0 个 Pages Function，0 个 Tunnel 请求 |

如果现场网络无法达到绝对时间目标，则至少要求相同设备、相同网络下，相比当前正式版：

- 登录到做题表单时间降低 30% 以上。
- 开始测试到首题提示音时间降低 30% 以上。
- 暖启动静态资源请求数和重新传输字节数明显下降。

### 4.1 测量规范

- P50/P90/P95、最大值和失败率必须使用同一设备、同一浏览器版本和同一网络环境采集。
- 3 轮只用于功能冒烟，不计算百分位数。
- 20 轮只能用于发现趋势和明显回归，不得据此批准发布、触发性能回滚或决定是否采用
  400 ms 音频延迟。
- 正式验收每个独立组至少 50 轮；时间允许时采用 100 轮。50 轮仍属于实用下限，
  所以必须同时报告 P50、P90、P95、最大值和失败率，不能只报告 P95。
- 百分位统一使用 nearest-rank 方法，并保留去标识化的原始毫秒样本，避免不同工具
  的插值算法产生不一致结论。
- 冷启动轮次需要使用全新浏览器上下文或清空该站点缓存。
- 暖启动轮次保留浏览器缓存，但每轮从正式入口重新进入。
- 冷启动和暖启动数据分别统计，不得混在同一组。
- 比较优化前后版本时，应在同一时段交替测试两个版本，避免把临时网络波动误判为
  代码收益。
- 记录 Navigation、主 JS/CSS、`AdTestPage` 异步包、登录、会话启动、首题资源和
  结果保存的开始/结束时间。
- 性能记录只能包含阶段名、资源类型、状态码和毫秒数，不记录患者 ID、用户名、
  令牌、回答文本、录音内容或报告内容。
- 第一阶段优先使用 Chrome DevTools Network/Performance 采集，不引入第三方
  RUM、统计 SDK 或新的外部数据接收端。

## 5. 第一阶段：低风险优化

第一阶段不改变业务协议、不改变患者数据路径，也不调整音频时序。

### 5.1 只缓存带哈希的 Pages 构建资源

新增：

```text
frontend/public/_headers
```

建议内容：

```text
/assets/*
  Cache-Control: public, max-age=31556952, immutable
```

原因：

- Vite 生成的 `/assets/index-xxxx.js`、`/assets/AdTestPage-xxxx.js` 和 CSS 文件名
  包含内容哈希，文件内容变化后文件名也会变化。
- 仅对该目录设置长期缓存，不会把 `index.html` 固定在旧版本。
- `index.html` 继续使用 Pages 默认的 `max-age=0, must-revalidate`，保证新部署能够
  引用新的哈希文件。
- `/images/*`、`/logo.svg` 等当前没有内容哈希，第一阶段不设置 `immutable`。

禁止使用：

```text
/*
  Cache-Control: public, max-age=31556952, immutable
```

该配置会缓存 SPA 入口 HTML，存在发布后继续加载旧资源映射的风险。

### 5.2 从 HTML 提前建立腾讯云 TLS 连接

在 `frontend/index.html` 的 `<head>` 中加入：

```html
<link rel="preconnect" href="https://110.40.192.156" crossorigin />
```

作用：

- 页面挂载后现有 `BackendCapabilitiesProvider` 会很快请求腾讯云 `/health`，
  预连接有机会减少该请求的首次 TCP/TLS 握手等待。
- 如果同一连接仍然可复用，稍后的登录请求也可能受益。
- 后续 `/health`、登录和业务请求继续保持原有跨域规则。
- 不发送患者数据，不创建业务会话，不改变 API 地址。

保留 `BackendCapabilitiesProvider` 当前的并行 `/health` 检查。预连接只把握手提前，
不使用额外业务接口替代它。

边界：

- `preconnect` 是浏览器资源提示，不是连接保活或性能保证。浏览器通常会关闭约
  10 秒内未使用的预连接，具体行为仍由浏览器实现决定。
- 本项目的 `/health` 很可能会快速消费该连接，但用户较晚提交登录时，不保证登录
  请求仍能复用同一条连接。
- 不得为了维持预连接而新增轮询、空请求或未登录心跳。

验收时在 Chrome Network 中启用 Connection ID，并结合 Timing 检查：

1. `/health` 是否省去了独立的 TCP/TLS 建连时间。
2. 登录请求是否复用了既有连接。
3. 加入 `preconnect` 后是否挤占 Pages 主 JS/CSS 等关键资源。

若正式样本中看不到可重复收益，或反而延迟首页关键资源，则移除该提示，不把理论
收益写入最终成绩。

### 5.3 按用户意图预加载做题页代码

保持现有路由拆包，不把筛查页重新合并进首页主包。

建议把：

```ts
const AdTestPage = lazy(() => import("@features/ad-test/pages/AdTestPage"));
```

调整为复用同一个加载函数：

```ts
const loadAdTestPage = () => import("@features/ad-test/pages/AdTestPage");
const AdTestPage = lazy(loadAdTestPage);
```

用户点击“专业入口”时执行一次：

```ts
void loadAdTestPage();
```

效果：

- 下载发生在用户输入账号密码期间。
- 登录成功后通常可以直接渲染筛查开始页，不再等待约 1 个异步包的网络往返。
- 用户选择“陪伴入口”时不下载筛查包。
- 动态 `import()` 自带模块缓存，多次调用不会重复执行模块。

不得在首页同时预加载筛查页、管理页和陪伴页，避免低速网络上的资源竞争。

### 5.4 更早预热题目结果 WebSocket

当前绘图题在组件挂载后调用 `warmAdTestStageResultTransport()`。

建议在已登录且进入筛查开始页时就调用同一方法：

- 每个标签页只保留一个连接。
- 继续使用现有 20 秒心跳。
- 令牌只通过 WebSocket `start` 消息发送，不放入 URL。
- 连接失败不弹阻断错误，保存时仍走 HTTP 回退。
- 切题仍等待 `saved` 确认。

这项优化主要消除第一道绘图题保存时遇到“WebSocket 仍在握手，改走 HTTP”的概率。

### 5.5 第一阶段验收

本地必须通过：

```powershell
cd C:\Users\ZYX\project\voice-chat-project\frontend
npm.cmd run test:sketch-canvas
npm.cmd run build
```

还要新增或扩展静态测试，验证：

- `AdTestPage` 仍是动态导入，路由拆包没有失效。
- 只有选择专业入口才触发筛查模块预加载。
- `dist/_headers` 存在。
- `/assets/*` 使用长期缓存规则。
- HTML 没有 `immutable` 缓存规则。
- HTML 只包含一个指向腾讯云 HTTPS 的 `preconnect`，且未新增保活请求。
- 生产构建中的 API、WSS、SSE 地址仍是腾讯云 HTTPS。
- `frontend/functions/` 中没有可部署的 Function 文件。

Pages 预览部署还要按第 4.1 节记录 Connection ID 和 Timing。静态测试、正式样本及
预览业务流程全部通过后，才允许发布到生产分支。

## 6. 第二阶段：首题与题间资源预热

第二阶段要在第一阶段上线并取得真实时序后再实施。

### 6.1 只预热第一题必需资源

在筛查信息确认页显示期间，后台准备：

- 第一题背景 SVG。
- 第一题固定提示音频。
- 绘图导出所需的同一背景数据。

约束：

- 同一种资源只发起一个请求。
- 离开筛查页时取消未完成的预热请求。
- 失败时静默回退到当前按需加载，不阻止开始测试。
- 不预热患者数据、历史记录、报告或录音。
- 不一次性预热 11 题全部音频。

### 6.2 采用“一题在用、一题候选”的上限

进入某一题后，只允许预热下一题的少量固定资源：

- 最多 2 个音频对象。
- 最多 2 个图片对象。
- 总预热字节和对象数量设置明确上限。
- `saveData` 开启时关闭下一题预热。
- 不仅依赖 `effectiveType` 判断，因为部分设备会把正常网络误报为 3G。

这与当前“禁止批量音频预热”的保护规则不冲突。

### 6.3 缩短第一题固定延迟

当前值：

```ts
MOCA_STAGE1_AUDIO_DELAY_MS = 1000;
MOCA_STAGE_AUDIO_DELAY_MS = 500;
```

建议先把第一题候选值设为 400 ms，而不是直接设为 0。

开始播放必须同时满足：

1. 第一题页面和画布已经挂载。
2. 固定音频至少达到可播放状态。
3. 录音设备和旧音频管线已经释放。
4. 浏览器音频权限已经解锁，或能够给出明确的手动授权提示。

若 400 ms 在目标平板或现场设备出现吞字、闷音、双重播放或画面未稳定，则恢复
1000 ms。可靠播放优先于少量视觉等待。

400 ms 是否可用不能仅由耗时 P95 决定。它必须同时通过足量样本的性能比较和连续
播放可靠性检查；任意一次可复现的提示音缺头、重复、闷音或画布未就绪都应拒绝该
候选值。

### 6.4 第二阶段验收

需要至少完成：

- Windows Chrome 冷启动和暖启动各 3 轮完整功能冒烟。
- 路演平板或实际展示设备冷启动和暖启动各 3 轮完整功能冒烟。
- 目标设备冷启动和暖启动各采集至少 50 轮正式性能数据，并报告
  P50/P90/P95、最大值和失败率。
- 1000 ms 基线与 400 ms 候选按交替顺序各完成至少 50 次第一题启动，避免测试顺序、
  缓存和网络波动造成偏差。
- 400 ms 候选连续 50 次不得出现提示音缺头、杂音、闷音、重复播放或画布未就绪；
  出现任意一次可复现故障即恢复 1000 ms。
- 第一至第三题完整作答和保存至少 10 轮。
- 第一题提示音开头无缺字、无杂音、无重复播放。
- 绘图背景能显示，导出 SVG/JSON 后背景和笔迹均完整。
- WebSocket 主路径和 HTTP 回退路径各验证一次。
- 保存失败时停留原题并可重试，不得提前切题。

## 7. 第三阶段：只有数据证明需要时再做

以下项目暂不作为路演前的默认改动：

### 7.1 拆分主 CSS

当前主 CSS 约 113 KB。可以把筛查、陪伴和管理页样式移动到各自懒加载模块中，
减少登录页首屏 CSS，但改动面较大，需要完整视觉回归。

### 7.2 优化大型 SVG

`frontend/public/images/stage2/cookie-theft.svg` 约 294 KB。只有确认它出现在关键路径
后才进行 SVGO 或重新导出，并必须做像素级视觉对比，避免题目内容发生变化。

### 7.3 缓存腾讯云公开题库资源

题库图片和固定提示音不包含患者数据，可以考虑短期浏览器缓存。但当前 URL 文件名
未全部带内容哈希，因此不应直接设置一年 `immutable`。

可选方案：

- 题库资源冻结期间使用 `Cache-Control: public, max-age=86400`。
- 后续给资源 URL 增加内容版本，再改为长期缓存。
- 动态 API、录音、患者附件和报告始终保持不可公共缓存。

这项需要单独检查音频 Range 请求、CORS 和更新后的资源失效策略。

## 8. 明确不采用的方案

| 方案 | 不采用原因 |
| --- | --- |
| Pages 跳转到腾讯云 IP | 地址栏会变成 IP，不满足固定正式入口要求 |
| Pages Function 代理全部 API | 增加一跳，并让业务数据重新经过 Cloudflare |
| Quick Tunnel | 地址随机、生命周期不稳定，不属于正式链路 |
| Service Worker 离线缓存 | 容易缓存旧入口和旧业务代码，路演前回滚复杂 |
| Cache Everything | 可能缓存 SPA HTML、错误页或不应缓存的响应 |
| 缓存患者 API | 存在隐私、串号和旧数据风险 |
| 未确认就切题 | 网络失败时会造成记录丢失或前后端状态不一致 |
| 一次性预加载全部音频 | 会占用带宽和解码内存，已有音频缓存淘汰风险 |
| 为测速恢复 Tunnel | 会掩盖正式 HTTPS、CORS 或 Nginx 故障 |

## 9. 发布与回滚流程

### 9.1 发布前

1. 只实现已经审查批准的阶段。
2. 记录当前生产环境的 Deployment ID、唯一部署 URL、对应 Git 提交和产物清单摘要，
   作为发布前已知可用回滚点。不能只记录 `https://voxsense.pages.dev`，因为它会随
   新发布改变指向。若旧部署无法核实 Git 提交或产物清单，应明确标记为“未知”，
   保留其 Deployment ID 作为精确产物回滚点，不得猜测或补填提交信息。
3. 审查所有改动，将本次应上线的源码、`package-lock.json`、`frontend/.env.production`
   和部署配置提交到 Git。生产配置只能包含公开地址和非敏感开关，不得包含密钥。
4. 将预览验证通过的 Wrangler 精确版本固定在 `devDependencies` 和锁文件中。
5. 在项目根目录执行以下阻断式检查：

```powershell
$dirty = @(git status --porcelain --untracked-files=all)
if ($LASTEXITCODE -ne 0) {
  throw "无法读取 Git 状态，拒绝发布。"
}
if ($dirty.Count -gt 0) {
  $dirty
  throw "工作区包含未提交源码或配置，拒绝发布。"
}

$releaseCommit = (git rev-parse HEAD).Trim()
if (-not $releaseCommit) {
  throw "无法确定发布提交，拒绝发布。"
}
```

`frontend/dist/` 和 `node_modules/` 等已忽略产物不会导致上述检查失败；未跟踪的
源码和生产配置会阻止发布，这正是预期行为。不得改用 `--commit-dirty=true` 绕过
该门禁。

6. 从该提交创建独立、干净的 release worktree。正式构建不得直接使用日常开发目录，
   因为被 Git 忽略的 `.env.local` 或其他本机文件仍可能影响 Vite 构建：

```powershell
$releaseRoot = Join-Path $env:TEMP "voxsense-release-$($releaseCommit.Substring(0, 12))"
if (Test-Path -LiteralPath $releaseRoot) {
  throw "Release worktree 已存在，请先确认旧发布记录和目录状态。"
}

git worktree add --detach $releaseRoot $releaseCommit
if ($LASTEXITCODE -ne 0) {
  throw "无法创建 release worktree，拒绝发布。"
}

Set-Location (Join-Path $releaseRoot "frontend")

$releaseDirty = @(git status --porcelain --untracked-files=all)
if ($releaseDirty.Count -gt 0) {
  $releaseDirty
  throw "Release worktree 不干净，拒绝发布。"
}
if (Test-Path -LiteralPath ".env.local") {
  throw "Release worktree 出现本机 .env.local，拒绝发布。"
}
```

7. 在 release worktree 的 `frontend` 目录使用锁文件安装依赖，运行前端完整相关测试
   和生产构建：

```powershell
npm.cmd ci
npm.cmd run test:sketch-canvas
npm.cmd run build
```

8. 构建后再次执行 release worktree 的 Git dirty 检查。若构建过程修改了源码、
   锁文件或生产配置，
   立即停止发布。
9. 检查 `dist/_headers`、生产环境变量和构建产物：
   - 不含 `trycloudflare`、ngrok、`sslip.io` 或 `nip.io`。
   - API、WSS 和 SSE 地址仍指向腾讯云 HTTPS。
   - 没有 Pages Function 文件或 Functions bundle。
10. 为候选 `dist` 生成稳定的 SHA-256 文件清单：

```powershell
$distRoot = (Resolve-Path -LiteralPath dist).Path
$manifestPath = Join-Path $env:TEMP "voxsense-dist-$($releaseCommit.Substring(0, 12)).sha256"

Get-ChildItem -LiteralPath $distRoot -Recurse -File |
  Sort-Object FullName |
  ForEach-Object {
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $relativePath = $_.FullName.Substring($distRoot.Length + 1).Replace('\', '/')
    "$hash  $relativePath"
  } |
  Set-Content -LiteralPath $manifestPath -Encoding Ascii

$distManifestSha256 = (
  Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256
).Hash.ToLowerInvariant()

"release_commit=$releaseCommit"
"manifest_file=$manifestPath"
"manifest_sha256=$distManifestSha256"
```

发布记录需要保存 `release_commit`、清单摘要、Node/npm/Wrangler 版本、部署时间和
Deployment ID，但不提交 `dist` 本身。

### 9.2 预览验证

先发布 Cloudflare Pages 预览部署，验证：

```text
首页 -> 专业入口 -> 登录 -> 填写筛查信息 -> 开始测试
-> 第一至第三题绘图 -> 保存 -> ASR/LLM -> Stage 8-11 SSE -> 报告与导出
```

Network 面板必须确认：

- HTML 仍会重新验证。
- `/assets/*` 返回长期 `immutable` 缓存。
- API 请求直接发送到 `https://110.40.192.156`。
- WebSocket 发送到 `wss://110.40.192.156`。
- 没有 `/functions/`、`trycloudflare.com` 或同源 API 代理请求。
- `/health` 和登录请求的 Connection ID、Timing 与 `preconnect` 结论一致。

预览和生产必须复用第 9.1 节生成的同一份 `dist`。预览验证后重新计算文件清单；
如果摘要与 `$distManifestSha256` 不一致，说明候选产物已发生变化，必须停止并从干净
提交重新构建。

### 9.3 生产发布

只从第 9.1 节创建的 release worktree 的 `frontend` 目录执行：

```powershell
.\node_modules\.bin\wrangler.cmd pages deploy dist `
  --project-name voxsense `
  --branch main `
  --commit-hash $releaseCommit
```

正式命令不得包含 `--commit-dirty=true`。`--commit-hash` 只负责附加部署元数据，不能
替代第 9.1 节的 clean-tree 检查。

发布成功后分别检查：

```powershell
curl.exe -I https://voxsense.pages.dev/
curl.exe -I https://voxsense.pages.dev/assets/<当前哈希文件>
curl.exe -f https://110.40.192.156/health
```

同时记录 Wrangler 返回的唯一部署 URL，并通过 Pages 部署列表或控制台记录
Deployment ID，核对其 `commit_hash` 等于 `$releaseCommit`、`commit_dirty` 为
`false`。随后在 release worktree 中重新计算文件清单摘要，确认发布期间 `dist`
未改变。发布记录完成前保留该 worktree；清理 worktree 不得影响日常开发目录。

不能使用 `https://voxsense.pages.dev/health` 判断后端状态。

### 9.4 回滚触发条件

出现以下任一情况立即回滚：

- Pages 首屏无法加载或出现旧 HTML 引用不存在资源。
- 登录、患者列表或题目资源出现新的 CORS 错误。
- 第一题提示音缺字、重复、闷音或无法播放。
- 绘图保存出现重复记录、错误切题或导出背景缺失。
- Wrangler 显示 Functions bundle。
- 在相同设备、网络和每组至少 50 轮的正式样本中，生产 P90 或 P95 相比基线恶化
  20% 以上。
- 400 ms 候选出现任意一次可复现的提示音缺头、杂音、闷音、重复播放或画布未就绪。

回滚方式：

1. 优先在 Cloudflare Pages 使用第 9.1 节记录的旧 Deployment ID 回滚，恢复当时
   的确切静态产物，而不是立即重新构建。
2. 若无法直接回滚旧 Deployment，则在独立的干净 Git worktree 中检出已知可用提交，
   使用锁定依赖重建，并核对其产物清单后发布。不得重置当前含用户改动的工作区。
3. 若问题来自 `_headers`，在新提交中移除相关规则后重新发布。
4. 若问题来自第一题延迟，恢复 1000 ms。
5. 若问题来自资源预热，关闭预热并保留当前按需加载。
6. 回滚后重新验证 Pages 首页、腾讯云 `/health` 和一轮完整筛查，并记录实际恢复的
   Deployment ID。

## 10. 风险清单

| 风险 | 级别 | 控制方式 |
| --- | --- | --- |
| 长期缓存导致旧代码 | 中 | 只缓存带内容哈希的 `/assets/*`，不缓存 HTML |
| 预加载抢占登录请求带宽 | 低 | 只在选择专业入口后加载一个筛查包 |
| 音频预热导致内存或解码竞争 | 中 | 最多一题在用、一题候选，禁止全量预热 |
| WebSocket 被中途关闭 | 低 | 保留 HTTP 回退和服务器确认 |
| 过度缩短延迟造成提示音缺头 | 高 | 保留管线释放，400 ms 仅作为候选并可一键回退 |
| 题库资源缓存后更新不及时 | 中 | 未版本化资源只允许短 TTL，发布前冻结题库 |
| 性能日志泄露患者信息 | 高 | 只记录阶段名和毫秒数，不记录 ID、令牌、文本或录音 |
| Pages Function 意外恢复 | 高 | 静态测试、Wrangler 输出和线上 Network 三重检查 |
| dirty 发布导致回滚点失真 | 高 | clean-tree 阻断、显式 commit hash、产物清单和 Deployment ID |
| 被忽略的本机环境文件改变生产构建 | 高 | 从指定 Git SHA 的独立 release worktree 构建 |
| Wrangler 自动升级改变部署行为 | 中 | 精确固定开发依赖并直接调用本地 Wrangler |
| 预连接在登录前已被关闭 | 低 | 以 Connection ID 和 Timing 实测，不新增保活请求 |
| 小样本 P95 被单次异常主导 | 中 | 正式组至少 50 轮，并同时报告 P50/P90/P95、最大值和失败率 |

## 11. 预计收益

基于当前单次诊断结果，第一阶段预计：

- 登录成功到筛查开始页减少约 0.8 至 1.4 秒等待。
- 重复打开页面时减少静态资源重新校验和传输，暖启动改善最明显。
- 若 Network 验证连接确实复用，腾讯云首次 `/health` 或登录请求可减少一次临时建立
  连接的等待。
- 第一题保存更大概率直接使用已就绪 WebSocket。

第二阶段预计再减少：

- 开始测试到第一题提示音约 0.5 至 0.7 秒。
- 题目图片和固定音频首次显示时的等待。

这些是工程估算，不作为承诺值。最终结果只以现场设备上满足样本门槛的
P50/P90/P95、最大值、失败率和原始去标识化记录为准。

## 12. 审查选项

请按以下项目批准或退回：

- [ ] 批准第一阶段全部低风险优化。
- [ ] 批准第二阶段的单题资源预热。
- [ ] 批准把第一题候选延迟从 1000 ms 调整为 400 ms。
- [ ] 批准第三阶段短期缓存腾讯云公开题库资源。
- [ ] 认可第 4 节性能与可靠性目标。
- [ ] 认可正式性能组至少 50 轮和 400 ms 候选的独立可靠性门禁。
- [ ] 认可第 8 节明确不采用的方案。
- [ ] 认可 clean-tree、固定 Wrangler、产物清单和 Deployment ID 发布门禁。
- [ ] 要求修改后再次审查，当前不实施。

推荐结论：

- **建议批准第一阶段；`preconnect` 只在实测有重复收益时保留。**
- **建议在目标平板验证后批准第二阶段。**
- **暂缓主 CSS 重构、Service Worker 和腾讯云题库长期缓存。**
- **当前工作区尚未满足正式发布门禁，实施前需先形成干净发布提交并固定 Wrangler。**

## 13. 参考资料

- [Cloudflare Pages 自定义响应头](https://developers.cloudflare.com/pages/configuration/headers/)
- [Cloudflare Pages 静态文件缓存与服务行为](https://developers.cloudflare.com/pages/configuration/serving-pages/)
- [Cloudflare Cache-Control 行为](https://developers.cloudflare.com/cache/concepts/cache-control/)
- [Cloudflare Wrangler Pages 命令](https://developers.cloudflare.com/workers/wrangler/commands/pages/)
- [Cloudflare Pages Deployment API](https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/methods/create/)
- [web.dev：preconnect 与 dns-prefetch](https://web.dev/articles/preconnect-and-dns-prefetch)
- [Vite 动态导入与代码拆分](https://vite.dev/guide/features)
