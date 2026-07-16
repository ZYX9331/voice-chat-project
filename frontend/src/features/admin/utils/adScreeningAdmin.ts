import type { AdminAdSessionDetail } from "@features/admin/api/adminApi";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import { getMocaDrawingTask } from "@features/ad-test/components/moca/mocaTaskConfig";
import { buildSketchSvg } from "@features/ad-test/components/moca/sketchUtils";
import type { TestStage } from "@features/ad-test/types/adTest";

export const AD_STAGE_LIST = [1, 2, 3, 4, 5, 6, 7] as const;
export const MOCA_STAGE_LIST = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export const STAGE_QUESTIONS: Record<number, string> = {
  1: "\u65e5\u5e38\u5bf9\u8bdd\uff1a\u81ea\u7136\u8868\u8fbe\u3001\u627e\u8bcd\u548c\u4fe1\u606f\u5bc6\u5ea6",
  2: "\u770b\u56fe\u8bf4\u8bdd\uff1a\u63cf\u8ff0\u56fe\u7247\u5185\u5bb9\u4e0e\u4e8b\u4ef6\u903b\u8f91",
  3: "\u6ce8\u610f/\u5de5\u4f5c\u8bb0\u5fc6\uff1a\u6570\u5b57\u6b63\u80cc\u3001\u8b66\u89c9\u6027\u3001\u8fde\u7eed\u51cf 7",
  4: "\u7269\u54c1\u547d\u540d\uff1a\u4f9d\u6b21\u8bf4\u51fa\u7269\u54c1\u540d\u79f0",
  5: "\u5ef6\u8fdf\u56de\u5fc6\uff1a\u56de\u60f3\u524d\u9762\u51fa\u73b0\u7684\u56fe\u7247\u4e0e\u7269\u54c1",
  6: "\u8bed\u4e49\u6d41\u7545\u6027\uff1a1 \u5206\u949f\u5185\u5c3d\u91cf\u591a\u8bf4\u52a8\u7269\u540d\u79f0",
  7: "\u590d\u8ff0\u4efb\u52a1\uff1a\u6309\u96be\u5ea6\u5b8c\u6210\u4e09\u53e5\u590d\u8ff0",
};

export const MOCA_STAGE_QUESTIONS: Record<number, string> = {
  1: "MoCA 8.3\uff1a\u4ea4\u66ff\u8fde\u7ebf",
  2: "MoCA 8.3\uff1a\u590d\u5236\u5e8a\u56fe",
  3: "MoCA 8.3\uff1a\u753b\u949f\uff0810:05\uff09",
  4: "MoCA 8.3\uff1a\u547d\u540d",
  5: "MoCA 8.3\uff1a\u8bb0\u5fc6",
  6: "MoCA 8.3\uff1a\u6ce8\u610f",
  7: "MoCA 8.3\uff1a\u590d\u8ff0\u53e5\u5b50",
  8: "MoCA 8.3\uff1a\u8bcd\u8bed\u6d41\u7545\u6027",
  9: "MoCA 8.3\uff1a\u62bd\u8c61\u601d\u7ef4",
  10: "MoCA 8.3\uff1a\u5ef6\u8fdf\u56de\u5fc6",
  11: "MoCA 8.3\uff1a\u5b9a\u5411",
};

type StageChatRecord = {
  role: string;
  text: string;
  createdAt?: string;
};

export type StageConversationTurn = {
  userText: string;
  userAudioUrl?: string;
  userLabel?: string;
  historicalTranscriptOnly?: boolean;
  assistantText: string;
  assistantAudioUrl?: string;
  createdAt?: string;
};

export type MocaStageCriterion = {
  label: string;
  passed: boolean;
  detail?: string;
  tone?: "positive" | "negative" | "neutral";
};

export type MocaStageEvaluation = {
  summary: string;
  criteria: MocaStageCriterion[];
};

export type MocaManualScoreOverride = {
  originalScore: number;
  overrideScore: number;
  reason: string;
  updatedAt?: string;
  operatorUserId?: string;
  operatorUsername?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readAttemptText(value: unknown) {
  const attempts = Array.isArray(value) ? value : [];
  return attempts
    .map((item) => {
      const row = asRecord(item) || {};
      const text = String(row.text || "").trim();
      const type = String(row.answer_type || "").trim();
      const source = String(row.evaluation_source || "").trim();
      const reason = String(row.scoring_reason || "").trim();
      if (!text && !type) return "";
      const tags = [type, source].filter(Boolean).join(" / ");
      const main = tags ? `${text || "未作答"}（${tags}）` : text;
      return reason ? `${main}；理由：${reason}` : main;
    })
    .filter(Boolean)
    .join(" / ");
}

export function isMocaBattery(detail: AdminAdSessionDetail | null) {
  return detail?.metadata?.testBattery === "moca-8.3-mandarin";
}

export function getStageList(detail: AdminAdSessionDetail | null): number[] {
  return isMocaBattery(detail) ? [...MOCA_STAGE_LIST] : [...AD_STAGE_LIST];
}

export function getStageQuestion(detail: AdminAdSessionDetail | null, stage: number) {
  if (isMocaBattery(detail)) {
    return MOCA_STAGE_QUESTIONS[stage] || "-";
  }
  return STAGE_QUESTIONS[stage] || "-";
}

export function getStageLlmReportText(detail: AdminAdSessionDetail | null, stage: number) {
  const result = getStageResult(detail, stage);
  const llmReport = result?.llmReport;
  if (typeof llmReport !== "string") return "";
  return llmReport.trim();
}

export function getStageQuestionDisplay(detail: AdminAdSessionDetail | null, stage: number) {
  const llmReport = getStageLlmReportText(detail, stage);
  if (llmReport) return llmReport;
  return getStageQuestion(detail, stage);
}

export function getStageResult(detail: AdminAdSessionDetail | null, stage: number) {
  const stageKey = String(stage);
  const trackA = asRecord(detail?.results?.trackA?.[stageKey]);
  const trackB = asRecord(detail?.results?.trackB?.[stageKey]);
  const entry = trackA || trackB;
  return asRecord(entry?.result);
}

export function getMocaStageManualOverride(
  detail: AdminAdSessionDetail | null,
  stage: number
): MocaManualScoreOverride | null {
  const result = getStageResult(detail, stage);
  const override = asRecord(result?.manualScoreOverride);
  const originalScore = override?.originalScore;
  const overrideScore = override?.overrideScore;
  if (typeof originalScore !== "number" || typeof overrideScore !== "number") return null;
  return {
    originalScore,
    overrideScore,
    reason: String(override?.reason || ""),
    updatedAt: typeof override?.updatedAt === "string" ? override.updatedAt : undefined,
    operatorUserId:
      typeof override?.operatorUserId === "string" ? override.operatorUserId : undefined,
    operatorUsername:
      typeof override?.operatorUsername === "string" ? override.operatorUsername : undefined,
  };
}

export function getMocaStageScore(detail: AdminAdSessionDetail | null, stage: number) {
  const result = getStageResult(detail, stage);
  const manualOverride = getMocaStageManualOverride(detail, stage);
  const rawScore = result?.score;
  const rawMaxScore = result?.maxScore;
  const defaultMaxScoreByStage: Record<number, number> = {
    1: 1,
    2: 1,
    3: 3,
    4: 3,
    5: 0,
    6: 6,
    7: 2,
    8: 1,
    9: 2,
    10: 5,
    11: 6,
  };
  return {
    score: manualOverride?.overrideScore ?? (typeof rawScore === "number" ? rawScore : 0),
    maxScore:
      typeof rawMaxScore === "number" ? rawMaxScore : (defaultMaxScoreByStage[stage] ?? 1),
  };
}

export function getMocaStageDrawingUrl(detail: AdminAdSessionDetail | null, stage: number) {
  const result = getStageResult(detail, stage);
  if (result?.responseKind !== "drawing") return null;
  const drawing = asRecord(result.drawingArtifact);
  const svgContent = typeof drawing?.svgContent === "string" ? drawing.svgContent.trim() : "";
  if (svgContent.startsWith("data:image/svg+xml")) return svgContent;
  if (svgContent) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent)}`;
  }
  const width = Number(drawing?.width || 0);
  const height = Number(drawing?.height || 0);
  const strokes = Array.isArray(drawing?.strokes) ? drawing.strokes : [];
  if (width <= 0 || height <= 0 || strokes.length === 0) return null;
  const rebuiltSvg = buildSketchSvg(width, height, strokes);
  if (!rebuiltSvg.trim()) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rebuiltSvg)}`;
}

export function getMocaStageReferenceImageUrl(
  detail: AdminAdSessionDetail | null,
  stage: number
) {
  if (!isMocaBattery(detail)) return null;
  const task = getMocaDrawingTask(stage as TestStage);
  if (!task?.backgroundAssetPath) return null;
  return getAssessmentBankAssetUrl("moca-8.3-mandarin", task.backgroundAssetPath);
}

export function getMocaStageEvaluation(
  detail: AdminAdSessionDetail | null,
  stage: number
): MocaStageEvaluation | null {
  if (!isMocaBattery(detail)) return null;
  const result = getStageResult(detail, stage);
  const scoring = asRecord(result?.scoring);
  if (!result) return null;

  if (stage === 1) {
    if (!scoring) return null;
    const sequence = Array.isArray(scoring.sequence)
      ? (scoring.sequence as unknown[]).map((item) => String(item)).join(" -> ")
      : "";
    const criteria: MocaStageCriterion[] = [
      {
        label: "是否按 1→一→2→二→3→三→4→四→5 的顺序触发节点",
        passed: Boolean(scoring.sequenceIsExact),
        detail: sequence ? `实际顺序：${sequence}` : undefined,
      },
      {
        label: "圆外连线是否做到没有交叉",
        passed: !scoring.hasCrossing,
      },
      {
        label: "是否没有回到起点重复连线",
        passed: !scoring.returnedToStart,
      },
    ];
    return {
      summary:
        typeof result.score === "number" && typeof result.maxScore === "number"
          ? `本题得分 ${result.score}/${result.maxScore}。满足全部标准才给 1 分。`
          : "本题已完成自动评分。",
      criteria,
    };
  }

  if (stage === 2) {
    if (!scoring) return null;
    const criteriaMap = asRecord(scoring.criteria) || {};
    const criteria: MocaStageCriterion[] = [
      {
        label: "整体是否看起来是立体床架，而不是平面线条",
        passed: Boolean(criteriaMap.is3D),
      },
      {
        label: "关键边框是否基本齐全",
        passed: Boolean(criteriaMap.allEdgesPresent),
      },
      {
        label: "线段是否基本连通，允许少量小断点",
        passed: Boolean(criteriaMap.connectedOrSmallGap),
      },
      {
        label: "是否没有明显多余线条干扰结构",
        passed: Boolean(criteriaMap.noExtraLines),
      },
      {
        label: "整体比例和平行关系是否基本合理",
        passed: Boolean(criteriaMap.parallelAndProportionate),
      },
    ];
    const failedCount = criteria.filter((item) => !item.passed).length;
    return {
      summary:
        typeof result.score === "number" && typeof result.maxScore === "number"
          ? failedCount === 0
            ? `本题得分 ${result.score}/${result.maxScore}。关键结构条件都满足。`
            : `本题得分 ${result.score}/${result.maxScore}。有 ${failedCount} 条关键结构标准未满足。`
          : "本题已完成自动评分。",
      criteria,
    };
  }

  if (stage === 3) {
    if (!scoring) return null;
    const minuteHandAngle =
      typeof scoring?.hands === "object" && scoring.hands && !Array.isArray(scoring.hands)
        ? asRecord(scoring.hands)?.minuteHandAngle
        : undefined;
    const hourHandAngle =
      typeof scoring?.hands === "object" && scoring.hands && !Array.isArray(scoring.hands)
        ? asRecord(scoring.hands)?.hourHandAngle
        : undefined;
    const criteria: MocaStageCriterion[] = [
      {
        label: "钟表轮廓是否完整且接近圆形",
        passed: Number(scoring.outlineScore || 0) > 0,
      },
      {
        label: "数字数量和分布是否基本正确",
        passed: Number(scoring.numbersScore || 0) > 0,
      },
      {
        label: "指针时间是否接近 10:05，且长短关系合理",
        passed: Number(scoring.handsScore || 0) > 0,
        detail:
          typeof minuteHandAngle === "number" && typeof hourHandAngle === "number"
            ? `检测到分针角度 ${minuteHandAngle}°，时针角度 ${hourHandAngle}°`
            : undefined,
      },
    ];
    return {
      summary:
        typeof result.score === "number" && typeof result.maxScore === "number"
          ? `本题得分 ${result.score}/${result.maxScore}。钟表按轮廓、数字、指针三项分别计分。`
          : "本题已完成自动评分。",
      criteria,
    };
  }

  if (stage === 4) {
    const items = Array.isArray(result.items) ? result.items : [];
    const criteria = items.map((item, index) => {
      const row = asRecord(item) || {};
      return {
        label: `图片 ${index + 1}：${String(row.target || "-")}`,
        passed: Boolean(row.isCorrect),
        detail: `回答：${String(row.transcript || "未作答")}`,
      };
    });
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 3}。三张动物图片各计 1 分。`,
      criteria,
    };
  }

  if (stage === 5) {
    const rounds = Array.isArray(result.rounds) ? result.rounds : [];
    const criteria = rounds.map((item, index) => {
      const row = asRecord(item) || {};
      const words = Array.isArray(row.recalledWords)
        ? (row.recalledWords as unknown[]).map((value) => String(value)).join("、")
        : "";
      return {
        label: `第 ${index + 1} 轮即时回忆`,
        passed: true,
        detail: words ? `回忆到：${words}` : "未识别到有效词语",
      };
    });
    return {
      summary: "本题只记录学习表现，不计入 MoCA 30 分总分。",
      criteria,
    };
  }

  if (stage === 6) {
    const digitSpan = asRecord(result.digitSpan) || {};
    const forward = asRecord(digitSpan.forward) || {};
    const backward = asRecord(digitSpan.backward) || {};
    const vigilance = asRecord(result.vigilance) || {};
    const serialSevens = asRecord(result.serialSevens) || {};
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 6}。由数字广度、警觉性、连续减 7 组成。`,
      criteria: [
        {
          label: "正序数字广度",
          passed: Boolean(forward.isCorrect),
          detail: `作答：${
            Array.isArray(forward.answered) && forward.answered.length > 0
              ? (forward.answered as unknown[]).join(" ")
              : "未作答"
          }`,
        },
        {
          label: "逆序数字广度",
          passed: Boolean(backward.isCorrect),
          detail: `作答：${
            Array.isArray(backward.answered) && backward.answered.length > 0
              ? (backward.answered as unknown[]).join(" ")
              : "未作答"
          }`,
        },
        {
          label: "警觉性",
          passed: Number(vigilance.score || 0) > 0,
          detail: `命中 ${String(vigilance.hitCount ?? 0)}，漏点 ${String(vigilance.missCount ?? 0)}，误点 ${String(vigilance.falsePositiveCount ?? 0)}`,
        },
        {
          label: "连续减 7",
          passed: Number(serialSevens.score || 0) > 0,
          detail: `正确步数 ${String(serialSevens.correctCount ?? 0)} / 5`,
        },
      ],
    };
  }

  if (stage === 7) {
    const items = Array.isArray(result.items) ? result.items : [];
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 2}。两句都要求逐字准确复述。`,
      criteria: items.map((item, index) => {
        const row = asRecord(item) || {};
        return {
          label: `句子 ${index + 1}`,
          passed: Boolean(row.isCorrect),
          detail: `回答：${String(row.transcript || "未作答")}`,
        };
      }),
    };
  }

  if (stage === 8) {
    const wordResults = Array.isArray(result.wordResults) ? result.wordResults : [];
    const stableTranscripts = Array.isArray(result.transcripts)
      ? (result.transcripts as unknown[])
          .map((item) => String(item).trim())
          .filter(Boolean)
      : [];
    const wordCriteria: MocaStageCriterion[] = wordResults
      .map((item, index): MocaStageCriterion | null => {
        const row = asRecord(item) || {};
        const word = String(row.word || "").trim();
        if (!word) return null;
        const isVegetable = Boolean(row.is_vegetable);
        const source = String(row.source || "").trim();
        const canonical = String(row.canonical || "").trim();
        const isUnresolved = source === "unresolved";
        const sourceLabel =
          source === "local" ? "本地词库确认" : source === "llm" ? "LLM 判定" : "待确认";
        return {
          label: word,
          passed: isVegetable,
          tone: isVegetable ? "positive" : isUnresolved ? "neutral" : "negative",
          detail: isVegetable
            ? `转写词 ${index + 1} · ${sourceLabel}${
                canonical && canonical !== word ? ` · 规范名：${canonical}` : ""
              }`
            : `转写词 ${index + 1} · ${sourceLabel}${
                isUnresolved ? "，未计入蔬菜数量" : "，不是蔬菜"
              }`,
        };
      })
      .filter((item): item is MocaStageCriterion => item !== null);
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 1}。60 秒内说出 11 个及以上不同蔬菜记 1 分。`,
      criteria: [
        {
          label: "有效蔬菜数量达到 11 个",
          passed: Number(result.validCount || 0) >= 11,
          detail: `有效 ${String(result.validCount ?? 0)} 个；重复 ${String(result.repetitionCount ?? 0)} 个`,
        },
        ...(wordCriteria.length > 0
          ? wordCriteria
          : [
              {
                label: "稳定转写",
                passed: stableTranscripts.length > 0,
                tone: "neutral" as const,
                detail: stableTranscripts.join("、") || "未收到可用于判定的稳定转写",
              },
            ]),
      ],
    };
  }

  if (stage === 9) {
    const items = Array.isArray(result.items) ? result.items : [];
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 2}。按标准试卷两道正式题计分。`,
      criteria: items.map((item, index) => {
          const row = asRecord(item) || {};
          const attemptText = readAttemptText(row.attempts) || String(row.transcript || "").trim();
          return {
            label: `正式题 ${index + 1}：${String(row.label || "-")}`,
            passed: Boolean(row.isCorrect),
            detail: `回答：${attemptText || "未作答"}`,
          };
        }),
    };
  }

  if (stage === 10) {
    const wordBreakdown = Array.isArray(result.wordBreakdown) ? result.wordBreakdown : [];
    const mis = asRecord(result.mis);
    const freeScore = typeof result.freeScore === "number" ? result.freeScore : Number(result.score || 0);
    const misTotal = typeof mis?.misTotal === "number" ? mis.misTotal : 0;
    const recalledWords = Array.isArray(result.recalledWords)
      ? (result.recalledWords as unknown[]).map((item) => String(item))
      : [];
    const missingWords = Array.isArray(result.missingWords)
      ? (result.missingWords as unknown[]).map((item) => String(item))
      : [];
    if (wordBreakdown.length > 0) {
      const transcriptEntries = Array.isArray(result.transcriptEntries)
        ? result.transcriptEntries
        : [];
      const stageLabelMap: Record<string, string> = {
        free_recall: "自由回忆",
        category_cued: "类别提示后",
        multiple_choice_cued: "多选提示后",
        not_recalled: "未回忆",
      };
      const criteria = wordBreakdown.map((item) => {
        const row = asRecord(item) || {};
        const recallStage = String(row.recallStage || "not_recalled");
        return {
          label: String(row.target || "-"),
          passed: Number(row.mocaScore || 0) > 0,
          detail: `${stageLabelMap[recallStage] || recallStage}；MoCA ${String(row.mocaScore ?? 0)} 分；MIS ${String(row.misScore ?? 0)} 分${
            row.usedAlternateCue ? "；使用备用提示" : ""
          }`,
        };
      });
      const auditDetail = transcriptEntries
        .map((item) => {
          const row = asRecord(item) || {};
          const text = String(row.text || "").trim();
          if (!text) return "";
          const source = String(row.evaluation_source || "").trim();
          const matched = Array.isArray(row.matched_words)
            ? (row.matched_words as unknown[]).map((word) => String(word)).join("、")
            : "";
          const target = String(row.target_word || "").trim();
          const correct =
            typeof row.is_correct === "boolean" ? (row.is_correct ? "正确" : "未命中") : "";
          const review = row.review_required
            ? `需复核：${String(row.review_reason || "原因未说明")}`
            : "";
          return `${String(row.step || "-")}：${text}（${[matched || target, correct, source, review].filter(Boolean).join(" / ")}）`;
        })
        .filter(Boolean)
        .join("；");
      if (auditDetail) {
        criteria.push({
          label: "分段识别与判定审计",
          passed: true,
          detail: auditDetail,
        });
      }
      return {
        summary: `MoCA 自由回忆 ${freeScore}/5；MIS ${misTotal}/15（MIS 不并入 /30）。`,
        criteria,
      };
    }
    return {
      summary: `MoCA 自由回忆 ${freeScore}/5；MIS ${misTotal}/15（MIS 不并入 /30）。`,
      criteria: [
        {
          label: "成功自由回忆的词语",
          passed: recalledWords.length > 0,
          detail: recalledWords.join("、") || "无",
        },
        {
          label: "未回忆出的词语",
          passed: missingWords.length === 0,
          detail: missingWords.join("、") || "无",
        },
      ],
    };
  }

  if (stage === 11) {
    const details = asRecord(result.details) || {};
    const order: Array<[string, string]> = [
      ["year", "年份"],
      ["month", "月份"],
      ["date", "日期"],
      ["weekday", "星期"],
      ["locationName", "地点名称"],
      ["city", "城市"],
    ];
    return {
      summary: `本题得分 ${result.score ?? 0}/${result.maxScore ?? 6}。日期和地点六项各计 1 分。`,
      criteria: order.map(([key, label]) => {
        const row = asRecord(details[key]) || {};
        const expected = row.expected == null ? "-" : String(row.expected);
        const rawAnswer = row.rawResponse ?? row.answered;
        const answered = rawAnswer == null ? "未记录" : String(rawAnswer);
        return {
          label,
          passed: Boolean(row.isCorrect),
          detail: `作答：${answered}；标准：${expected}`,
        };
      }),
    };
  }

  return null;
}

export function getStage3Breakdown(detail: AdminAdSessionDetail | null) {
  const result = getStageResult(detail, 3);
  return [
    {
      category: "数字广度",
      correct:
        typeof result?.digit_span_score === "number" ? result.digit_span_score : 0,
      total:
        typeof result?.digit_span_total === "number" ? result.digit_span_total : 0,
    },
    {
      category: "警觉性",
      correct:
        typeof result?.vigilance_score === "number" ? result.vigilance_score : 0,
      total: 1,
    },
    {
      category: "连续减7",
      correct:
        typeof result?.serial_sevens_score === "number"
          ? result.serial_sevens_score
          : 0,
      total:
        typeof result?.serial_sevens_total === "number"
          ? result.serial_sevens_total
          : 3,
    },
  ];
}

export function getStage3TrialDetails(
  detail: AdminAdSessionDetail | null,
  key: "digit_span_trials"
) {
  const result = getStageResult(detail, 3);
  const items = result?.[key];
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item));
}

export function getStage3Vigilance(detail: AdminAdSessionDetail | null) {
  const result = getStageResult(detail, 3);
  return asRecord(result?.vigilance_task);
}

export function getStage3SerialSevens(detail: AdminAdSessionDetail | null) {
  const result = getStageResult(detail, 3);
  return asRecord(result?.serial_sevens);
}

export function groupAudioUploadsByStage(detail: AdminAdSessionDetail | null) {
  const map = new Map<number, NonNullable<AdminAdSessionDetail["audioUploads"]>>();
  for (const item of detail?.audioUploads || []) {
    const stage = Number(item.stage || 0);
    if (!stage) continue;
    const list = map.get(stage) || [];
    list.push(item);
    map.set(stage, list);
  }
  return map;
}

export function groupStageChats(detail: AdminAdSessionDetail | null) {
  const map = new Map<number, StageChatRecord[]>();
  const messages = detail?.messages || [];
  const uploads = detail?.audioUploads || [];
  const stageByMessageId = new Map<string, number>();

  for (const upload of uploads) {
    if (!upload.messageId || !upload.stage) continue;
    stageByMessageId.set(upload.messageId, Number(upload.stage));
  }

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role !== "user" || !msg.id) continue;
    const stage = stageByMessageId.get(msg.id);
    if (!stage) continue;
    const list = map.get(stage) || [];
    list.push({
      role: "user",
      text: (msg.text || "").trim() || "(\u7a7a\u767d)",
      createdAt: msg.createdAt,
    });
    const next = messages[i + 1];
    if (next?.role === "assistant") {
      list.push({
        role: "assistant",
        text: (next.text || "").trim() || "(\u7a7a\u767d)",
        createdAt: next.createdAt,
      });
    }
    map.set(stage, list);
  }

  return map;
}

export function groupStageConversationTurns(detail: AdminAdSessionDetail | null) {
  const map = new Map<number, StageConversationTurn[]>();
  const messages = detail?.messages || [];
  const uploads = detail?.audioUploads || [];
  const uploadByMessageId = new Map<string, NonNullable<AdminAdSessionDetail["audioUploads"]>[number]>();

  for (const upload of uploads) {
    if (!upload.messageId || !upload.stage) continue;
    uploadByMessageId.set(upload.messageId, upload);
  }

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role !== "user" || !msg.id) continue;
    const upload = uploadByMessageId.get(msg.id);
    const stage = Number(upload?.stage || 0);
    if (!stage) continue;
    if (stage === 9 && upload?.submissionKind === "practice") continue;
    const next = messages[i + 1];
    const list = map.get(stage) || [];
    list.push({
      userText: (msg.text || "").trim() || upload?.transcript?.trim() || "",
      userAudioUrl: upload?.playbackUrl || upload?.publicUrl,
      userLabel: upload?.submissionLabel,
      historicalTranscriptOnly: Boolean(upload?.historicalTranscriptOnly),
      assistantText:
        (next?.role === "assistant" ? next.text : undefined)?.trim() ||
        upload?.assistantReply?.trim() ||
        "",
      assistantAudioUrl: next?.role === "assistant" ? next.audioUrl : undefined,
      createdAt: msg.createdAt,
    });
    map.set(stage, list);
  }

  return map;
}

export function getStageAnswer(
  detail: AdminAdSessionDetail | null,
  uploadsByStage: Map<number, NonNullable<AdminAdSessionDetail["audioUploads"]>>,
  stage: number
) {
  const result = getStageResult(detail, stage);
  if (result?.responseKind === "drawing") {
    const drawing = asRecord(result.drawingArtifact);
    const strokes = Array.isArray(drawing?.strokes) ? drawing.strokes.length : 0;
    const durationMs =
      typeof drawing?.durationMs === "number" ? Math.round(drawing.durationMs / 100) / 10 : null;
    return `\u5df2\u63d0\u4ea4\u7ed8\u56fe\u4f5c\u7b54${strokes ? ` \u00b7 \u7b14\u753b ${strokes}` : ""}${
      durationMs != null ? ` \u00b7 \u65f6\u957f ${durationMs}s` : ""
    }`;
  }
  const uploads = uploadsByStage.get(stage) || [];
  if (!uploads.length) return "\u6682\u65e0\u4f5c\u7b54";
  const usable = uploads
    .map((item) => item.transcript?.trim())
    .filter((text): text is string => Boolean(text));
  if (!usable.length) return "\u5df2\u8bb0\u5f55\u539f\u59cb\u5f55\u97f3\uff0c\u5f85\u4eba\u5de5\u542c\u5f55";
  return usable.join(" / ");
}

export function formatStageScore(
  stage: number,
  detail: AdminAdSessionDetail | null,
  hasUploads: boolean
) {
  const stageKey = String(stage);
  const trackA = asRecord(detail?.results?.trackA?.[stageKey]);
  const trackB = asRecord(detail?.results?.trackB?.[stageKey]);
  const entry = trackA || trackB;
  const result = asRecord(entry?.result);

  if (!entry || !result) {
    return hasUploads ? "\u5df2\u91c7\u96c6\uff0c\u672a\u51fa\u5206" : "\u672a\u4f5c\u7b54";
  }

  if (isMocaBattery(detail)) {
    if (stage === 10) {
      const mis = asRecord(result.mis);
      const freeScore = typeof result.freeScore === "number" ? result.freeScore : result.score;
      const misTotal = mis?.misTotal;
      return `MoCA 自由回忆 ${typeof freeScore === "number" ? freeScore : "-"}/5 · MIS ${
        typeof misTotal === "number" ? misTotal : "-"
      }/15（MIS 不并入 /30）`;
    }
    if (stage === 3) {
      const scoring = asRecord(result.scoring);
      const outline = scoring?.outlineScore;
      const numbers = scoring?.numbersScore;
      const hands = scoring?.handsScore;
      if (
        typeof outline === "number" ||
        typeof numbers === "number" ||
        typeof hands === "number"
      ) {
        return `\u8f6e\u5ed3 ${typeof outline === "number" ? outline : "-"}/1 \u00b7 \u6570\u5b57 ${
          typeof numbers === "number" ? numbers : "-"
        }/1 \u00b7 \u6307\u9488 ${typeof hands === "number" ? hands : "-"}/1`;
      }
    }
    const score = result.score;
    const maxScore = result.maxScore;
    const manualOverride = getMocaStageManualOverride(detail, stage);
    if (manualOverride) {
      return `人工覆盖 ${manualOverride.overrideScore}/${
        typeof maxScore === "number" ? maxScore : "-"
      } · 原自动 ${manualOverride.originalScore}`;
    }
    if (typeof score === "number") {
      return `\u5f97\u5206 ${score}/${typeof maxScore === "number" ? maxScore : "-"}`;
    }
    return "\u5df2\u91c7\u96c6\uff0c\u672a\u51fa\u5206";
  }

  if (stage === 1) {
    const density = result.info_density;
    const hesitation = result.hesitation_count;
    if (typeof density === "string" || typeof hesitation === "number") {
      return `\u4fe1\u606f\u5bc6\u5ea6 ${String(density || "-")} \u00b7 \u505c\u987f ${
        typeof hesitation === "number" ? hesitation : "-"
      }`;
    }
  }

  if (stage === 2) {
    const logicLevel = result.logic_level;
    const iuCount = result.iu_count;
    if (typeof logicLevel === "number" || typeof iuCount === "number") {
      return `\u903b\u8f91 ${typeof logicLevel === "number" ? logicLevel : "-"}/2 \u00b7 \u4fe1\u606f\u70b9 ${
        typeof iuCount === "number" ? iuCount : "-"
      }`;
    }
  }

  if (stage === 3) {
    const score = result.attention_working_memory_score;
    const total = result.attention_working_memory_total;
    if (typeof score === "number") {
      return `\u6ce8\u610f/\u5de5\u4f5c\u8bb0\u5fc6 ${score}/${typeof total === "number" ? total : "-"}`;
    }
  }

  if (stage === 4) {
    const correctCount = result.correct_count;
    const total = result.total;
    if (typeof correctCount === "number") {
      return `\u547d\u540d ${correctCount}/${typeof total === "number" ? total : "-"}`;
    }
  }

  if (stage === 5) {
    const recallAccuracy = result.recall_accuracy;
    if (typeof recallAccuracy === "number") {
      return `\u56de\u5fc6\u51c6\u786e\u7387 ${Math.round(recallAccuracy * 100)}%`;
    }
  }

  if (stage === 6) {
    const validCount = result.valid_count;
    const perseverationErrors = result.perseveration_errors;
    if (typeof validCount === "number" || typeof perseverationErrors === "number") {
      return `\u6709\u6548 ${typeof validCount === "number" ? validCount : "-"} \u00b7 \u91cd\u590d ${
        typeof perseverationErrors === "number" ? perseverationErrors : "-"
      }`;
    }
  }

  if (stage === 7) {
    const avgAccuracy = result.average_accuracy_rate;
    if (typeof avgAccuracy === "number") {
      return `\u590d\u8ff0\u51c6\u786e\u7387 ${Math.round(avgAccuracy * 100)}%`;
    }
  }

  return "\u5df2\u8bc4\u5206";
}
