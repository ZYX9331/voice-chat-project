import os
import shutil
import sqlite3
import tarfile
import tempfile
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


BACKEND_DIR = Path(
    os.getenv("VOICE_CHAT_BACKEND_DIR", "/home/ubuntu/voice-chat-project/backend")
)
BACKUP_DIR = Path(
    os.getenv("VOICE_CHAT_BACKUP_DIR", "/home/ubuntu/backups/voice-chat")
)
RETENTION_DAYS = int(os.getenv("VOICE_CHAT_BACKUP_RETENTION_DAYS", "14"))


def backup_sqlite(source: Path, destination: Path) -> None:
    destination.unlink(missing_ok=True)
    source_uri = f"{source.resolve().as_uri()}?mode=ro"
    with (
        closing(sqlite3.connect(source_uri, uri=True)) as source_db,
        closing(sqlite3.connect(destination)) as destination_db,
    ):
        source_db.backup(destination_db)


def prune_old_backups(current_archive: Path) -> None:
    cutoff = time.time() - RETENTION_DAYS * 24 * 60 * 60
    for archive in BACKUP_DIR.glob("voice-chat-data-*.tar.gz"):
        if archive == current_archive:
            continue
        if archive.stat().st_mtime < cutoff:
            archive.unlink()


def main() -> None:
    data_dir = BACKEND_DIR / "data"
    if not data_dir.is_dir():
        raise RuntimeError(f"data directory not found: {data_dir}")

    BACKUP_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(BACKUP_DIR, 0o700)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    archive = BACKUP_DIR / f"voice-chat-data-{timestamp}.tar.gz"
    pending_archive = archive.with_suffix(archive.suffix + ".tmp")

    with tempfile.TemporaryDirectory(dir=BACKUP_DIR) as snapshot_root:
        snapshot_data = Path(snapshot_root) / "data"
        shutil.copytree(
            data_dir,
            snapshot_data,
            ignore=shutil.ignore_patterns("*.tmp"),
        )
        sqlite_source = data_dir / "app.sqlite3"
        if sqlite_source.is_file():
            backup_sqlite(sqlite_source, snapshot_data / "app.sqlite3")

        with tarfile.open(pending_archive, "w:gz") as output:
            output.add(snapshot_data, arcname="data")

    os.chmod(pending_archive, 0o600)
    pending_archive.replace(archive)
    prune_old_backups(archive)
    print(archive)


if __name__ == "__main__":
    main()
