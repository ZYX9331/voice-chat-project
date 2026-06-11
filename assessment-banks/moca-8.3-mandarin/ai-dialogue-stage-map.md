# MoCA-8.3-Mandarin AI Dialogue Stage Map

This file records which stages actually need AI dialogue, which only need fixed TTS, and what prompt scope each stage should use.

## Decision Map

| Stage | Task | Runtime choice | AI dialogue level | Prompt strategy |
| --- | --- | --- | --- | --- |
| 1 | 交替连线 | UI + fixed TTS | none | 不走自由对话；如果误入模型，只回一句中性流程语。 |
| 2 | 复制图形 | UI + fixed TTS | none | 不走自由对话；不点评画得对不对。 |
| 3 | 画钟 | UI + fixed TTS | none | 不走自由对话；不透露时间或布局答案。 |
| 4 | 命名 | image + fixed TTS | limited | 不评分，只允许极短流程衔接语。 |
| 5 | 即时记忆 | fixed TTS word list | limited | 只允许开放式回忆追问，不给线索。 |
| 6 | 注意 | multi-step fixed TTS | limited | 只做流程衔接，不解释答案。 |
| 7 | 句子复述 | multi-step fixed TTS | limited | 不拆句，不提示关键词，不评价。 |
| 8 | 词语流畅性 | timed voice response | limited | 作答中不打断，结束后只允许简短收尾。 |
| 9 | 抽象 | fixed TTS pair prompts | limited | 只可重述“它们有什么共同点”，不能提示类别。 |
| 10 | 延迟回忆 | fixed TTS open recall | required | 允许一轮无提示追问，如“还记得别的吗？”。 |
| 11 | 定向力 | fixed TTS + AI follow-up | required | 必须按日期完整性和地点字段做多轮追问，并输出隐藏 JSON。 |

## Required System Injection

Stage `11` requires runtime-injected facts:

- `correct_year`
- `correct_month`
- `correct_date`
- `correct_weekday`
- `location_name`
- `location_city`

Recommended intake fields:

- `orientationLocationName`
- `orientationLocationCity`

## Output Contract

All AI-assisted stages must stay compatible with the global three-section system prompt contract:

- `patient_facing`
- `system_facing`
- `report_facing`

Only `patient_facing` may be spoken to the participant.
