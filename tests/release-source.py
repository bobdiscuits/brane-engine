"""Exercise the source packager on a temporary Git history with synthetic data."""
from io import BytesIO
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from release_source import INVENTORY, package


class ArchiveTest(unittest.TestCase):
    def test_isolation(self):
        with TemporaryDirectory() as temp:
            root = Path(temp).resolve()

            def git(*args):
                subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                                "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args],
                               cwd=root, check=True, stdout=subprocess.DEVNULL)

            def commit():
                git("add", "-f", ".")
                git("commit", "-qm", "fixture")

            git("init", "-q")
            (root / "tools").mkdir()
            (root / INVENTORY).write_text("sample\ntools/release-files.txt\n")
            (root / "MACBOOK.md").write_text("private")
            sample = root / "sample"
            sample.write_text("old")
            commit()
            git("tag", "old")
            sample.write_text("reviewed")
            commit()
            clean = package(root)
            sample.write_text("local changes")
            extra = root / "unreviewed.md"
            extra.write_text("extra")
            self.assertEqual(clean, package(root))
            with ZipFile(BytesIO(clean)) as archive:
                self.assertEqual(archive.namelist(), ["Brane/sample", "Brane/" + INVENTORY])
                self.assertEqual(archive.read("Brane/sample"), b"reviewed")
                self.assertEqual(archive.comment, b"")
            commit()
            with self.assertRaises(ValueError):
                package(root)
            extra.unlink()
            (root / INVENTORY).write_text("MACBOOK.md\nsample\ntools/release-files.txt\n")
            commit()
            with self.assertRaises(ValueError):
                package(root)
            (root / INVENTORY).write_text("sample\ntools/release-files.txt\n")
            sample.unlink()
            sample.symlink_to("MACBOOK.md")
            commit()
            with self.assertRaises(ValueError):
                package(root)


if __name__ == "__main__":
    unittest.main()
