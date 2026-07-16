# MoCA 8.3 Mandarin Stage 9-11 Development Checklist

## Scope

This checklist covers MoCA 8.3 Mandarin development from Stage 9 abstraction through Stage 11 orientation.

The implementation direction is:

- Use fixed task flow and fixed audio where the standard form requires it.
- Use the connected LLM only for constrained answer judgment where open language requires interpretation.
- Keep final scoring auditable with raw response, scoring source, model output when applicable, and per-item score.
- Do not let the LLM guess standard answers such as date, place, city, word lists, or multiple-choice options.

## Stage 9: Abstraction

### Current status

- Flow starts with the unscored `桔子和香蕉` practice item, then continues to the two scored standard-form items.
- Practice has at most two recordings: correct answers play the fixed confirmation; a first incorrect answer plays one fixed hint and permits one retry; a second incorrect answer plays the fixed reveal.
- Formal item 1 is `锤子和螺丝刀`.
- Formal item 2 is `火柴和台灯`.
- The backend calls the connected LLM for constrained scoring when configured.
- Local rule fallback remains available when no LLM is configured.
- Each answer records:
  - raw ASR text
  - answer type
  - correct/incorrect
  - evaluation source
  - raw LLM output when used
  - internal scoring reason
- Admin review displays scoring source and reason.
- The participant never sees formal-question correctness or score; formal results are retained only for evaluator records.

### Files touched

- `backend/app/features/ad_test/abstraction_service.py`
- `frontend/src/features/ad-test/components/moca/MocaAbstractionStage.tsx`
- `assessment-banks/moca-8.3-mandarin/assets/tts-prompts/fixed-tts-manifest.json`
- `frontend/src/features/admin/utils/adScreeningAdmin.ts`
- `backend/app/features/ad_test/moca_scoring.py`

### Remaining work

- Confirm final acceptance policy for borderline abstraction answers.
- Add a small curated answer bank for common Mandarin responses and expected labels.
- Consider adding clinician override fields for abstraction scoring.

### User decisions needed

- Should `都是用来工作的` count as correct for `锤子和螺丝刀`?
- Should `修东西用的` count as correct or too concrete?
- Should `能发光的东西` count as correct for `火柴和台灯`?

## Stage 10: Delayed Recall and MIS

### Current status

- Free recall is separated from cued recall.
- Free recall score is the only Stage 10 score contributing to MoCA total.
- MIS is stored separately.
- Category cue and multiple-choice cue flow exists.
- MIS prompt labels were aligned to the instruction PDF:
  - `腿`: `身体的一部分`
  - `棉布`: `一种纺织品`
  - `学校`: `一种建筑`
  - `西红柿`: `一种食物`
  - `白色`: `颜色`
- Main multiple-choice options are fixed.
- Alternate multiple-choice distractors were aligned where available.
- Each transcript segment records:
  - phase
  - step
  - raw text
  - evaluation source
  - raw LLM output when used
  - matched words
  - target word for cued recall
  - correctness for cued recall
- LLM prompts now use strict recall matching:
  - exact target words and explicitly configured aliases can be scored automatically
  - semantic neighbors, category names, and explanatory descriptions are not scored
  - likely ASR near-misses are marked for review instead of automatically scored
- Result payload includes `wordBreakdown` for per-word review.
- Admin review displays free recall, cued recall, MIS score, and segment audit summary.

### Files touched

- `backend/app/features/ad_test/recall_service.py`
- `frontend/src/features/ad-test/components/moca/MocaRecallStage.tsx`
- `frontend/src/features/admin/utils/adScreeningAdmin.ts`
- `backend/app/features/ad_test/moca_scoring.py`

### Remaining work

- Confirm exact audio files exist and match every fixed MIS prompt.
- Add clinician override support for ASR near-miss cases.
- Add clinician override support for recall segments flagged with `review_required`.
- Add a compact export format for MIS:
  - free recall count
  - category-cued count
  - multiple-choice-cued count
  - MIS total
  - per-word recall stage

### User decisions needed

- Should ASR near misses such as `棉不` for `棉布` be accepted automatically?
- Should synonyms like `番茄` for `西红柿` remain automatically accepted?
- Should the LLM be allowed to accept obvious homophones, or should those always require manual review?

## Stage 11: Orientation

### Current status

- Location name and city are required before starting MoCA 8.3.
- Frontend blocks MoCA start when orientation location name or city is missing.
- Backend also rejects MoCA start when orientation location name or city is missing.
- Scoring no longer depends on LLM.
- Date scoring is local and strict:
  - year
  - month
  - day
  - weekday
- Location scoring uses registration metadata:
  - `orientationLocationName`
  - `orientationLocationCity`
- Date scoring uses the date frozen into session metadata at MoCA start:
  - `orientationYear`
  - `orientationMonth`
  - `orientationDate`
  - `orientationWeekday`
- 会话初始化时冻结日期、地点名称和城市；后续预填写更新或跨午夜不会改变评分基准。
- 首答完整才跳过日期补问；三段录音均由“我说完了”手动结束，不使用固定静默倒计时。
- 地点/城市按冻结完整名称肯定匹配，不接受地点简称或区/县替代城市；疑似 ASR 部分命中转人工复核。
- ASR 空转写或服务异常保留当前段供重录，不按未作答计分。
- SSE 使用短期 ticket 与 Authorization Header；音频确认和断线恢复均幂等。
- Report details include:
  - expected value
  - raw response
  - score
  - correctness
- Admin review displays raw response and expected value for every orientation item.

### Files touched

- `backend/app/features/ad_test/orientation_service.py`
- `frontend/src/features/ad-test/pages/AdTestPage.tsx`
- `backend/app/features/ad_test/routes.py`
- `frontend/src/features/admin/utils/adScreeningAdmin.ts`
- `backend/app/features/ad_test/moca_scoring.py`

### 已确认产品决策

- 专业筛查使用会话开始时冻结的“记忆门诊 / 海南三亚”。
- 普通用户线上自测使用会话开始时冻结的“个人居所 / 海南三亚”。
- 定向题不读取实际 IP 或账号后续预填写；不因远程模式放宽地点/城市的评分规则。

## Total score and reporting

### Current status

- Stage 9, 10, and 11 are included in MoCA exact total.
- Stage 10 MIS does not contribute to the 30-point total.
- Education bonus is applied when `educationYears <= 12`, capped at 30.
- Admin report now reflects Stage 9-11 structured scoring.

### Remaining work

- Confirm education-years collection is mandatory enough for final interpretation.
- Add explicit report note when education years are missing.
- Add an admin-visible manual override pathway before final clinical export.

## Suggested next implementation order

1. Confirm Stage 9 borderline scoring policy.
2. Confirm Stage 10 near-miss ASR policy.
3. Confirm Stage 11 remote location policy.
4. Add clinician override support for Stage 9-11.
5. Run smoke test.
6. Do one full manual MoCA 8.3 pass from registration to admin report.

## 2026-07-10 三智能体协作补齐

- 产品经理智能体已拆出成熟系统优先级：先补人工复核/覆盖分、审计记录、报告一致性，再做权限、锁定、回归样例和部署治理。
- 全栈开发智能体已实现 Stage 9-11 人工覆盖分：后台可填写覆盖分与理由，后端保存 `manualScoreOverride` 与 `manualScoreOverrideHistory`，MoCA 报告总分优先读取覆盖分。
- 代码审核智能体发现的 Stage10 P1 风险已处理：多选提示不再传错参数，正常完成路径会统一计算 `free_score` 与 `mis_total`。
- Stage9 报告评分已改为优先读取运行时结构化 `task9.answers/scores/total_score`，旧 transcript 自动猜分仅作为历史数据兜底。
- 管理端教育年限加分文案已对齐后端 `<= 12 年` 规则。
- 已运行后端单元测试、前端路由测试与前端构建。后续仍建议运行 `smoke_test.ps1` 并手动验证 Stage 9-11 覆盖分、报告重建和 Stage10 完整流程。

## 2026-07-10 报告锁定第一版

- 已新增 MoCA 报告锁定/解锁能力：后台通过 `reportLock` 记录锁定状态、理由、操作者和时间，并将历史状态写入 `reportLockHistory`。
- 锁定时会生成当前 `finalReport` 快照；锁定后读取报告时优先返回已有快照，不再因只读访问自动重建 MoCA 报告。
- Stage 9-11 人工覆盖分、自动评分、阶段结果提交、字段合并和阶段完成路径会在报告锁定时拒绝改分。
- 管理端报告页新增锁定/解锁入口；锁定状态下 review 页的 Stage 9-11 覆盖分输入和保存按钮会禁用。
- 后续仍建议补：角色分级（复核员/签发医生/管理员）、报告签发电子签名、解锁二次确认、锁定后音频/原始证据追加策略。
