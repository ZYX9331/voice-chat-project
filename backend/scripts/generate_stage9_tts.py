"""
Generate missing Stage 9 abstraction audio files via TTS.
"""
import sys
import shutil
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.features.tts.service import synthesize_tts_full_text_cached

OUTPUT_DIR = (
    Path(__file__).resolve().parents[3]
    / "assessment-banks" / "moca-8.3-mandarin" / "assets" / "tts-audio"
)

FILES = [
    ("09-abstraction-example-correct.mp3", "对的，它们都是水果。"),
    ("09-abstraction-hint.mp3", "告诉我这些东西属于另外哪个类别"),
    ("09-abstraction-example-reveal.mp3", "它们也都是水果，对吧。"),
]

async def main():
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    for filename, text in FILES:
        print(f"Generating {filename}...")
        tts_url = await synthesize_tts_full_text_cached(
            text=text,
            session_id="moca_fixed_tts_stage9",
            cache_key=f"stage9_{filename}",
        )
        # Copy from TTS cache to assessment banks
        tts_filename = tts_url.removeprefix("/tts/").strip()
        src = Path("data/tts_segments") / tts_filename.replace("\\", "/").split("/")[-1]
        dst = OUTPUT_DIR / filename
        if src.exists():
            shutil.copy2(src, dst)
            print(f"  → {dst} ({dst.stat().st_size} bytes)")
        else:
            print(f"  ❌ TTS file not found: {src}")
            # Try looking for it with glob
            for f in src.parent.glob(tts_filename.split("_")[0] + "*"):
                print(f"  Found: {f}")
    print("Done.")

if __name__ == "__main__":
    import asyncio
    asyncio.run(main())
