# 密码保护升级执行方案（已实现，部署配置待设置，2026-07-11）

> 网络部署说明已于 2026-07-17 被根目录 `AGENTS.md` 取代。当前 Pages 仅托管静态前端，所有业务请求直连腾讯云；不得按本文历史段落恢复 Pages Function。

## 1. 决策结论

密码不采用可逆“加密”保存；采用不可逆的、带独立随机盐的 **Argon2id 密码哈希** 保存。浏览器不自行对密码做加密，注册与登录请求只通过 HTTPS 传输。

原因是：前端加密所需的密钥或加密结果会暴露给浏览器，不能替代 TLS；可逆加密的密码在密钥泄露后能够还原。密码校验只需要验证输入是否匹配，因此应保存不可逆哈希。

本方案以 OWASP 当前建议的 Argon2id 最低参数为基线：`memory_cost=19456 KiB`、`time_cost=2`、`parallelism=1`。上线前须在腾讯云正式实例实测，目标是单次哈希耗时小于 1 秒且不影响正常并发登录。

参考：[OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。

## 2. 当前状态与风险

当前服务端不保存明文密码：`backend/app/features/auth/storage.py` 使用 PBKDF2-HMAC-SHA256、每个账户独立盐和 100,000 次迭代；确认密码仅在前端比对，不会提交。

待改进项：

- 100,000 次 PBKDF2 迭代低于当前 OWASP 对 PBKDF2-HMAC-SHA256 的 600,000 次建议。
- 新注册密码仅要求最少 6 位，强度不足。
- 访问令牌目前保存在浏览器 `localStorage`，这是独立于密码哈希的会话安全问题，应另行升级为 HttpOnly Cookie。
- 登录接口当前没有明确的限速策略。

## 3. 本批次执行范围（已实现）

### 3.1 密码存储

1. 在 `backend/requirements.txt` 引入并锁定 `argon2-cffi`。
2. 新建 `backend/app/features/auth/passwords.py`，只负责：
   - 生成 Argon2id 哈希；
   - 验证 Argon2id 哈希；
   - 验证旧 PBKDF2-HMAC-SHA256 哈希；
   - 判断旧哈希是否需要升级。
3. 新注册账号直接保存 Argon2id 的 PHC 格式哈希：
   - `passwordAlgorithm: "argon2id"`
   - `passwordHash: "$argon2id$..."`
   - 不再单独保存 Argon2id 的盐和参数；PHC 字符串已包含它们。
4. 既有账号保持可登录：首次成功登录时先验证原 PBKDF2 哈希，验证成功后立刻改写为 Argon2id 哈希，再签发原有登录令牌。
5. 不做离线批量迁移，不重置既有用户密码，不把密码或密码哈希写入应用日志、接口响应、前端状态或文档。

### 3.2 Pepper（额外保护）

新增服务端密钥 `PASSWORD_PEPPER`：

- 生产环境必须通过服务器 `.env` 或 Secret 注入，不能写入源码、Git、Cloudflare Pages 或前端构建产物。
- 密钥使用至少 32 字节的高随机值；只在服务器内存中用于哈希输入的 HMAC 预处理。
- 新的 Argon2id 哈希使用 `HMAC-SHA-256(密码, PASSWORD_PEPPER)` 作为哈希输入。数据库即使泄露，攻击者仍缺少 Pepper。
- 开发和测试环境使用独立的固定测试值；生产环境缺失时，应用应拒绝启动。
- Pepper 遗失或怀疑泄露时，不能静默替换，必须按密码重置流程处理受影响账号。

### 3.3 密码规则与注册体验

1. 新注册和后续密码重置要求 6–128 个字符。
2. 不强制“大写/小写/数字/符号”组合规则，以密码短语为优先；允许 Unicode 字符。
3. 不再对密码执行 `.strip()` 或大小写转换，输入什么密码就验证什么密码。
4. 保留已实现的“确认密码”字段：只在浏览器中比较，两次不一致不发起注册请求，也不传给后端。
5. 现有短密码账户可继续登录；本批次不强制改密，避免影响已有使用者。

### 3.4 传输与接口保护

1. 正式环境只接受 `https://voxsense.pages.dev` 的访问；不允许将后端 IP、HTTP 登录入口或开发端口暴露给用户。
2. 在 Nginx/Cloudflare 启用并验证 HTTPS 重定向和 HSTS；本机 `localhost` 的 HTTP 仅用于开发。
3. 登录失败统一返回“账号或密码错误”，不泄露“用户名是否存在”。
4. 为 `/auth/login` 和 `/auth/register` 增加限速：同一 IP 与同一用户名组合在 15 分钟内最多 5 次失败；超过后返回 429 和统一提示。限速键必须在可信反向代理配置后读取真实客户端 IP，不能直接信任任意 `X-Forwarded-For`。

## 4. 数据格式与兼容策略

旧格式保留读取兼容：

```json
{
  "passwordHash": "<PBKDF2 hex>",
  "salt": "<legacy salt>",
  "iterations": 100000
}
```

新格式：

```json
{
  "passwordAlgorithm": "argon2id",
  "passwordHash": "$argon2id$..."
}
```

服务端根据 `passwordAlgorithm` 分支验证；缺失该字段的一律按旧 PBKDF2 格式处理。完成升级后删除该账户不再需要的旧 `salt` 和 `iterations` 字段。

## 5. 低风险发布与回滚

1. 先在本机备份并使用独立测试用户验证，不读取、不提交或输出真实 `users.json`、`.env`、患者数据。
2. 先发布“可同时读取 PBKDF2 与 Argon2id、但暂不迁移”的兼容版本；确认依赖、环境变量和登录稳定。
3. 备份线上用户存储后，开启一次性迁移开关，允许新注册使用 Argon2id，并在旧用户成功登录时懒迁移。
4. 迁移期间保留双格式读取能力。若出现问题，回退到仍具备双格式读取能力的兼容版本；不得回退到完全不识别 Argon2id 的旧版本。
5. 持续观察登录成功率、429 数量、哈希耗时和应用错误日志，不记录任何密码内容。

## 6. 测试与验收

### 自动测试

1. 新注册用户的存储记录为 Argon2id，且不包含明文密码。
2. Argon2id 正确密码可登录，错误密码被拒绝。
3. 旧 PBKDF2 测试用户能登录，首次成功登录后自动迁移为 Argon2id。
4. 旧 PBKDF2 错误密码不会触发迁移。
5. `PASSWORD_PEPPER` 在生产环境缺失时应用拒绝启动；开发/测试使用独立测试密钥。
6. 密码前后空格、Unicode 字符、长度边界按规则验证。
7. 注册密码不一致时前端不调用注册 API。
8. 限速阈值后返回 429；成功登录或限速窗口结束后按设计恢复。

### 人工验收

1. `https://voxsense.pages.dev` 登录和注册全过程无 HTTP 混合内容或证书告警。
2. 普通用户、筛查人员、管理员既有账号都可正常登录并按角色进入对应页面。
3. 同一旧账号迁移前后，患者记录、筛查记录和账号角色均不变化。
4. 浏览器开发者工具、网络响应和服务器日志中均不出现明文密码或 `PASSWORD_PEPPER`。

## 7. 本批次不做、但建议后续安排

- 将当前存于 `localStorage` 的访问令牌迁移为 `Secure`、`HttpOnly`、`SameSite` Cookie，并同时设计 CSRF 防护；这会影响现有 Bearer Header、SSE 和 WebSocket 认证，需要独立设计和回归测试。
- Stage 8–11 的 SSE/REST 目前仍以查询串传递访问令牌；上线前应改为短期 SSE ticket 或 Cookie 认证，并确认 Nginx、Cloudflare 与应用日志不会记录凭据。
- 接入经过批准的泄露密码库检查和安全的“忘记密码”身份核验流程。
- 对管理账号增加多因素认证。

## 8. 不变边界

- 不修改既有 API path、SSE 事件名或 `STORE_LOCK` 的边界。
- 不把服务器 `.env`、`PASSWORD_PEPPER`、用户存储文件或患者数据提交到 Git、发布到 Pages 或输出到日志。
- 不将后端地址硬编码进前端；生产环境继续经 Pages Function 的同源代理访问。

## 9. 部署配置待办

代码已实现，但上线前必须由服务器维护者在正式后端环境中设置以下变量（只写入服务器 `.env` 或受控 Secret，不提交仓库）：

| 变量 | 是否必需 | 用途与缺失行为 |
| --- | --- | --- |
| `APP_ENV` | 生产必需 | 正式环境必须显式设置为 `production`；未设置时按生产模式处理，避免开发默认值被误用于线上。 |
| `PASSWORD_PEPPER` | 生产必需 | Argon2id 密码保护的额外服务端密钥；生产缺失时后端拒绝启动。 |
| `AUTH_RATE_LIMIT_WINDOW_SEC` | 可选 | 登录/注册失败计数窗口，默认 900 秒。 |
| `AUTH_RATE_LIMIT_MAX_FAILURES` | 可选 | 窗口内允许失败次数，默认 5 次。 |
| `TRUSTED_PROXY_IPS` | 按部署需要 | 可信 Nginx/Cloudflare 转发来源 IP；未设置时不信任 `X-Forwarded-For`。 |
