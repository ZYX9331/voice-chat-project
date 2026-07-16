from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class ResearchAssetContext:
    user_id: str
    session_id: str
    message_id: str
    audio_id: str | None
    created_at: str | None
    prompt_mode: str | None
    input_type: str | None
    session_title: str | None
    transcript_text: str | None
    stored_path: Path
    transcript_source: str = "sauc"
    transcript_status: str = "ok"
