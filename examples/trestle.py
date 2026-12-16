"""Package only the 1,280 fictional dispatches as a reproducible Brane ZIP."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "history"))
from build import zip_notes


def generate():
    raw = subprocess.check_output(["node", HERE.parent / "tests/dispatches.cjs", "--json"])
    files = json.loads(raw)
    entries = {item["path"]: item["text"].encode() for item in files}
    if len(files) != 1280 or len(entries) != len(files) or not all(
            re.fullmatch(r"(?:[A-Za-z0-9-]+/)+[A-Za-z0-9-]+\.md", path) for path in entries):
        raise ValueError("Unexpected synthetic corpus")
    return zip_notes(entries)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("path", type=Path, help="new file or existing file to check")
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    zipped = generate()
    if args.check:
        if args.path.read_bytes() != zipped:
            cli.error("The demo ZIP does not match the synthetic dispatches")
    else:
        with args.path.open("xb") as out:
            out.write(zipped)
    print(sha256(zipped).hexdigest(), args.path.name)
