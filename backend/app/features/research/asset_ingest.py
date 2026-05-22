import re
import shutil
from pathlib import Path

from app.features.audio.service import convert_webm_to_wav, ensure_ffmpeg
from app.core.config import (
    RESEARCH_DATA_DIR,
    RESEARCH_RAW_AUDIO_DIR,
    RESEARCH_NORMALIZED_AUDIO_DIR,
    RESEARCH_MANIFEST_DIR,
    RESEARCH_METADATA_DIR,
)
from app.features.research.asset_manifest import (
    append_manifest_record,
    build_manifest_record,
    upsert_metadata_csv,
)
from app.features.research.asset_models import ResearchAssetContext

_SAFE_SEGMENT_RE = re.compile(r"[^A-Za-z0-9_-]+")


def ensure_research_dirs():
    RESEARCH_DATA_DIR.mkdir(parents=True, exist_ok=True)
    RESEARCH_RAW_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    RESEARCH_NORMALIZED_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    RESEARCH_MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    RESEARCH_METADATA_DIR.mkdir(parents=True, exist_ok=True)


def _safe_segment(value: str) -> str:
    if not value:
        return "unknown"
    cleaned = _SAFE_SEGMENT_RE.sub("_", value).strip("_")
    return cleaned or "unknown"


def make_sample_id(user_id: str, session_id: str, message_id: str) -> str:
    safe_user = _safe_segment(user_id)
    safe_session = _safe_segment(session_id)
    safe_message = _safe_segment(message_id)
    return f"utt_{safe_user}__{safe_session}__{safe_message}"


def build_research_paths(user_id: str, session_id: str, message_id: str) -> dict:
    ensure_research_dirs()
    safe_user = _safe_segment(user_id)
    safe_session = _safe_segment(session_id)
    safe_message = _safe_segment(message_id)
    sample_id = make_sample_id(user_id, session_id, message_id)

    raw_rel = Path("raw_audio") / safe_user / safe_session / f"{safe_message}.webm"
    normalized_rel = (
        Path("normalized_audio")
        / "wav16k_mono"
        / safe_user
        / safe_session
        / f"{safe_message}.wav"
    )

    raw_abs = RESEARCH_DATA_DIR / raw_rel
    normalized_abs = RESEARCH_DATA_DIR / normalized_rel

    return {
        "sample_id": sample_id,
        "raw_audio_relpath": raw_rel.as_posix(),
        "normalized_audio_relpath": normalized_rel.as_posix(),
        "raw_audio_abspath": str(raw_abs),
        "normalized_audio_abspath": str(normalized_abs),
    }


def copy_raw_audio_to_research_assets(source_path: Path, target_path: Path) -> bool:
    ensure_research_dirs()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    if target_path.exists():
        return False
    if not source_path.exists():
        raise FileNotFoundError(f"source audio not found: {source_path}")
    shutil.copy2(source_path, target_path)
    return True


def export_normalized_wav(source_path: Path, target_path: Path) -> bool:
    ensure_research_dirs()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    if target_path.exists():
        return False
    ensure_ffmpeg()
    convert_webm_to_wav(source_path, target_path)
    return True


def ingest_audio_research_asset(context: ResearchAssetContext) -> dict:
    paths = build_research_paths(context.user_id, context.session_id, context.message_id)
    raw_abs = Path(paths["raw_audio_abspath"])
    normalized_abs = Path(paths["normalized_audio_abspath"])

    copy_raw_audio_to_research_assets(context.stored_path, raw_abs)
    export_normalized_wav(raw_abs, normalized_abs)

    record = build_manifest_record(
        sample_id=paths["sample_id"],
        user_id=context.user_id,
        session_id=context.session_id,
        message_id=context.message_id,
        audio_id=context.audio_id,
        created_at=context.created_at,
        prompt_mode=context.prompt_mode,
        input_type=context.input_type,
        raw_audio_path=paths["raw_audio_relpath"],
        normalized_audio_path=paths["normalized_audio_relpath"],
        transcript_text=context.transcript_text,
        transcript_source=context.transcript_source,
        transcript_status=context.transcript_status,
        session_title=context.session_title,
        initiative_context=None,
        topic_type=None,
        label=None,
        label_source=None,
        split=None,
        qc_status=None,
        notes=None,
    )

    append_manifest_record(record)
    upsert_metadata_csv(record)
    return record

