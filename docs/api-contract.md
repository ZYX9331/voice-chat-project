# API Contract

本文档记录当前前端与后端之间的主要接口契约。当前项目主链路使用 REST + SSE，不使用新的 WebSocket 链路。

## Auth

所有需要登录的接口通过请求头传递 token：

```http
Authorization: Bearer <token>
```

管理员接口要求当前用户 `role=admin`。筛查执行接口允许 `user`、`clinician`、`admin`：普通 `user` 仅能执行本人自测，不能访问管理员接口或其他受试者数据。

## Companion Sessions

### GET `/sessions`

返回当前登录用户的伴聊历史会话。该接口只返回 `promptMode=companion` 的会话，不包含 AD 筛查记录。

```json
{
  "items": [
    {
      "id": "sess_xxx",
      "title": "最近一次伴聊",
      "createdAt": "2026-05-04T...",
      "updatedAt": "2026-05-04T...",
      "lastPreview": "最近一条消息"
    }
  ]
}
```

### GET `/sessions/{session_id}`

返回单个伴聊会话详情。

### DELETE `/sessions/{session_id}`

删除单个伴聊会话及其关联音频。

### PATCH `/sessions/{session_id}/settings`

更新伴聊主动触发相关设置。

```json
{
  "initiativeEnabled": true,
  "initiativeMuted": false,
  "unansweredInitiativeCount": 0
}
```

## Chat

### POST `/chat/text/stream`

文本聊天 SSE 接口。

Request:

```json
{
  "text": "你好",
  "sessionId": "sess_xxx",
  "promptMode": "companion",
  "systemPromptOverride": null,
  "stage": null
}
```

SSE events:

- `start`: `{ type, sessionId, sessionTitle, transcript }`
- `delta`: `{ type, content }`
- `done`: `{ type }`
- `error`: `{ type, message }`

### POST `/chat/text/stream-tts`

文本聊天 + 分段 TTS 的可选 SSE 链路。当前主流程仍以 `/chat/text/stream` 后接 `/tts/full` 为主。

## AD Test

AD 筛查数据写入独立数据库文件 `backend/data/ad_test_store.json`，不进入伴聊历史列表。

### POST `/api/v1/ad-test/session/start`

开始一次 AD 语音筛查。`clinician` 与 `admin` 可提交受试者 ID；普通 `user` 提交的 `userId` 会被服务端忽略并强制替换为认证账号的唯一 ID。

Request:

```json
{
  "userId": "subject_001",
  "age": 72,
  "gender": "female",
  "educationYears": 9,
  "nativeLanguage": "普通话",
  "hearingVisionNote": "戴眼镜",
  "testEnvironment": "安静诊室",
  "orientationLocationName": "记忆门诊",
  "orientationLocationCity": "海南三亚",
  "consentRecording": true,
  "notes": "睡眠正常，无家属提示"
}
```

### GET `/api/v1/ad-test/operator-start-prefill`

返回当前认证账号的测试环境、定向题地点名称与所在城市预填写值。值按账号保存，不写入患者 `latestMetadata`；首次使用时，专业筛查账号默认为“安静诊室 / 记忆门诊 / 海南三亚”，普通用户自测默认为“线上自测 / 个人居所 / 海南三亚”。

Response:

```json
{
  "ok": true,
  "sessionId": "sess_xxx",
  "title": "AD 筛查 · subject_001",
  "patientId": "subject_001"
}
```

### GET `/api/v1/ad-test/patients`

返回当前登录操作员可见的受试者列表。

### GET `/api/v1/ad-test/patient/{patient_id}`

返回单个受试者概要及其筛查 session 列表。

### GET `/api/v1/ad-test/patient/{patient_id}/sessions`

返回单个受试者的筛查 session 列表。

### GET `/api/v1/ad-test/session/{session_id}`

返回单次筛查完整记录，包括消息、点击记录、音频记录和结构化结果。

### GET `/api/v1/ad-test/session/{session_id}/report`

返回或生成单次筛查的 fallback 报告。

### GET `/api/v1/ad-test/stage3/snapshot`

返回当前筛查会话的 Stage 3 注意与工作记忆题目快照及作答状态。

Response:

```json
{
  "ok": true,
  "sessionId": "sess_xxx",
  "snapshot": {
    "digitSpanTrials": [],
    "vigilanceTask": {},
    "serialSevensTask": {}
  },
  "responses": {
    "digit_spans": [],
    "vigilance": null,
    "serial_sevens": null
  }
}
```

### POST `/api/v1/ad-test/click`

保存 Stage 3 点击题作答。

Request examples:

```json
{
  "clicked": "digit_span:forward_digits:2,4,8,1,5",
  "stage": 3
}
```

```json
{
  "clicked": "vigilance:2,6,7,12,14",
  "stage": 3
}
```

```json
{
  "clicked": "serial7:53,46,39,32,25",
  "stage": 3
}
```

Response:

```json
{
  "ok": true,
  "sessionId": "sess_xxx"
}
```

### POST `/api/v1/ad-test/stage/complete`

标记指定筛查阶段完成，并保存阶段状态。

Request:

```json
{
  "stage": 3,
  "sessionId": "sess_xxx"
}
```

Response:

```json
{
  "ok": true,
  "sessionId": "sess_xxx"
}
```

### POST `/api/v1/ad-test/result`

保存指定阶段的结构化评分结果；Stage 3 会同步保存注意与工作记忆作答。

### POST `/api/v1/ad-test/audio`

普通录音落盘接口。请求体为 `FormData`：

- `audio`: `Blob`
- `stage`: `number`

### POST `/api/v1/ad-test/audio/stream`

AD 筛查录音的 ASR + Stage prompt + 模型流式回复接口。请求体为 `FormData`：

- `audio`: `Blob`
- `stage`: `number`

SSE events:

- `start`: `{ type, sessionId, sessionTitle, transcript, stage }`
- `delta`: `{ type, content }`
- `done`: `{ type, stage }`
- `error`: `{ type, message }`

## Admin

### GET `/admin/sessions`

返回伴聊会话管理列表，只包含 `promptMode=companion`。

### GET `/admin/ad-test/patients`

管理员查看 AD 筛查受试者列表。可选 query：

- `operator_user_id`: 只看某个操作员创建的受试者。

### GET `/admin/ad-test/sessions`

管理员查看 AD 筛查 session 列表。可选 query：

- `operator_user_id`: 只看某个操作员创建的筛查。

### GET `/admin/ad-test/sessions/{session_id}`

管理员查看单个 AD 筛查 session 详情。

### GET `/admin/ad-test/sessions/{session_id}/report`

管理员生成或查看单个 AD 筛查 fallback 报告，可用于前端下载 JSON 报告。

### DELETE `/admin/ad-test/sessions/{session_id}`

管理员删除单个 AD 筛查 session。

## Research Export

### GET `/research/export/materials.zip`

导出伴聊材料包。当前导出只包含 `prompt_mode=companion` 的研究语音材料，排除 AD 筛查和诊断记录。
