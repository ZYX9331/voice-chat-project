import json
import os
import sqlite3
import tarfile
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from scripts import backup_server_data


class BackupServerDataTests(unittest.TestCase):
    def test_creates_consistent_archive_and_prunes_expired_backups(self):
        with tempfile.TemporaryDirectory() as root:
            root_path = Path(root)
            backend_dir = root_path / "backend"
            data_dir = backend_dir / "data"
            backup_dir = root_path / "backups"
            data_dir.mkdir(parents=True)
            (data_dir / "users.json").write_text(
                json.dumps({"users": [{"username": "test"}]}),
                encoding="utf-8",
            )
            with closing(sqlite3.connect(data_dir / "app.sqlite3")) as database:
                database.execute("CREATE TABLE patients (id TEXT)")
                database.execute("INSERT INTO patients VALUES ('patient-1')")
                database.commit()

            backup_dir.mkdir()
            expired = backup_dir / "voice-chat-data-expired.tar.gz"
            expired.write_bytes(b"expired")
            old_time = time.time() - 20 * 24 * 60 * 60
            os.utime(expired, (old_time, old_time))

            with (
                patch.object(backup_server_data, "BACKEND_DIR", backend_dir),
                patch.object(backup_server_data, "BACKUP_DIR", backup_dir),
                patch.object(backup_server_data, "RETENTION_DAYS", 14),
            ):
                backup_server_data.main()

            archives = list(backup_dir.glob("voice-chat-data-*.tar.gz"))
            self.assertEqual(len(archives), 1)
            self.assertNotEqual(archives[0], expired)
            with tempfile.TemporaryDirectory() as extracted:
                with tarfile.open(archives[0], "r:gz") as archive:
                    archive.extractall(extracted)
                extracted_data = Path(extracted) / "data"
                self.assertTrue((extracted_data / "users.json").is_file())
                with closing(
                    sqlite3.connect(extracted_data / "app.sqlite3")
                ) as database:
                    self.assertEqual(
                        database.execute("SELECT id FROM patients").fetchone(),
                        ("patient-1",),
                    )


if __name__ == "__main__":
    unittest.main()
