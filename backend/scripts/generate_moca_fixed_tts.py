import argparse
import asyncio
import shutil
import json
import os
import sys
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
ENV_PATH = BACKEND_DIR / ".env"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def load_powershell_env(env_path: Path) -> None:
    if not env_path.exists():
        return
    loaded_from_file: set[str] = set()
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or not line.startswith("$env:"):
            continue
        key_value = line[5:]
        if "=" not in key_value:
            continue
        key, value = key_value.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        if key and (
            key.startswith("TTS_")
            or key not in os.environ
            or key in loaded_from_file
        ):
            os.environ[key] = value
            loaded_from_file.add(key)


load_powershell_env(ENV_PATH)

import app.core.config as config_module  # noqa: E402
import app.features.tts.service as tts_service_module  # noqa: E402
from app.core.config import TTS_ENCODING, TTS_SEGMENTS_DIR  # noqa: E402


BATTERY_DIR = PROJECT_ROOT / "assessment-banks" / "moca-8.3-mandarin"
MANIFEST_PATH = BATTERY_DIR / "assets" / "tts-prompts" / "fixed-tts-manifest.json"
OUTPUT_DIR = BATTERY_DIR / "assets" / "tts-audio"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate fixed MoCA-8.3-Mandarin TTS assets from the reviewed manifest."
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Actually call the TTS API and write audio files. Without this flag, only preview the plan.",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Overwrite existing audio files.",
    )
    parser.add_argument(
        "--only",
        nargs="*",
        default=[],
        help="Optional list of manifest ids to generate, e.g. --only trail-making bed-copy",
    )
    parser.add_argument(
        "--encoding",
        choices=["mp3", "wav", "ogg", "ogg_opus", "pcm"],
        help="Override output encoding for this generation run only.",
    )
    return parser.parse_args()


def load_manifest() -> list[dict]:
    raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise RuntimeError(f"invalid manifest: {MANIFEST_PATH}")
    return raw


def resolve_extension(encoding_override: str | None = None) -> str:
    encoding = (encoding_override or TTS_ENCODING or "mp3").strip().lower()
    if encoding == "ogg_opus":
        return "ogg"
    if encoding == "wav":
        return "wav"
    if encoding == "ogg":
        return "ogg"
    if encoding == "pcm":
        return "pcm"
    return "mp3"


def apply_encoding_override(encoding_override: str | None) -> None:
    if not encoding_override:
        return
    config_module.TTS_ENCODING = encoding_override
    tts_service_module.TTS_ENCODING = encoding_override


async def generate_one(
    text: str,
    output_path: Path,
    *,
    cache_key: str,
) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    audio_url = await tts_service_module.synthesize_tts_full_text_cached(
        text=text,
        session_id="moca_fixed_tts",
        cache_key=cache_key,
    )
    filename = audio_url.removeprefix("/tts/").strip()
    if not filename:
        raise RuntimeError(f"invalid audio url returned: {audio_url}")
    source_path = TTS_SEGMENTS_DIR / filename
    if not source_path.exists():
        raise RuntimeError(f"tts source file missing: {source_path}")
    shutil.copyfile(source_path, output_path)


def filter_entries(entries: list[dict], only_ids: list[str]) -> list[dict]:
    if not only_ids:
        return entries
    only = {item.strip() for item in only_ids if item.strip()}
    return [entry for entry in entries if str(entry.get("id") or "").strip() in only]


async def run() -> int:
    args = parse_args()
    apply_encoding_override(args.encoding)
    entries = filter_entries(load_manifest(), args.only)
    extension = resolve_extension(args.encoding)

    if not entries:
        print("[info] no entries selected")
        return 0

    print(f"[info] manifest: {MANIFEST_PATH}")
    print(f"[info] output dir: {OUTPUT_DIR}")
    print(f"[info] encoding: {extension}")
    print(f"[info] selected items: {len(entries)}")

    for index, entry in enumerate(entries, start=1):
        entry_id = str(entry.get("id") or "").strip()
        title = str(entry.get("title") or "").strip()
        filename_stem = str(entry.get("filenameStem") or "").strip()
        text = str(entry.get("text") or "").strip()
        if not entry_id or not filename_stem or not text:
            raise RuntimeError(f"manifest entry missing required fields: {entry}")

        output_path = OUTPUT_DIR / f"{filename_stem}.{extension}"
        exists = output_path.exists()

        print(f"[{index:02d}] {entry_id}")
        print(f"     title: {title}")
        print(f"     file : {output_path}")
        print(f"     text : {text}")

        if not args.execute:
            continue

        if exists and not args.overwrite:
            print("     skip : file exists (use --overwrite to replace)")
            continue

        await generate_one(text, output_path, cache_key=f"moca-fixed-{filename_stem}")
        print("     done : generated")

    if not args.execute:
        print("[info] dry run only. Add --execute to actually call TTS.")

    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run()))
