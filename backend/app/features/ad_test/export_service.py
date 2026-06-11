import csv
import json
import shutil
import wave
import zipfile
from datetime import datetime
from pathlib import Path

from app.core.config import AD_TEST_PATIENTS_DIR, BASE_DIR, DATA_DIR
from app.features.audio.service import convert_webm_to_wav, safe_storage_name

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

_STAGE_MANIFEST_FIELDS = [
    "stage",
    "sample_id",
    "session_id",
    "stage_audio_path",
    "source_message_ids",
    "source_audio_ids",
    "transcript_text",
]

AD_TEST_EXPORTS_DIR = DATA_DIR / "ad_test_exports"


def _safe_segment(value: object) -> str:
    return safe_storage_name(str(value or "unknown"))


def _is_inside(path: Path, base: Path) -> bool:
    try:
        path.relative_to(base)
        return True
    except ValueError:
        return False


def _resolve_stored_audio_path(upload: dict) -> Path | None:
    stored_path = str(upload.get("storedPath") or "").strip()
    if not stored_path:
        return None
    resolved = (BASE_DIR / stored_path).resolve()
    if not _is_inside(resolved, AD_TEST_PATIENTS_DIR.resolve()):
        return None
    return resolved


def _is_patient_audio(upload: dict) -> bool:
    upload_id = str(upload.get("id") or "")
    if upload_id.startswith("prompt_audio_"):
        return False
    if upload.get("promptAction"):
        return False
    return True


def _ensure_export_dir(patient_id: str, session_id: str) -> tuple[Path, str]:
    AD_TEST_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    root_name = (
        f"ad-screening-audio-{_safe_segment(patient_id)}-"
        f"{_safe_segment(session_id)}-{timestamp}"
    )
    export_dir = AD_TEST_EXPORTS_DIR / root_name
    if not export_dir.exists():
        export_dir.mkdir(parents=True, exist_ok=True)
        return export_dir, root_name
    for idx in range(1, 1000):
        candidate_name = f"{root_name}_{idx:03d}"
        candidate = AD_TEST_EXPORTS_DIR / candidate_name
        if not candidate.exists():
            candidate.mkdir(parents=True, exist_ok=True)
            return candidate, candidate_name
    raise RuntimeError("unable to allocate AD screening audio export directory")


def _copy_raw_audio(src: Path | None, dest: Path) -> bool:
    if not src or not src.exists() or not src.is_file():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)
    return True


def _export_normalized_wav(src: Path | None, dest: Path) -> bool:
    if not src or not src.exists() or not src.is_file():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        convert_webm_to_wav(src, dest)
    except Exception:
        if dest.exists():
            dest.unlink(missing_ok=True)
        return False
    return True


def _concat_wavs(sources: list[Path], dest: Path) -> bool:
    usable = [path for path in sources if path.exists() and path.is_file()]
    if not usable:
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        with wave.open(str(usable[0]), "rb") as first:
            params = first.getparams()
            frames = [first.readframes(first.getnframes())]
        for source in usable[1:]:
            with wave.open(str(source), "rb") as current:
                if current.getparams()[:4] != params[:4]:
                    return False
                frames.append(current.readframes(current.getnframes()))
        with wave.open(str(dest), "wb") as out:
            out.setparams(params)
            for frame in frames:
                out.writeframes(frame)
    except Exception:
        if dest.exists():
            dest.unlink(missing_ok=True)
        return False
    return True


def _write_manifest(export_dir: Path, records: list[dict]):
    with (export_dir / "manifest.jsonl").open("w", encoding="utf-8") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")


def _write_metadata(export_dir: Path, records: list[dict]):
    with (export_dir / "metadata.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=_EXPORT_MANIFEST_FIELDS)
        writer.writeheader()
        for record in records:
            writer.writerow({key: record.get(key, "") or "" for key in _EXPORT_MANIFEST_FIELDS})


def _write_stage_manifest(export_dir: Path, records: list[dict]):
    with (export_dir / "stage_manifest.jsonl").open("w", encoding="utf-8") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")


def _write_readme(export_dir: Path, summary: dict):
    lines = [
        "AD screening audio package export",
        "",
        f"exported_at: {summary.get('exported_at')}",
        f"patient_id: {summary.get('patient_id')}",
        f"session_id: {summary.get('session_id')}",
        "",
        "Directory layout:",
        "  manifest.jsonl",
        "  metadata.csv",
        "  stage_manifest.jsonl",
        "  README.txt",
        "  raw_audio/",
        "    <session_id>/stageXX_<message_id>.webm",
        "  normalized_audio/",
        "    wav16k_mono/<session_id>/stageXX_<message_id>.wav",
        "  stage_audio/",
        "    wav16k_mono/<session_id>/stageXX.wav",
        "",
        "manifest.jsonl fields:",
        "  sample_id, session_id, message_id, audio_id, created_at, prompt_mode,",
        "  transcript_text, raw_audio_path, normalized_audio_path, session_title",
        "",
        "Notes:",
        "- This package is scoped to one AD screening session only.",
        "- raw_audio and normalized_audio keep each original patient utterance.",
        "- stage_audio contains derived per-stage WAV concatenations for model input convenience.",
        "- Prompt replay audio is excluded from this patient speech package.",
        "",
        f"sample_count: {summary.get('total', 0)}",
        f"stage_audio_count: {summary.get('stage_audio_total', 0)}",
        f"missing_raw: {summary.get('missing_raw', 0)}",
        f"missing_normalized: {summary.get('missing_normalized', 0)}",
    ]
    with (export_dir / "README.txt").open("w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def _build_zip(export_dir: Path, root_name: str) -> Path:
    zip_path = export_dir.parent / f"{root_name}.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in export_dir.rglob("*"):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(export_dir)
            zf.write(file_path, (Path(root_name) / rel).as_posix())
    return zip_path


def export_ad_test_session_audio_zip(session_detail: dict) -> dict:
    session_id = str(session_detail.get("sessionId") or session_detail.get("id") or "").strip()
    if not session_id:
        raise ValueError("session_id is required")
    patient_id = str(session_detail.get("patientId") or "unknown").strip() or "unknown"
    operator_user_id = str(session_detail.get("operatorUserId") or "unknown").strip() or "unknown"
    session_title = str(session_detail.get("title") or "AD 筛查")
    export_dir, root_name = _ensure_export_dir(patient_id, session_id)

    uploads = [
        upload
        for upload in session_detail.get("audioUploads") or []
        if isinstance(upload, dict) and _is_patient_audio(upload)
    ]
    uploads.sort(key=lambda item: (int(item.get("stage") or 0), str(item.get("createdAt") or "")))

    missing_raw = 0
    missing_normalized = 0
    export_records: list[dict] = []
    normalized_by_stage: dict[int, list[tuple[Path, dict]]] = {}

    for index, upload in enumerate(uploads, start=1):
        stage = int(upload.get("stage") or 0)
        message_id = _safe_segment(upload.get("messageId") or upload.get("id") or f"audio_{index:03d}")
        audio_id = str(upload.get("id") or "").strip()
        source_path = _resolve_stored_audio_path(upload)
        source_suffix = source_path.suffix.lower() if source_path and source_path.suffix else ".webm"
        if source_suffix not in {".webm", ".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac"}:
            source_suffix = ".webm"
        filename_stem = f"stage{stage:02d}_{message_id}" if stage else message_id
        raw_rel = Path("raw_audio") / _safe_segment(session_id) / f"{filename_stem}{source_suffix}"
        normalized_rel = (
            Path("normalized_audio")
            / "wav16k_mono"
            / _safe_segment(session_id)
            / f"{filename_stem}.wav"
        )

        raw_dest = export_dir / raw_rel
        normalized_dest = export_dir / normalized_rel
        export_paths = {
            "raw_audio_path": raw_rel.as_posix(),
            "normalized_audio_path": normalized_rel.as_posix(),
        }

        if not _copy_raw_audio(source_path, raw_dest):
            missing_raw += 1
            export_paths["raw_audio_path"] = ""
        if not _export_normalized_wav(source_path, normalized_dest):
            missing_normalized += 1
            export_paths["normalized_audio_path"] = ""

        sample_id = (
            f"utt_{_safe_segment(patient_id)}__{_safe_segment(session_id)}__"
            f"stage{stage:02d}__{message_id}"
        )
        record = {
            "sample_id": sample_id,
            "session_id": session_id,
            "message_id": message_id,
            "audio_id": audio_id,
            "created_at": upload.get("createdAt"),
            "prompt_mode": "screening",
            "transcript_text": upload.get("transcript"),
            "raw_audio_path": export_paths["raw_audio_path"],
            "normalized_audio_path": export_paths["normalized_audio_path"],
            "session_title": session_title,
        }
        export_records.append(record)
        if export_paths["normalized_audio_path"] and stage:
            normalized_by_stage.setdefault(stage, []).append((normalized_dest, record))

    stage_records: list[dict] = []
    for stage, items in sorted(normalized_by_stage.items()):
        stage_rel = (
            Path("stage_audio")
            / "wav16k_mono"
            / _safe_segment(session_id)
            / f"stage{stage:02d}.wav"
        )
        stage_dest = export_dir / stage_rel
        if not _concat_wavs([path for path, _record in items], stage_dest):
            continue
        records = [record for _path, record in items]
        stage_records.append(
            {
                "stage": stage,
                "sample_id": f"stage_{_safe_segment(session_id)}__stage{stage:02d}",
                "session_id": session_id,
                "stage_audio_path": stage_rel.as_posix(),
                "source_message_ids": ",".join(str(record.get("message_id") or "") for record in records),
                "source_audio_ids": ",".join(str(record.get("audio_id") or "") for record in records),
                "transcript_text": "\n".join(
                    str(record.get("transcript_text") or "").strip()
                    for record in records
                    if str(record.get("transcript_text") or "").strip()
                ),
            }
        )

    _write_manifest(export_dir, export_records)
    _write_metadata(export_dir, export_records)
    _write_stage_manifest(export_dir, stage_records)
    _write_readme(
        export_dir,
        {
            "exported_at": datetime.now().isoformat(),
            "patient_id": patient_id,
            "session_id": session_id,
            "operator_user_id": operator_user_id,
            "total": len(export_records),
            "stage_audio_total": len(stage_records),
            "missing_raw": missing_raw,
            "missing_normalized": missing_normalized,
        },
    )
    zip_path = _build_zip(export_dir, root_name)
    return {
        "export_dir": str(export_dir),
        "zip_path": str(zip_path),
        "zip_name": zip_path.name,
        "total": len(export_records),
        "stage_audio_total": len(stage_records),
        "missing_raw": missing_raw,
        "missing_normalized": missing_normalized,
    }
