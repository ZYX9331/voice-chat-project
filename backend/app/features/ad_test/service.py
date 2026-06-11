import json
import re
import shutil
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from app.core.config import AD_TEST_PATIENTS_DIR, BASE_DIR
from app.core.database import (
    upsert_ad_audio_asset,
    upsert_ad_patient,
    upsert_ad_session,
    upsert_ad_stage_result,
)
from app.core.storage import (
    load_ad_test_store,
    load_audio_registry,
    save_ad_test_store,
    save_audio_registry,
)
from app.core.utils import make_message, make_session, make_session_id, now_iso
from app.features.audio.service import safe_storage_name
from app.features.ad_test.moca_drawing_scoring import (
    score_moca_drawing_result,
)
from app.features.ad_test.moca_scoring import (
    build_moca_full_report,
    score_moca_stage,
)
from app.features.ad_test.serial_sevens import (
    SERIAL_SEVENS_TARGET_COUNT,
    classify_serial_sevens_text,
)
from app.features.ad_test.scoring import build_final_report, score_stage
from app.features.ad_test.stage3_bank import build_stage3_snapshot

_VALID_STAGE_RANGE = range(1, 12)
_MOCA_BATTERY = "moca-8.3-mandarin"
_SERIAL_SEVENS_CH_DIGITS = {
    "零": 0,
    "〇": 0,
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}


def _build_ad_test_title(patient_id: str) -> str:
    return f"AD \u7b5b\u67e5 \u00b7 {patient_id}"


def _ensure_ad_test_payload(session: dict) -> dict:
    return session.setdefault("adTest", {})


def _ensure_ad_test_results(ad_test: dict) -> dict:
    return ad_test.setdefault("results", {"trackA": {}, "trackB": {}, "finalReport": None})


def _get_test_battery(ad_test: dict) -> str:
    metadata = ad_test.get("metadata") or {}
    battery = (metadata.get("testBattery") or "").strip()
    return battery or "ad-voice-7-baseline"


def _get_total_stages(ad_test: dict) -> int:
    if _get_test_battery(ad_test) == _MOCA_BATTERY:
        return 11
    return 7


def _persist_drawing_artifact(patient_id: str, session_id: str, stage: int, result: dict):
    artifact = result.get("drawingArtifact")
    if not isinstance(artifact, dict):
        return

    task_id = safe_storage_name(str(result.get("taskId") or f"stage{stage}"))
    svg_content = artifact.get("svgContent")
    strokes = artifact.get("strokes")
    drawing_dir = _patient_dir(patient_id) / session_id / "drawings"
    drawing_dir.mkdir(parents=True, exist_ok=True)

    if isinstance(svg_content, str) and svg_content.strip():
        svg_path = drawing_dir / f"stage{stage}-{task_id}.svg"
        svg_path.write_text(svg_content, encoding="utf-8")
        artifact["svgStoredPath"] = svg_path.relative_to(BASE_DIR).as_posix()

    if isinstance(strokes, list):
        json_path = drawing_dir / f"stage{stage}-{task_id}.json"
        json_path.write_text(
            json.dumps(
                {
                    "taskId": result.get("taskId"),
                    "taskName": result.get("taskName"),
                    "taskType": result.get("taskType"),
                    "drawingArtifact": artifact,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        artifact["jsonStoredPath"] = json_path.relative_to(BASE_DIR).as_posix()


def _ensure_stage3_state(ad_test: dict) -> tuple[dict, dict]:
    snapshot = ad_test.get("stage3Snapshot")
    if (
        not isinstance(snapshot, dict)
        or not snapshot.get("digitSpanTrials")
        or not snapshot.get("vigilanceTask")
        or not snapshot.get("serialSevensTask")
    ):
        snapshot = {
            **build_stage3_snapshot(),
            "createdAt": now_iso(),
        }
        ad_test["stage3Snapshot"] = snapshot

    responses = ad_test.get("stage3Responses")
    if not isinstance(responses, dict):
        responses = {}
        ad_test["stage3Responses"] = responses
    responses.setdefault("digit_spans", [])
    responses.setdefault("vigilance", None)
    responses.setdefault("serial_sevens", None)
    return snapshot, responses


def _parse_serial_chinese_number(token: str) -> int | None:
    token = (token or "").strip()
    if not token:
        return None
    if all(ch in _SERIAL_SEVENS_CH_DIGITS for ch in token):
        digits = [_SERIAL_SEVENS_CH_DIGITS[ch] for ch in token]
        value = 0
        for digit in digits:
            value = value * 10 + digit
        return value
    if "十" not in token:
        return None
    parts = token.split("十", 1)
    if len(parts) != 2:
        return None
    left, right = parts
    if left == "":
        tens = 1
    elif len(left) == 1 and left in _SERIAL_SEVENS_CH_DIGITS:
        tens = _SERIAL_SEVENS_CH_DIGITS[left]
    else:
        return None
    if right == "":
        ones = 0
    elif len(right) == 1 and right in _SERIAL_SEVENS_CH_DIGITS:
        ones = _SERIAL_SEVENS_CH_DIGITS[right]
    else:
        return None
    return tens * 10 + ones


def _extract_serial_numbers(text: str) -> list[int]:
    if not text:
        return []
    values: list[int] = []
    for raw in re.findall(r"\d{1,4}", text):
        try:
            values.append(int(raw))
        except Exception:
            continue
    if values:
        return values
    for token in re.findall(r"[零〇一二两三四五六七八九十]{1,4}", text):
        value = _parse_serial_chinese_number(token)
        if value is not None:
            values.append(value)
    return values


def update_moca_serial_sevens_runtime(
    operator_user_id: str,
    transcript: str,
) -> dict | None:
    data = load_ad_test_store()
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    runtime = ad_test.get("serialSevensRuntime")
    if not isinstance(runtime, dict):
        runtime = {}
        ad_test["serialSevensRuntime"] = runtime

    heard_numbers = runtime.get("heardNumbers")
    if not isinstance(heard_numbers, list):
        heard_numbers = []
    repeat_used = bool(runtime.get("repeatUsed"))

    classification, parsed_numbers = classify_serial_sevens_text(transcript)
    accepted_numbers: list[int] = []
    if classification == "number":
        for value in parsed_numbers:
            if len(heard_numbers) >= SERIAL_SEVENS_TARGET_COUNT:
                break
            heard_numbers.append(value)
            accepted_numbers.append(value)

    is_complete = len(heard_numbers) >= SERIAL_SEVENS_TARGET_COUNT
    if is_complete:
        action = "complete"
    elif classification == "question" and not repeat_used:
        repeat_used = True
        action = "replay_guidance"
    elif classification == "give_up":
        action = "give_up"
    else:
        action = "continue_listening"
    should_advance_stage = is_complete or classification == "give_up"

    runtime["heardNumbers"] = heard_numbers
    runtime["repeatUsed"] = repeat_used
    runtime["updatedAt"] = now_iso()
    runtime["isComplete"] = is_complete
    runtime["classification"] = classification
    runtime["shouldAdvanceStage"] = should_advance_stage
    runtime["lastTranscript"] = (transcript or "").strip()
    runtime["lastParsedNumbers"] = parsed_numbers

    _persist_ad_test_session(data, session, operator_user_id)

    return {
        "action": action,
        "heardNumbers": list(heard_numbers),
        "acceptedNumbers": accepted_numbers,
        "validCount": len(heard_numbers),
        "repeatUsed": repeat_used,
        "isComplete": is_complete,
        "classification": classification,
        "shouldAdvanceStage": should_advance_stage,
    }


def _find_stage3_digit_span_trial(snapshot: dict, trial_id: str) -> dict | None:
    for item in snapshot.get("digitSpanTrials") or []:
        if item.get("id") == trial_id:
            return item
    return None


def _append_stage3_response(ad_test: dict, clicked: str, created_at: str):
    snapshot, responses = _ensure_stage3_state(ad_test)
    parts = clicked.split(":")
    if len(parts) < 2:
        return

    kind = parts[0]
    if kind == "digit_span" and len(parts) == 3:
        trial_id, selected_csv = parts[1], parts[2]
        if any(item.get("trialId") == trial_id for item in responses["digit_spans"]):
            return
        trial = _find_stage3_digit_span_trial(snapshot, trial_id)
        if not trial:
            return
        selected_digits = [int(item) for item in selected_csv.split(",") if item.strip().isdigit()]
        expected_digits = [int(item) for item in (trial.get("expectedDigits") or [])]
        responses["digit_spans"].append(
            {
                "trialId": trial_id,
                "kind": "digit_span",
                "mode": trial.get("mode"),
                "instruction": trial.get("instruction"),
                "promptDigits": trial.get("promptDigits") or [],
                "expectedDigits": expected_digits,
                "selectedDigits": selected_digits,
                "isCorrect": selected_digits == expected_digits,
                "createdAt": created_at,
            }
        )
        return

    if kind == "vigilance" and len(parts) == 2:
        if responses.get("vigilance"):
            return
        prompt_digits = [int(item) for item in (snapshot.get("vigilanceTask") or {}).get("promptDigits", [])]
        target_digit = (snapshot.get("vigilanceTask") or {}).get("targetDigit")
        if not prompt_digits or target_digit is None:
            return
        selected_indices = [int(item) for item in parts[1].split(",") if item.strip().isdigit()]
        expected_indices = [index for index, digit in enumerate(prompt_digits) if digit == target_digit]
        responses["vigilance"] = {
            "kind": "vigilance",
            "selectedIndices": selected_indices,
            "expectedIndices": expected_indices,
            "createdAt": created_at,
        }
        return

    if kind == "serial7" and len(parts) == 2:
        if responses.get("serial_sevens"):
            return
        task = snapshot.get("serialSevensTask") or {}
        answers = [int(item) for item in parts[1].split(",") if item.strip().lstrip("-").isdigit()]
        responses["serial_sevens"] = {
            "kind": "serial7",
            "startNumber": task.get("startNumber"),
            "expectedAnswers": task.get("expectedAnswers") or [],
            "answers": answers,
            "createdAt": created_at,
        }


def _set_stage_result(
    ad_test: dict,
    stage: int,
    track: str,
    result: dict,
    *,
    source: str | None = None,
) -> dict:
    results = _ensure_ad_test_results(ad_test)
    entry = {
        "stage": stage,
        "result": result,
        "updatedAt": now_iso(),
    }
    if source:
        entry["source"] = source
    results.setdefault(track, {})[str(stage)] = entry
    _append_stage_memory(ad_test, stage, result)
    return entry


def _merge_stage_result_fields(
    ad_test: dict,
    stage: int,
    fields: dict,
    *,
    track_hint: str = "trackA",
) -> dict:
    results = _ensure_ad_test_results(ad_test)
    stage_key = str(stage)
    track_a_entry = results.setdefault("trackA", {}).get(stage_key)
    track_b_entry = results.setdefault("trackB", {}).get(stage_key)

    target_track = "trackA"
    target_entry = None
    if isinstance(track_a_entry, dict):
        target_track = "trackA"
        target_entry = track_a_entry
    elif isinstance(track_b_entry, dict):
        target_track = "trackB"
        target_entry = track_b_entry
    elif track_hint in {"trackA", "trackB"}:
        target_track = track_hint

    if not isinstance(target_entry, dict):
        target_entry = {
            "stage": stage,
            "result": {},
            "updatedAt": now_iso(),
            "track": target_track,
        }
        results.setdefault(target_track, {})[stage_key] = target_entry
    else:
        target_entry["track"] = target_track

    result = target_entry.get("result")
    if not isinstance(result, dict):
        result = {}
        target_entry["result"] = result

    for key, value in fields.items():
        result[key] = value
    target_entry["updatedAt"] = now_iso()
    return target_entry


def _finalize_stage_state(session: dict, stage: int, *, mark_complete: bool = False):
    ad_test = _ensure_ad_test_payload(session)
    ad_test["stage"] = stage
    if mark_complete and stage >= _get_total_stages(ad_test):
        ad_test["isActive"] = False
        final_report = (
            build_moca_full_report(ad_test, session.get("messages") or [])
            if _get_test_battery(ad_test) == _MOCA_BATTERY
            else build_final_report(ad_test)
        )
        _ensure_ad_test_results(ad_test)["finalReport"] = {
            **final_report,
            "updatedAt": now_iso(),
        }


def _persist_ad_test_session(data: dict, session: dict, operator_user_id: str):
    session["updatedAt"] = now_iso()
    patient_id = _get_session_patient_id(session)
    if patient_id:
        _upsert_patient_record(data, patient_id, operator_user_id)
    save_ad_test_store(data)
    _mirror_patient_and_session(data, session)
    return patient_id


def _patient_dir(patient_id: str) -> Path:
    path = AD_TEST_PATIENTS_DIR / safe_storage_name(patient_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _write_patient_case_file(data: dict, patient_id: str):
    patient_id = (patient_id or "").strip()
    if not patient_id:
        return
    patient = _ensure_patients(data).get(patient_id)
    if not patient:
        return
    sessions = _ensure_sessions(data)
    session_ids = patient.get("sessionIds") or []
    case_payload = {
        "schemaVersion": 1,
        "patientId": patient_id,
        "patient": patient,
        "sessions": [
            sessions[session_id]
            for session_id in session_ids
            if session_id in sessions and sessions[session_id].get("adTest")
        ],
    }
    case_path = AD_TEST_PATIENTS_DIR / f"{safe_storage_name(patient_id)}.json"
    case_path.write_text(
        json.dumps(case_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _mirror_patient_and_session(data: dict, session: dict):
    patient_id = _get_session_patient_id(session)
    if not patient_id:
        return
    patient = _ensure_patients(data).get(patient_id)
    if patient:
        upsert_ad_patient(patient)
    upsert_ad_session(session)
    _write_patient_case_file(data, patient_id)


def _ensure_sessions(data: dict) -> dict:
    return data.setdefault("sessions", {})


def _ensure_patients(data: dict) -> dict:
    return data.setdefault("patients", {})


def _ensure_active_map(data: dict) -> dict:
    return data.setdefault("activeSessionByUserId", {})


def _ensure_patient_index(data: dict) -> dict:
    return data.setdefault("sessionIdsByPatientId", {})


def _index_session_for_patient(data: dict, patient_id: str, session_id: str):
    patient_index = _ensure_patient_index(data)
    session_ids = patient_index.setdefault(patient_id, [])
    if session_id not in session_ids:
        session_ids.append(session_id)


def _upsert_patient_record(data: dict, patient_id: str, operator_user_id: str) -> dict:
    patients = _ensure_patients(data)
    patient = patients.setdefault(
        patient_id,
        {
            "patientId": patient_id,
            "createdAt": now_iso(),
            "updatedAt": now_iso(),
            "operatorUserIds": [],
            "sessionIds": [],
        },
    )
    operator_ids = patient.setdefault("operatorUserIds", [])
    if operator_user_id not in operator_ids:
        operator_ids.append(operator_user_id)
    patient["updatedAt"] = now_iso()
    return patient


def _clean_session_metadata(metadata: dict | None) -> dict:
    if not metadata:
        return {}
    cleaned = {}
    for key, value in metadata.items():
        if value is None:
            continue
        if isinstance(value, str):
            value = value.strip()
            if not value:
                continue
        cleaned[key] = value
    return cleaned


def _build_audio_quality(size_bytes: int, transcript: str | None = None) -> dict:
    flags = []
    if size_bytes <= 0:
        flags.append("empty_audio")
    elif size_bytes < 1024:
        flags.append("very_small_audio_file")
    normalized_transcript = (transcript or "").strip()
    if normalized_transcript == "（未识别到清晰语音）":
        flags.append("asr_no_clear_speech")
    return {
        "sizeBytes": size_bytes,
        "flags": flags,
        "status": "needs_review" if flags else "ok",
    }


def _link_patient_session(
    data: dict, patient_id: str, operator_user_id: str, session_id: str
):
    patient = _upsert_patient_record(data, patient_id, operator_user_id)
    session_ids = patient.setdefault("sessionIds", [])
    if session_id not in session_ids:
        session_ids.append(session_id)
    _index_session_for_patient(data, patient_id, session_id)


def _get_session_patient_id(session: dict) -> str:
    ad_test = session.get("adTest") or {}
    return (ad_test.get("patientId") or session.get("patientId") or "").strip()


def _get_ad_test_session(data: dict, operator_user_id: str, session_id: str) -> dict | None:
    session = _ensure_sessions(data).get(session_id)
    if not session:
        return None
    if session.get("userId") != operator_user_id:
        return None
    if not session.get("adTest"):
        return None
    return session


def _get_any_ad_test_session(data: dict, session_id: str) -> dict | None:
    session = _ensure_sessions(data).get(session_id)
    if not session or not session.get("adTest"):
        return None
    return session


def _summarize_session(session: dict) -> dict:
    ad_test = session.get("adTest") or {}
    click_reports = ad_test.get("clickReports") or []
    audio_uploads = ad_test.get("audioUploads") or []
    results = ad_test.get("results") or {}
    return {
        "sessionId": session.get("id"),
        "title": session.get("title"),
        "patientId": _get_session_patient_id(session),
        "operatorUserId": session.get("userId"),
        "startedAt": ad_test.get("startedAt"),
        "updatedAt": session.get("updatedAt"),
        "stage": ad_test.get("stage", 1),
        "isActive": bool(ad_test.get("isActive")),
        "clickReportCount": len(click_reports),
        "audioUploadCount": len(audio_uploads),
        "resultCount": sum(
            len(value) for value in results.values() if isinstance(value, dict)
        ),
    }


def _build_session_detail(session: dict) -> dict:
    ad_test = session.get("adTest") or {}
    return {
        **_summarize_session(session),
        "id": session.get("id"),
        "messages": session.get("messages") or [],
        "metadata": ad_test.get("metadata") or {},
        "clickReports": ad_test.get("clickReports") or [],
        "audioUploads": ad_test.get("audioUploads") or [],
        "results": ad_test.get("results") or {},
        "stageMemory": ad_test.get("stageMemory") or [],
        "stage3Snapshot": ad_test.get("stage3Snapshot") or {},
        "stage3Responses": ad_test.get("stage3Responses") or {},
    }


_ADMIN_DETAIL_TEXT_LIMIT = 4000


def _compact_admin_detail_value(value, key_path: tuple[str, ...] = ()):
    if key_path and key_path[-1] == "svgContent":
        return value
    if isinstance(value, str):
        if len(value) <= _ADMIN_DETAIL_TEXT_LIMIT:
            return value
        omitted = len(value) - _ADMIN_DETAIL_TEXT_LIMIT
        return f"{value[:_ADMIN_DETAIL_TEXT_LIMIT]}\n... [truncated {omitted} chars for admin display]"
    if isinstance(value, list):
        return [_compact_admin_detail_value(item, key_path) for item in value]
    if isinstance(value, dict):
        return {
            key: _compact_admin_detail_value(item, (*key_path, str(key)))
            for key, item in value.items()
        }
    return value


def _build_admin_session_detail(session: dict) -> dict:
    return _compact_admin_detail_value(_build_session_detail(session))


def _append_stage_memory(ad_test: dict, stage: int, result: dict):
    memory = ad_test.setdefault("stageMemory", [])
    if not isinstance(memory, list):
        memory = []
        ad_test["stageMemory"] = memory

    summary_parts = []
    if result.get("responseKind") == "drawing":
        drawing = result.get("drawingArtifact") or {}
        summary_parts.append(str(result.get("taskName") or f"stage_{stage}"))
        summary_parts.append(f"strokes={len(drawing.get('strokes') or [])}")
        summary_parts.append(f"duration_ms={drawing.get('durationMs') or 0}")
        if isinstance(result.get("score"), int):
            summary_parts.append(f"score={result.get('score')}/{result.get('maxScore') or '-'}")
    elif stage == 1:
        summary_parts.append(f"info_density={result.get('info_density')}")
        summary_parts.append(f"hesitation_count={result.get('hesitation_count')}")
    elif stage == 2:
        summary_parts.append(f"iu_count={result.get('iu_count')}")
        summary_parts.append(f"logic_level={result.get('logic_level')}")
    elif stage == 3:
        summary_parts.append(
            f"attention={result.get('attention_working_memory_score')}/{result.get('attention_working_memory_total')}"
        )
        summary_parts.append(
            f"digit_span={result.get('digit_span_score')}/{result.get('digit_span_total')}"
        )
        summary_parts.append(f"vigilance={result.get('vigilance_score')}")
        summary_parts.append(
            f"serial7={result.get('serial_sevens_score')}/{result.get('serial_sevens_total')}"
        )
    elif stage == 4:
        summary_parts.append(f"naming={result.get('correct_count')}/{result.get('total')}")
    elif stage == 5:
        summary_parts.append(f"recall_accuracy={result.get('recall_accuracy')}")
    elif stage == 6:
        summary_parts.append(f"fluency_valid={result.get('valid_count')}")
    elif stage == 7:
        summary_parts.append(f"repetition_accuracy={result.get('average_accuracy_rate')}")

    summary = ", ".join(part for part in summary_parts if part) or "result recorded"
    for idx, item in enumerate(memory):
        if item.get("stage") == stage:
            memory[idx] = {"stage": stage, "summary": summary, "updatedAt": now_iso()}
            return
    memory.append({"stage": stage, "summary": summary, "updatedAt": now_iso()})


def _summarize_patient(data: dict, patient: dict) -> dict:
    session_ids = patient.get("sessionIds") or []
    sessions = _ensure_sessions(data)
    owned_sessions = [
        sessions[session_id]
        for session_id in session_ids
        if session_id in sessions and sessions[session_id].get("adTest")
    ]
    last_updated = patient.get("updatedAt")
    if owned_sessions:
        last_updated = max(
            [item.get("updatedAt") or "" for item in owned_sessions] + [last_updated or ""]
        )
    return {
        "patientId": patient.get("patientId"),
        "createdAt": patient.get("createdAt"),
        "updatedAt": last_updated,
        "operatorUserIds": patient.get("operatorUserIds") or [],
        "latestMetadata": patient.get("latestMetadata") or {},
        "sessionCount": len(owned_sessions),
        "activeSessionCount": sum(
            1 for item in owned_sessions if (item.get("adTest") or {}).get("isActive")
        ),
    }


def _get_active_session_for_user(data: dict, operator_user_id: str) -> dict | None:
    active_map = _ensure_active_map(data)
    active_session_id = active_map.get(operator_user_id)
    if not active_session_id:
        return None

    session = _ensure_sessions(data).get(active_session_id)
    if not session:
        active_map.pop(operator_user_id, None)
        return None
    if session.get("userId") != operator_user_id:
        return None
    return session


def get_active_ad_test_session(operator_user_id: str) -> dict | None:
    data = load_ad_test_store()
    return _get_active_session_for_user(data, operator_user_id)


def merge_ad_test_runtime_fields(
    operator_user_id: str,
    fields: dict,
    *,
    session_id: str | None = None,
) -> dict | None:
    if not isinstance(fields, dict) or not fields:
        return None

    data = load_ad_test_store()
    session = (
        _get_ad_test_session(data, operator_user_id, session_id)
        if session_id
        else _get_active_session_for_user(data, operator_user_id)
    )
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    for key, value in fields.items():
        ad_test[key] = value
    _persist_ad_test_session(data, session, operator_user_id)
    return _build_session_detail(session)


def _mark_previous_session_inactive(data: dict, operator_user_id: str):
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return

    session.setdefault("adTest", {})
    session["adTest"]["isActive"] = False
    session["updatedAt"] = now_iso()


def _validate_stage(stage: int):
    if stage not in _VALID_STAGE_RANGE:
        raise ValueError("stage must be between 1 and 11")


def start_ad_test_session(
    operator_user_id: str,
    patient_id: str,
    metadata: dict | None = None,
) -> dict:
    patient_id = (patient_id or "").strip()
    if not patient_id:
        raise ValueError("userId is required")
    session_metadata = _clean_session_metadata(metadata)

    data = load_ad_test_store()
    sessions = _ensure_sessions(data)
    active_map = _ensure_active_map(data)

    _mark_previous_session_inactive(data, operator_user_id)

    session_id = make_session_id()
    session = make_session(session_id=session_id, title=_build_ad_test_title(patient_id))
    session["userId"] = operator_user_id
    session["operatorUserId"] = operator_user_id
    session["patientId"] = patient_id
    session["promptMode"] = "screening"
    session["adTest"] = {
        "patientId": patient_id,
        "metadata": session_metadata,
        "startedAt": now_iso(),
        "isActive": True,
        "stage": 1,
        "clickReports": [],
        "audioUploads": [],
        "results": {"trackA": {}, "trackB": {}, "finalReport": None},
    }
    sessions[session_id] = session
    active_map[operator_user_id] = session_id
    _link_patient_session(data, patient_id, operator_user_id, session_id)
    if session_metadata:
        patient = _ensure_patients(data).get(patient_id)
        if patient is not None:
            patient["latestMetadata"] = session_metadata

    save_ad_test_store(data)
    _mirror_patient_and_session(data, session)
    return session


def get_ad_test_session_detail(
    operator_user_id: str,
    session_id: str,
) -> dict | None:
    data = load_ad_test_store()
    session = _get_ad_test_session(data, operator_user_id, session_id)
    if not session:
        return None
    return _build_session_detail(session)


def get_any_ad_test_session_detail(session_id: str) -> dict | None:
    data = load_ad_test_store()
    session = _get_any_ad_test_session(data, session_id)
    if not session:
        return None
    return _build_admin_session_detail(session)


def get_stage3_snapshot(
    operator_user_id: str,
    session_id: str | None = None,
) -> dict | None:
    data = load_ad_test_store()
    session = (
        _get_ad_test_session(data, operator_user_id, session_id)
        if session_id
        else _get_active_session_for_user(data, operator_user_id)
    )
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    snapshot, responses = _ensure_stage3_state(ad_test)
    _persist_ad_test_session(data, session, operator_user_id)
    return {
        "sessionId": session.get("id"),
        "snapshot": snapshot,
        "responses": responses,
    }


def list_ad_test_sessions_by_patient(
    operator_user_id: str,
    patient_id: str,
) -> list[dict]:
    patient_id = (patient_id or "").strip()
    if not patient_id:
        raise ValueError("patientId is required")

    data = load_ad_test_store()
    sessions = _ensure_sessions(data)
    indexed_ids = _ensure_patient_index(data).get(patient_id, [])
    patient = _ensure_patients(data).get(patient_id) or {}
    candidate_ids = list(dict.fromkeys([*indexed_ids, *(patient.get("sessionIds") or [])]))

    summaries = []
    for session_id in candidate_ids:
        session = _get_ad_test_session(data, operator_user_id, session_id)
        if session:
            summaries.append(_summarize_session(session))

    summaries.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return summaries


def list_ad_test_patients(operator_user_id: str) -> list[dict]:
    data = load_ad_test_store()
    items = []
    for patient in _ensure_patients(data).values():
        if operator_user_id not in (patient.get("operatorUserIds") or []):
            continue
        items.append(_summarize_patient(data, patient))
    items.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return items


def get_ad_test_patient_detail(operator_user_id: str, patient_id: str) -> dict | None:
    data = load_ad_test_store()
    patient = _ensure_patients(data).get(patient_id)
    if not patient or operator_user_id not in (patient.get("operatorUserIds") or []):
        return None
    return {
        **_summarize_patient(data, patient),
        "sessions": list_ad_test_sessions_by_patient(operator_user_id, patient_id),
    }


def list_all_ad_test_patients(operator_user_id: str | None = None) -> list[dict]:
    data = load_ad_test_store()
    items = []
    for patient in _ensure_patients(data).values():
        if operator_user_id and operator_user_id not in (patient.get("operatorUserIds") or []):
            continue
        items.append(_summarize_patient(data, patient))
    items.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return items


def list_all_ad_test_sessions(operator_user_id: str | None = None) -> list[dict]:
    data = load_ad_test_store()
    items = []
    for session in _ensure_sessions(data).values():
        if not session.get("adTest"):
            continue
        if operator_user_id and session.get("userId") != operator_user_id:
            continue
        items.append(_summarize_session(session))
    items.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return items


def record_ad_test_stage_result(
    operator_user_id: str,
    stage: int,
    track: str,
    result: dict,
    session_id: str | None = None,
) -> dict | None:
    _validate_stage(stage)
    track = (track or "trackA").strip() or "trackA"
    if track not in {"trackA", "trackB"}:
        raise ValueError("track must be trackA or trackB")
    if not isinstance(result, dict):
        raise ValueError("result must be an object")

    data = load_ad_test_store()
    if session_id:
        session = _get_ad_test_session(data, operator_user_id, session_id)
    else:
        session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    patient_id = _get_session_patient_id(session)
    if patient_id and _get_test_battery(ad_test) == _MOCA_BATTERY:
        _persist_drawing_artifact(patient_id, session.get("id"), stage, result)
        if result.get("responseKind") == "drawing":
            result = score_moca_drawing_result(stage, result)
    entry = _set_stage_result(ad_test, stage, track, result)
    _finalize_stage_state(session, stage)
    patient_id = _persist_ad_test_session(data, session, operator_user_id)
    updated_at = entry.get("updatedAt") or now_iso()
    upsert_ad_stage_result(
        session_id=session.get("id"),
        patient_id=patient_id,
        stage=stage,
        track=track,
        updated_at=updated_at,
        payload=entry,
    )
    return _build_session_detail(session)


def get_ad_test_report(
    operator_user_id: str,
    session_id: str,
) -> dict | None:
    data = load_ad_test_store()
    session = _get_ad_test_session(data, operator_user_id, session_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    results = _ensure_ad_test_results(ad_test)
    if not results.get("finalReport"):
        final_report = (
            build_moca_full_report(ad_test, session.get("messages") or [])
            if _get_test_battery(ad_test) == _MOCA_BATTERY
            else build_final_report(ad_test)
        )
        results["finalReport"] = {
            **final_report,
            "updatedAt": now_iso(),
        }
        _persist_ad_test_session(data, session, operator_user_id)
    return {
        "sessionId": session.get("id"),
        "patientId": _get_session_patient_id(session),
        "report": results.get("finalReport"),
        "results": results,
    }


def get_any_ad_test_report(session_id: str) -> dict | None:
    data = load_ad_test_store()
    session = _get_any_ad_test_session(data, session_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    results = _ensure_ad_test_results(ad_test)
    if not results.get("finalReport"):
        final_report = (
            build_moca_full_report(ad_test, session.get("messages") or [])
            if _get_test_battery(ad_test) == _MOCA_BATTERY
            else build_final_report(ad_test)
        )
        results["finalReport"] = {
            **final_report,
            "updatedAt": now_iso(),
        }
        _persist_ad_test_session(data, session, session.get("userId"))
    return {
        "sessionId": session.get("id"),
        "patientId": _get_session_patient_id(session),
        "metadata": ad_test.get("metadata") or {},
        "report": results.get("finalReport"),
        "results": results,
    }


def get_ad_test_model_history(
    operator_user_id: str,
    session_id: str,
    stage: int | None = None,
    max_items: int = 200,
) -> list[dict[str, str]]:
    data = load_ad_test_store()
    session = _get_ad_test_session(data, operator_user_id, session_id)
    if not session:
        return []
    history = []
    stage_uploads = ((session.get("adTest") or {}).get("audioUploads") or [])
    stage_by_message_id: dict[str, int] = {}
    for upload in stage_uploads:
        message_id = str(upload.get("messageId") or "").strip()
        upload_stage = upload.get("stage")
        if message_id and isinstance(upload_stage, int):
            stage_by_message_id[message_id] = upload_stage

    current_pair_stage: int | None = None
    for item in (session.get("messages") or [])[-max_items:]:
        role = item.get("role")
        text = (item.get("text") or "").strip()
        if role == "user":
            message_id = str(item.get("id") or "").strip()
            current_pair_stage = stage_by_message_id.get(message_id)
        if stage is not None and current_pair_stage != stage:
            continue
        if role in ("user", "assistant") and text:
            history.append({"role": role, "content": text})
    return history


def record_ad_test_chat_turn(
    operator_user_id: str,
    session_id: str,
    user_message: dict,
    assistant_text: str,
    assistant_meta: dict | None = None,
    system_prompt_snapshot: str | None = None,
) -> dict | None:
    data = load_ad_test_store()
    session = _get_ad_test_session(data, operator_user_id, session_id)
    if not session:
        return None

    if not user_message.get("createdAt"):
        user_message["createdAt"] = now_iso()
    session.setdefault("messages", [])
    session["messages"].append(user_message)
    assistant_message = make_message("assistant", assistant_text, assistant_meta)
    if system_prompt_snapshot:
        assistant_message["systemPromptSnapshot"] = system_prompt_snapshot
    session["messages"].append(assistant_message)
    session["updatedAt"] = now_iso()
    patient_id = _get_session_patient_id(session)
    if patient_id:
        _upsert_patient_record(data, patient_id, operator_user_id)
    save_ad_test_store(data)
    _mirror_patient_and_session(data, session)
    return session


def update_ad_test_auto_score(
    operator_user_id: str,
    stage: int,
) -> dict | None:
    _validate_stage(stage)
    data = load_ad_test_store()
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    is_moca_stage = _get_test_battery(ad_test) == _MOCA_BATTERY
    if is_moca_stage and stage > 3:
        scored = score_moca_stage(stage, ad_test, session.get("messages") or [])
    elif stage == 3:
        snapshot, responses = _ensure_stage3_state(ad_test)
        scored = score_stage(
            stage,
            [],
            ad_test.get("results") or {},
            stage3_snapshot=snapshot,
            stage3_responses=responses,
        )
    else:
        uploads = ad_test.setdefault("audioUploads", [])
        transcripts = [
            (item.get("transcript") or "").strip()
            for item in uploads
            if item.get("stage") == stage and (item.get("transcript") or "").strip()
        ]
        scored = score_stage(stage, transcripts, ad_test.get("results") or {})
    if scored:
        track, result = scored
        _set_stage_result(ad_test, stage, track, result, source="rule_based_fallback")
    _finalize_stage_state(session, stage)
    _persist_ad_test_session(data, session, operator_user_id)
    return _build_session_detail(session)


def merge_ad_test_stage_result_fields(
    operator_user_id: str,
    stage: int,
    fields: dict,
    *,
    session_id: str | None = None,
    track_hint: str = "trackA",
) -> dict | None:
    _validate_stage(stage)
    if not isinstance(fields, dict) or not fields:
        return None

    data = load_ad_test_store()
    session = (
        _get_ad_test_session(data, operator_user_id, session_id)
        if session_id
        else _get_active_session_for_user(data, operator_user_id)
    )
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    entry = _merge_stage_result_fields(ad_test, stage, fields, track_hint=track_hint)
    _finalize_stage_state(session, stage)
    patient_id = _persist_ad_test_session(data, session, operator_user_id)
    upsert_ad_stage_result(
        session_id=session.get("id"),
        patient_id=patient_id,
        stage=stage,
        track=entry.get("track") if isinstance(entry.get("track"), str) else track_hint,
        updated_at=entry.get("updatedAt") or now_iso(),
        payload=entry,
    )
    return _build_session_detail(session)


def complete_ad_test_stage(
    operator_user_id: str,
    stage: int,
    session_id: str | None = None,
) -> dict | None:
    _validate_stage(stage)
    data = load_ad_test_store()
    session = (
        _get_ad_test_session(data, operator_user_id, session_id)
        if session_id
        else _get_active_session_for_user(data, operator_user_id)
    )
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    is_moca_stage = _get_test_battery(ad_test) == _MOCA_BATTERY
    if is_moca_stage and stage > 3:
        scored = score_moca_stage(stage, ad_test, session.get("messages") or [])
    elif stage == 3:
        snapshot, responses = _ensure_stage3_state(ad_test)
        scored = score_stage(
            stage,
            [],
            ad_test.get("results") or {},
            stage3_snapshot=snapshot,
            stage3_responses=responses,
        )
    else:
        uploads = ad_test.setdefault("audioUploads", [])
        transcripts = [
            (item.get("transcript") or "").strip()
            for item in uploads
            if item.get("stage") == stage and (item.get("transcript") or "").strip()
        ]
        scored = score_stage(stage, transcripts, ad_test.get("results") or {})

    if scored:
        track, result = scored
        _set_stage_result(ad_test, stage, track, result, source="rule_based_fallback")

    _finalize_stage_state(session, stage, mark_complete=True)
    _persist_ad_test_session(data, session, operator_user_id)
    return _build_session_detail(session)


def record_ad_test_click(operator_user_id: str, clicked: str, stage: int) -> dict | None:
    clicked = (clicked or "").strip()
    if not clicked:
        raise ValueError("clicked is required")
    _validate_stage(stage)

    data = load_ad_test_store()
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    reports = ad_test.setdefault("clickReports", [])
    created_at = now_iso()
    reports.append(
        {
            "clicked": clicked,
            "stage": stage,
            "createdAt": created_at,
        }
    )
    if stage == 3:
        _append_stage3_response(ad_test, clicked, created_at)
    _finalize_stage_state(session, stage)
    _persist_ad_test_session(data, session, operator_user_id)
    return session


def store_ad_test_audio(
    operator_user_id: str,
    stage: int,
    filename: str | None,
    content_type: str | None,
    data_bytes: bytes,
) -> dict | None:
    if not data_bytes:
        raise ValueError("audio file is empty")
    _validate_stage(stage)

    data = load_ad_test_store()
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    patient_id = _get_session_patient_id(session)
    audio_session_dir = _patient_dir(patient_id) / session["id"] / "audio"
    audio_session_dir.mkdir(parents=True, exist_ok=True)

    suffix = Path(filename or "").suffix.lower() or ".webm"
    stored_filename = f"adtest_stage{stage}_{uuid4().hex}{suffix}"
    stored_path = audio_session_dir / stored_filename
    stored_path.write_bytes(data_bytes)

    public_url = f"/ad-screening-audio/{stored_path.relative_to(AD_TEST_PATIENTS_DIR).as_posix()}"
    item = {
        "id": f"adtest_audio_{uuid4().hex}",
        "stage": stage,
        "originalFilename": filename or stored_filename,
        "storedFilename": stored_filename,
        "storedPath": stored_path.relative_to(BASE_DIR).as_posix(),
        "publicUrl": public_url,
        "contentType": content_type or "application/octet-stream",
        "sizeBytes": len(data_bytes),
        "quality": _build_audio_quality(len(data_bytes)),
        "createdAt": now_iso(),
    }

    ad_test = _ensure_ad_test_payload(session)
    uploads = ad_test.setdefault("audioUploads", [])
    uploads.append(item)
    _finalize_stage_state(session, stage)
    _persist_ad_test_session(data, session, operator_user_id)
    upsert_ad_audio_asset(item, patient_id=patient_id, session_id=session["id"], stage=stage)

    registry = load_audio_registry()
    registry_items = registry.setdefault("items", [])
    registry_items.append(
        {
            "audioId": item["id"],
            "sessionId": session["id"],
            "sessionTitle": session.get("title", _build_ad_test_title(patient_id)),
            "inputType": "ad_test_audio",
            "originalFilename": item["originalFilename"],
            "storedFilename": item["storedFilename"],
            "storedPath": item["storedPath"],
            "publicUrl": item["publicUrl"],
            "contentType": item["contentType"],
            "sizeBytes": item["sizeBytes"],
            "createdAt": item["createdAt"],
            "userId": operator_user_id,
            "promptMode": session.get("promptMode"),
            "isPersisted": True,
        }
    )
    save_audio_registry(registry)

    return {
        "sessionId": session["id"],
        "title": session.get("title", _build_ad_test_title(patient_id)),
        **item,
    }


def record_ad_test_audio_metadata(
    operator_user_id: str,
    stage: int,
    item: dict,
) -> dict | None:
    _validate_stage(stage)

    data = load_ad_test_store()
    session = _get_active_session_for_user(data, operator_user_id)
    if not session:
        return None

    ad_test = _ensure_ad_test_payload(session)
    uploads = ad_test.setdefault("audioUploads", [])
    uploads.append(item)
    _finalize_stage_state(session, stage)
    patient_id = _persist_ad_test_session(data, session, operator_user_id)
    if item.get("id"):
        upsert_ad_audio_asset(item, patient_id=patient_id, session_id=session["id"], stage=stage)
    return session


def delete_any_ad_test_session(session_id: str) -> bool:
    data = load_ad_test_store()
    sessions = _ensure_sessions(data)
    session = sessions.pop(session_id, None)
    if not session:
        return False

    active_map = _ensure_active_map(data)
    for user_id, active_session_id in list(active_map.items()):
        if active_session_id == session_id:
            active_map.pop(user_id, None)

    patient_id = _get_session_patient_id(session)
    if patient_id:
        patient_index = _ensure_patient_index(data)
        if patient_id in patient_index:
            patient_index[patient_id] = [
                item for item in patient_index[patient_id] if item != session_id
            ]
        patient = _ensure_patients(data).get(patient_id)
        if patient:
            patient["sessionIds"] = [
                item for item in (patient.get("sessionIds") or []) if item != session_id
            ]
            patient["updatedAt"] = now_iso()

    save_ad_test_store(data)
    return True


def delete_any_ad_test_patient(patient_id: str) -> bool:
    patient_id = (patient_id or "").strip()
    if not patient_id:
        return False

    data = load_ad_test_store()
    patients = _ensure_patients(data)
    patient = patients.pop(patient_id, None)
    if not patient:
        return False

    session_ids = list(patient.get("sessionIds") or [])
    sessions = _ensure_sessions(data)
    active_map = _ensure_active_map(data)

    for session_id in session_ids:
        session = sessions.pop(session_id, None)
        if not session:
            continue
        for user_id, active_session_id in list(active_map.items()):
            if active_session_id == session_id:
                active_map.pop(user_id, None)

    patient_index = _ensure_patient_index(data)
    patient_index.pop(patient_id, None)

    save_ad_test_store(data)

    patient_file = AD_TEST_PATIENTS_DIR / f"{safe_storage_name(patient_id)}.json"
    if patient_file.exists():
        patient_file.unlink()
    patient_dir = AD_TEST_PATIENTS_DIR / safe_storage_name(patient_id)
    if patient_dir.exists():
        shutil.rmtree(patient_dir, ignore_errors=True)
    return True
