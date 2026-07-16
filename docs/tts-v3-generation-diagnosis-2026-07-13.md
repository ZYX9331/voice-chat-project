# 火山 TTS V3 固定素材生成诊断（2026-07-13）

## 目标

为 MoCA 8.3 第 9 题生成唯一缺失的固定素材：

- 文件：`assessment-banks/moca-8.3-mandarin/assets/tts-audio/09-abstraction-example-correct.mp3`
- 台词：`对的，它们都是水果。`
- 音色：沿用项目既有的 `zh_female_kefunvsheng_uranus_bigtts`，不得改用浏览器朗读、其他厂商或其他音色替代。

## 已验证事实

1. 使用旧控制台兼容认证（`X-Api-App-Key` 与 `X-Api-Access-Key`）可完成 V3 WebSocket 的连接与会话建立。
2. 服务端会返回该台词的句子开始、音素和分词信息，但未返回 `TTSResponse` 或 `AudioOnlyServer` 音频帧；汇总音频字节数为 0。
3. 以下客户端变量均已实际对照，均未恢复音频帧：
   - `mp3` 与 `pcm` 输出格式；
   - 是否传 `seed-tts-2.0-standard`；
   - 立即结束会话，或先等待服务端首个句子事件；
   - `TaskRequest` 的已知 JSON 结构；
   - `X-Control-Require-Usage-Tokens-Return: *` 请求头。
4. 将同一旧凭证当作新版 `X-Api-Key` 使用会被服务器拒绝（HTTP 400）；当前截图提供的新一组 App/Access 凭证按旧认证方式握手则被拒绝（HTTP 403）。
5. 预置音色与 `seed-tts-2.0` 资源匹配；故意改为不匹配资源会获得服务端明确的“资源与音色不匹配”错误。这证明资源 ID 与音色并非当前静默无音频的根因。
6. 旧版 HTTP 接口也无法作为可用来源：原资源返回“请求资源未授权”，切换到旧版默认资源则返回“请求 App ID 与授权 App ID 不匹配”。
7. 工作区保留了一个 Base64 包装的加密 API Key 文件，但该文件不能由当前 Windows 用户的 DPAPI 解开，且仓库没有对应的解密实现或密钥来源；它不能被当作当前可用 API Key。

## 结论

当前阻塞在火山账号的有效 API Key / 资源授权状态，而非前端播放、音频文件路径或浏览器自动播放策略。由于没有获得一条实际返回音频的合成结果，目标 MP3 仍未写入；这样可以避免把无声文件或错误音色提交为可用素材。

## 上线与生成前的安全配置

火山新控制台生成并确认有 `seed-tts-2.0` 使用权限的 API Key 后，只在后端环境变量中配置：

```text
TTS_WS_AUTH_MODE=api_key
TTS_V3_API_KEY=<控制台 API Key>
TTS_WS_RESOURCE_ID=seed-tts-2.0
TTS_VOICE_TYPE=zh_female_kefunvsheng_uranus_bigtts
TTS_ENCODING=mp3
TTS_SAMPLE_RATE=24000
TTS_SPEED_RATIO=0.95
```

- 不把该 Key 写入前端、Cloudflare Pages、Git、日志或本文档。
- 旧控制台的 App ID / Access Token 只在确认为旧接口凭证时使用 `x_api` 模式；不可把它们当作新控制台的 `X-Api-Key`。
- 完成配置后，先以本文件目标台词进行一次后端实测，必须确认接收到非 0 的音频字节，再运行 `backend/scripts/generate_moca_fixed_tts.py --execute --only abstraction-example-correct`。
- 生成完成后应播放核验该文件，并运行第 8–11 题契约测试；不允许用替代音频绕过缺失资产。
