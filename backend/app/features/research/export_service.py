import csv
import json
import shutil
import zipfile
from datetime import datetime
from pathlib import Path

from app.core.config import RESEARCH_DATA_DIR, RESEARCH_MANIFEST_DIR, RESEARCH_EXPORTS_DIR

_EXPORT_MANIFEST_FIELDS = [
    "sample_id",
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

_EXPORT_METADATA_COLUMNS = [
    "sample_id",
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

_EXPORT_PROMPT_MODE = "companion"


def _read_master_manifest() -> list[dict]:
    manifest_path = RESEARCH_MANIFEST_DIR / "master_manifest.jsonl"
    if not manifest_path.exists():
        return []
    records: list[dict] = []
    with manifest_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return records


def _ensure_export_dir() -> Path:
    RESEARCH_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    export_dir = RESEARCH_EXPORTS_DIR / f"export_{ts}"
    if not export_dir.exists():
        export_dir.mkdir(parents=True, exist_ok=True)
        return export_dir
    for i in range(1, 1000):
        candidate = RESEARCH_EXPORTS_DIR / f"export_{ts}_{i:03d}"
        if not candidate.exists():
            candidate.mkdir(parents=True, exist_ok=True)
            return candidate
    raise RuntimeError("unable to allocate export directory")


def _resolve_export_paths(record: dict) -> dict:
    session_id = (record.get("session_id") or "unknown").strip() or "unknown"
    message_id = (record.get("message_id") or "unknown").strip() or "unknown"
    raw_rel = Path("raw_audio") / session_id / f"{message_id}.webm"
    normalized_rel = (
        Path("normalized_audio")
        / "wav16k_mono"
        / session_id
        / f"{message_id}.wav"
    )
    return {
        "raw_audio_path": raw_rel.as_posix(),
        "normalized_audio_path": normalized_rel.as_posix(),
    }


def _copy_if_exists(src: Path, dest: Path) -> bool:
    if not src.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)
    return True


def _build_export_record(record: dict, export_paths: dict) -> dict:
    payload = {}
    for key in _EXPORT_MANIFEST_FIELDS:
        payload[key] = record.get(key)
    payload["raw_audio_path"] = export_paths.get("raw_audio_path") or ""
    payload["normalized_audio_path"] = export_paths.get("normalized_audio_path") or ""
    return payload


def _write_manifest(export_dir: Path, records: list[dict]):
    manifest_path = export_dir / "manifest.jsonl"
    with manifest_path.open("w", encoding="utf-8") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")


def _write_metadata(export_dir: Path, records: list[dict]):
    csv_path = export_dir / "metadata.csv"
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=_EXPORT_METADATA_COLUMNS)
        writer.writeheader()
        for record in records:
            row = {col: record.get(col, "") or "" for col in _EXPORT_METADATA_COLUMNS}
            writer.writerow(row)


def _write_readme(export_dir: Path, summary: dict):
    readme_path = export_dir / "README.txt"
    lines = [
        "Companion research materials export",
        "",
        f"瀵煎嚭鏃堕棿: {summary.get('exported_at')}",
        "Purpose: export companion-mode speech assets for downstream research usage.",
        "",
        "Directory layout:",
        "  manifest.jsonl",
        "  metadata.csv",
        "  README.txt",
        "  raw_audio/",
        "    <session_id>/<message_id>.webm",
        "  normalized_audio/",
        "    wav16k_mono/<session_id>/<message_id>.wav",
        "",
        "manifest.jsonl 瀛楁璇存槑:",
        "  sample_id, session_id, message_id, audio_id, created_at, prompt_mode,",
        "  transcript_text, raw_audio_path, normalized_audio_path, session_title",
        "",
        "metadata.csv fields:",
        "  sample_id, session_id, message_id, audio_id, created_at, prompt_mode,",
        "  transcript_text, raw_audio_path, normalized_audio_path, session_title",
        "",
        "Notes:",
        "- raw_audio_path and normalized_audio_path are relative to the export root.",
        "- This export is limited to prompt_mode=companion.",
        "- It excludes AD screening and diagnostic records.",
        "- This export currently contains speech assets only and excludes labels, QC, and split metadata.",
        "",
        f"鏍锋湰鎬绘暟: {summary.get('total', 0)}",
        f"raw_audio missing: {summary.get('missing_raw', 0)}",
        f"normalized_audio missing: {summary.get('missing_normalized', 0)}",
    ]
    with readme_path.open("w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def export_research_materials() -> dict:
    records = [
        record
        for record in _read_master_manifest()
        if (record.get("prompt_mode") or "").strip() == _EXPORT_PROMPT_MODE
    ]
    export_dir = _ensure_export_dir()

    missing_raw = 0
    missing_normalized = 0
    export_records: list[dict] = []

    for record in records:
        export_paths = _resolve_export_paths(record)
        raw_src = RESEARCH_DATA_DIR / (record.get("raw_audio_path") or "")
        raw_dest = export_dir / export_paths["raw_audio_path"]
        if not _copy_if_exists(raw_src, raw_dest):
            missing_raw += 1
            export_paths["raw_audio_path"] = ""

        normalized_src = RESEARCH_DATA_DIR / (record.get("normalized_audio_path") or "")
        normalized_dest = export_dir / export_paths["normalized_audio_path"]
        if not _copy_if_exists(normalized_src, normalized_dest):
            missing_normalized += 1
            export_paths["normalized_audio_path"] = ""

        export_records.append(_build_export_record(record, export_paths))

    _write_manifest(export_dir, export_records)
    _write_metadata(export_dir, export_records)
    _write_readme(
        export_dir,
        {
            "exported_at": datetime.now().isoformat(),
            "total": len(export_records),
            "missing_raw": missing_raw,
            "missing_normalized": missing_normalized,
        },
    )

    return {
        "export_dir": str(export_dir),
        "total": len(export_records),
        "missing_raw": missing_raw,
        "missing_normalized": missing_normalized,
    }


def build_materials_zip(export_dir: Path) -> Path:
    if not export_dir.exists() or not export_dir.is_dir():
        raise RuntimeError(f"export dir not found: {export_dir}")
    zip_path = export_dir.parent / f"{export_dir.name}.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in export_dir.rglob("*"):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(export_dir)
            arcname = (Path(export_dir.name) / rel).as_posix()
            zf.write(file_path, arcname=arcname)
    return zip_path


def export_materials_zip() -> dict:
    export_result = export_research_materials()
    export_dir = Path(export_result["export_dir"])
    zip_path = build_materials_zip(export_dir)
    return {
        "export_dir": export_result["export_dir"],
        "zip_path": str(zip_path),
        "zip_name": zip_path.name,
        "total": export_result.get("total", 0),
        "missing_raw": export_result.get("missing_raw", 0),
        "missing_normalized": export_result.get("missing_normalized", 0),
    }

