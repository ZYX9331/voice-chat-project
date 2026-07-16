import csv
import json

from app.core.config import RESEARCH_MANIFEST_DIR, RESEARCH_METADATA_DIR

_METADATA_COLUMNS = [
    "sample_id",
    "user_id",
    "session_id",
    "message_id",
    "audio_id",
    "created_at",
    "prompt_mode",
    "transcript_text",
    "raw_audio_path",
    "normalized_audio_path",
    "session_title",
]


def build_manifest_record(
    *,
    sample_id: str,
    user_id: str,
    session_id: str,
    message_id: str,
    audio_id: str | None,
    created_at: str | None,
    prompt_mode: str | None,
    input_type: str | None,
    raw_audio_path: str,
    normalized_audio_path: str,
    transcript_text: str | None,
    transcript_source: str = "sauc",
    transcript_status: str = "ok",
    session_title: str | None = None,
    initiative_context: str | None = None,
    topic_type: str | None = None,
    label: str | None = None,
    label_source: str | None = None,
    split: str | None = None,
    qc_status: str | None = None,
    notes: str | None = None,
) -> dict:
    return {
        "sample_id": sample_id,
        "user_id": user_id,
        "session_id": session_id,
        "message_id": message_id,
        "audio_id": audio_id,
        "created_at": created_at,
        "prompt_mode": prompt_mode,
        "input_type": input_type,
        "raw_audio_path": raw_audio_path,
        "normalized_audio_path": normalized_audio_path,
        "transcript_text": transcript_text,
        "transcript_source": transcript_source,
        "transcript_status": transcript_status,
        "session_title": session_title,
        "initiative_context": initiative_context,
        "topic_type": topic_type,
        "label": label,
        "label_source": label_source,
        "split": split,
        "qc_status": qc_status,
        "notes": notes,
    }


def append_manifest_record(record: dict):
    RESEARCH_MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = RESEARCH_MANIFEST_DIR / "master_manifest.jsonl"
    sample_id = (record.get("sample_id") or "").strip()
    if sample_id and manifest_path.exists():
        with manifest_path.open("r", encoding="utf-8") as f:
            for line in f:
                try:
                    existing = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if (existing.get("sample_id") or "").strip() == sample_id:
                    return
    payload = json.dumps(record, ensure_ascii=False)
    with manifest_path.open("a", encoding="utf-8") as f:
        f.write(payload + "\n")


def upsert_metadata_csv(record: dict):
    RESEARCH_METADATA_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = RESEARCH_METADATA_DIR / "utterances.csv"
    rows_by_id: dict[str, dict] = {}

    if csv_path.exists():
        with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                sample_id = (row.get("sample_id") or "").strip()
                if sample_id:
                    rows_by_id[sample_id] = row

    sample_id = (record.get("sample_id") or "").strip()
    if not sample_id:
        return

    row = {col: "" for col in _METADATA_COLUMNS}
    for col in _METADATA_COLUMNS:
        value = record.get(col, "")
        row[col] = "" if value is None else str(value)
    rows_by_id[sample_id] = row

    def write_csv(target_path):
        with target_path.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=_METADATA_COLUMNS)
            writer.writeheader()
            for key in sorted(rows_by_id.keys()):
                writer.writerow(rows_by_id[key])

    try:
        write_csv(csv_path)
    except PermissionError as e:
        pending_path = RESEARCH_METADATA_DIR / "utterances.pending.csv"
        write_csv(pending_path)
        print(
            "utterances_csv_locked",
            {"file": str(csv_path), "pending": str(pending_path), "error": str(e)},
        )

