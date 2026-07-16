# 火山 TTS V3：服务器部署配置

## 鉴权与运行位置

火山 TTS 的所有凭据只能保存在后端服务器的 `backend/.env`。前端、Cloudflare Pages 构建产物、浏览器请求与日志中不得出现这些变量或其值。

项目支持两种官方 V3 鉴权方式；每个环境只选一种。

| 控制台类型 | `TTS_WS_AUTH_MODE` | 必需变量 |
| --- | --- | --- |
| 旧版控制台 | `x_api` | `TTS_APP_ID`、`TTS_ACCESS_TOKEN` |
| 新版控制台 | `api_key` | `TTS_V3_API_KEY` |

两种方式都需要 `TTS_WS_RESOURCE_ID=seed-tts-2.0`；实时 SSE 与固定音频生成均使用该资源 ID。不要把旧控制台的 Access Token 作为新版 API Key 使用。

## 音色与模型

- 预置 2.0 音色使用 `TTS_VOICE_TYPE`；请求中只传 `speaker`，不传 `model`。
- 仅克隆音色（音色 ID 以 `S_` 开头）才传 `TTS_MODEL_RESOURCE_ID`，且该变量必填，可取 `seed-tts-2.0-standard` 或 `seed-tts-2.0-expressive`。
- 生成固定题目音频时，若 Seed TTS 失败，系统不会降级到 V1，避免出现不同音色。

## 网络与上线

后端由服务器主动通过 HTTPS/WSS 访问 `openspeech.bytedance.com`；不需要向公网开放 TTS 端口，也不需要把服务器 IP 写进前端。若火山控制台另行启用了 IP 白名单，登记服务器的固定出网 IP。

发布时只在服务器 `backend/.env` 配置变量，随后重启 `voice-chat`。不得从本机整目录同步覆盖服务器 `.env`、`.secrets` 或 `backend/data/`；APP ID、API Key、Access Token 与 Secret Key 均不得写入日志。
