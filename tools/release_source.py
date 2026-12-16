"""Package the reviewed subset of HEAD without Git metadata or workspace files."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path, PurePosixPath
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
INVENTORY = "tools/release-files.txt"
# Account for every tracked path. New paths need an explicit decision.
PRIVATE = {
    "PRIVATE.md", "MACBOOK.md", "tools/package.py", "tools/push-mac.sh", "tools/window-mac.sh",
    "CORE-REVIEW.md", "GEMINI.md", "tools/gemini_review.py",
    "tools/shared-sources.cjs", "tools/shared-sources.html",
    "ui/marathon.js", "ui/marathon.css", "tests/marathon.cjs",
    "tests/graph.cjs", "tests/cadence.cjs",
}


def git(root, *args):
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=root)


def package(root):
    if Path(git(root, "rev-parse", "--show-toplevel").decode().rstrip()).resolve() != root:
        raise ValueError("Run from a Brane Git checkout")
    tree = git(root, "rev-parse", "HEAD^{tree}").decode().strip()
    files = {}
    for row in git(root, "ls-tree", "-rz", tree).split(b"\0"):
        if not row:
            continue
        metadata, path = row.split(b"\t", 1)
        mode, kind, oid = metadata.decode().split()
        name = path.decode("utf-8")
        if kind != "blob" or mode not in ("100644", "100755"):
            raise ValueError("Only regular files are allowed")
        files[name] = (int(mode, 8), oid)
    if INVENTORY not in files:
        raise ValueError("Missing committed release inventory")

    def read(name):
        return git(root, "cat-file", "blob", files[name][1])

    names = read(INVENTORY).decode("utf-8").splitlines()
    if names != sorted(set(names)) or len({n.casefold() for n in names}) != len(names):
        raise ValueError("Release list must be sorted and unique")
    selected = set(names)
    if INVENTORY not in selected or selected & PRIVATE or selected != set(files) - PRIVATE:
        raise ValueError("Tracked files differ from the reviewed release list")
    out = BytesIO()
    with ZipFile(out, "w") as archive:
        for name in names:
            path = PurePosixPath(name)
            if (not name or path.is_absolute() or str(path) != name or "\\" in name
                    or ":" in name or any(not c.isprintable() for c in name)
                    or any(p.casefold() in {"..", ".git", ".env"} for p in path.parts)):
                raise ValueError("Unsafe path in release list")
            info = ZipInfo("Brane/" + name)
            info.create_system = 3
            info.external_attr = files[name][0] << 16
            archive.writestr(info, read(name), compress_type=ZIP_DEFLATED, compresslevel=9)
    return out.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        data = package(ROOT)
        with args.output.open("xb") as target:
            target.write(data)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.error(str(error))
    print(sha256(data).hexdigest(), args.output.name)
