# 豆包流式语音识别服务 (SAUC) API 参考

本文档来自火山引擎官方文档，记录 WebSocket 协议访问大模型流式语音识别服务 (ASR) 的鉴权、协议详情和常见问题。

## 接口地址

| 模式 | 地址 |
|------|------|
| 双向流式 | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel` |
| 流式输入 | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream` |
| 双向流式优化版 | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async` |

## 鉴权

### 旧版控制台

| Key | 说明 | Value 示例 |
|-----|------|-----------|
| X-Api-App-Key | APP ID | `123456789` |
| X-Api-Access-Key | Access Token | `your-access-key` |
| X-Api-Resource-Id | 资源 ID | `volc.seedasr.sauc.duration` |
| X-Api-Request-Id | 任务 ID (UUID) | 随机 UUID |
| X-Api-Sequence | 固定 `-1` | `-1` |

### 新版控制台

| Key | 说明 | Value 示例 |
|-----|------|-----------|
| X-Api-Key | APP Key | `123456789` |
| X-Api-Resource-Id | 资源 ID | `volc.seedasr.sauc.duration` |
| X-Api-Request-Id | 任务 ID (UUID) | 随机 UUID |
| X-Api-Sequence | 固定 `-1` | `-1` |

## Resource ID

| 模型版本 | 计费模式 | Resource ID |
|----------|----------|-------------|
| 豆包 ASR 1.0 | 小时版 | `volc.bigasr.sauc.duration` |
| 豆包 ASR 1.0 | 并发版 | `volc.bigasr.sauc.concurrent` |
| 豆包 ASR 2.0 | 小时版 | `volc.seedasr.sauc.duration` |
| 豆包 ASR 2.0 | 并发版 | `volc.seedasr.sauc.concurrent` |

## WebSocket 二进制协议

### Header 格式 (4 Bytes)

| Byte | Bit 7-4 | Bit 3-0 |
|------|---------|---------|
| 0 | Protocol version (4) | Header size (4) |
| 1 | Message type (4) | Message type specific flags (4) |
| 2 | Message serialization (4) | Message compression (4) |
| 3 | Reserved (8) | |

### Protocol version
- `0b0001` - version 1 (当前唯一版本)

### Header size
- `0b0001` - header size = 4 (1 × 4)

### Message type
- `0b0001` - Full client request (携带请求参数)
- `0b0010` - Audio only request (携带音频数据)
- `0b1001` - Full server response (识别结果)
- `0b1111` - Error message

### Message type specific flags
- `0b0000` - header 后 4 字节不是 sequence number
- `0b0001` - header 后 4 字节为正 sequence number
- `0b0010` - 最后一包（负包），header 后 4 字节不是 sequence
- `0b0011` - 最后一包（负包），header 后 4 字节为负 sequence

### Message serialization
- `0b0000` - 无序列化
- `0b0001` - JSON

### Message compression
- `0b0000` - 无压缩
- `0b0001` - Gzip

## 请求流程

### 1. 建立连接
HTTP GET 升级 WebSocket，需在 Header 中携带鉴权信息。

### 2. 发送 Full Client Request (首包)
```
| Header (4B) | Payload size (4B, 大端) | Payload (JSON, Gzip) |
```

Payload JSON 参数：

```json
{
    "user": { "uid": "用户标识" },
    "audio": {
        "format": "pcm",
        "rate": 16000,
        "bits": 16,
        "channel": 1,
        "language": "zh-CN"
    },
    "request": {
        "model_name": "bigmodel",
        "enable_itn": true,
        "enable_punc": true,
        "enable_ddc": false,
        "show_utterances": true,
        "result_type": "single",
        "end_window_size": 600
    }
}
```

### 3. 发送 Audio Only Request
```
| Header (4B) | Payload size (4B, 大端) | Payload (音频 Gzip) |
```
每包 100~200ms 音频，双向流式推荐 200ms。

### 4. 接收 Full Server Response
```
| Header (4B) | Sequence (4B, 大端) | Payload size (4B, 大端) | Payload (JSON, Gzip) |
```

响应 JSON 结构：
```json
{
    "audio_info": { "duration": 3696 },
    "result": {
        "text": "这是字节跳动，今日头条母公司。",
        "utterances": [
            {
                "definite": true,
                "end_time": 1705,
                "start_time": 0,
                "text": "这是字节跳动，",
                "words": [
                    { "text": "这", "start_time": 740, "end_time": 860 },
                    { "text": "是", "start_time": 860, "end_time": 1020 }
                ]
            }
        ]
    }
}
```

### 5. 发送最后一包
最后一包 audio only request 的 message type specific flags 设为 `0b0010` 或 `0b0011`。服务端返回 `flags == 0x03` 的最终结果。

## 关键配置参数

| 参数 | 说明 | 推荐值 |
|------|------|--------|
| `end_window_size` | 强制判停时间 (ms) | 600 |
| `result_type` | `"single"` 增量返回 / `"full"` 全量 | `"single"` |
| `enable_itn` | 文本规范化 | `true` |
| `enable_punc` | 标点 | `true` |
| `show_utterances` | 分句/分词信息 | `true` |
| `enable_nonstream` | 开启二遍识别 | `false` |
| `vad_segment_duration` | 语义切句最大静音 (ms) | 3000 |

## 错误码

| 错误码 | 含义 |
|--------|------|
| 20000000 | 成功 |
| 45000001 | 请求参数无效 |
| 45000002 | 空音频 |
| 45000081 | 等包超时 |
| 45000151 | 音频格式不正确 |
| 55000031 | 服务器繁忙 |

## 项目集成要点

当前项目 (`voice-chat-project`) 使用 SAUC 双向流式 (`bigmodel`) 模式：
- URL: `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel`
- 鉴权: `X-Api-Key` (SAUC_API_KEY 优先) 或 `X-Api-App-Key` + `X-Api-Access-Key`
- Resource ID: `volc.seedasr.sauc.duration`
- 音频格式: PCM 16kHz mono s16le
- 分包: 200ms
- 解耦收发: send_loop / recv_loop 独立 asyncio task

实现位于 `backend/app/features/audio/service.py` 的 `sauc_stream_realtime()` 函数。
