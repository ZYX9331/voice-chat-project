# 上线后开发规范整改计划

## 目标与边界

本计划落实根目录 `AGENTS.md` 的“开发与路演部署约定”，仅覆盖本地代码、配置、文档与测试。不得访问、修改或同步腾讯云上的 `backend/data/`、`backend/.env`、`.secrets/`；不得发布 Cloudflare Pages。

每一项改动完成后都必须满足对应的验收标准。若任一标准失败，停止后续发布动作并回到该项修复。

## 1. API 直连与 Nginx

### 改动

- 在 Vite 开发代理和 Nginx 正则中同时维护全部后端一级 API 前缀。
- 补齐 `companion` 和 `companion-audio`。
- 生产构建通过 `VITE_API_BASE` 直连腾讯云 HTTPS，不得回退 Pages Function、ngrok 或临时 Tunnel。

### 验收标准

- Vite 与 Nginx 的前缀集合覆盖相同的后端路由。
- 后端路由使用的 `/companion/proactive` 与 `/companion-audio/...` 均会被代理。
- 前端生产构建只包含受信任的腾讯云 HTTPS/WSS 地址，不包含 ngrok、trycloudflare、sslip.io 或 nip.io。
- Pages 部署不包含 Functions bundle。

## 2. Git 保护与运行边界

### 改动

- 删除 `frontend/functions/[[path]].ts`，忽略 `frontend/.wrangler/`。
- 扩展忽略规则，保护任意位置的 `.secrets/`、SQLite 数据库和运行时敏感数据。
- 保留评测题库中的受控音频资源，不使用全局音频扩展名忽略规则。

### 验收标准

- `git check-ignore` 确认 `.env`、`.secrets/`、SQLite、`backend/data/`、`.wrangler/` 均被忽略。
- `git ls-files` 不包含运行时数据库、患者数据、密钥目录、构建产物或 Wrangler 状态。
- 仓库不包含 Pages Function 源文件，也不混入 Wrangler 状态。

## 3. 本机启动与文档

### 改动

- 后端正式本机入口统一为 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --env-file .env`。
- Vite 默认仅监听本机，不开放所有网卡或所有 Host。
- 清理 README、前端 README 与验证文档中关于 `main:app`、`0.0.0.0`、ngrok 和双公网地址的过期说明。
- 不新增任何覆盖服务器数据目录的同步脚本。

### 验收标准

- 所有开发文档和本机启动脚本使用规范入口与回环地址。
- 静态扫描不再在可执行脚本或当前开发文档中建议 ngrok、`0.0.0.0`、`uvicorn main:app`。
- 运行脚本明确标注 Windows 本机用途；Ubuntu 只使用 systemd 与 `.venv`。

## 4. 外部能力与生产认证

### 改动

- `/health` 只返回能力状态，不返回本机或服务器文件系统路径。
- 健康状态覆盖聊天模型、AUC、SAUC 和 TTS，并在前端启动后作为功能可用性依据。
- 生产环境缺少 `AUTH_SECRET` 时拒绝启动；开发环境才允许明确标记的开发默认值。

### 验收标准

- 未配置外部能力时，对应前端操作被禁用并显示可理解的提示。
- `has_*` 能力字段与后端实际依赖一致。
- 生产模式下空 `AUTH_SECRET` 会在启动前失败，且不输出任何密钥值。

## 5. 依赖与质量门禁

### 改动

- 将后端运行依赖锁定为可复现版本，并记录生成方式。
- 修复全部 ESLint error；不通过 `--fix` 自动改写无关代码。
- 修正现有 `git diff --check` 空白错误。
- 让后端轻量单元测试可通过项目本地虚拟环境执行。

### 验收标准

- `npm.cmd run lint` 零 error。
- `npm.cmd run build` 成功。
- `npm.cmd run test:sketch-canvas` 全部通过。
- `backend` 本地虚拟环境可运行 `python -m unittest discover -s tests`。
- `git diff --check` 无输出。

## 6. 最终验证与服务器交接

本机完成后只记录待服务器验证命令，不在本次整改中执行：

```bash
sudo systemctl is-active voice-chat
curl -sS http://127.0.0.1:8001/health
curl -fsS https://110.40.192.156/health
sudo nginx -t
sudo journalctl -u voice-chat -n 50 --no-pager
sudo systemctl is-enabled cloudflared-quick-http2
sudo systemctl is-active cloudflared-quick-http2
```

Cloudflare Pages 发布只允许静态文件，Wrangler 应显示没有 Functions 路由。`cloudflared-quick-http2` 应保持 `disabled` 和 `inactive`。
