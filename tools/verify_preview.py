"""Check the reviewed previews using Python 3.11+ and no third-party modules."""
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import tomllib
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PREVIEWS = ("Brane.html", "Cases.html", "History.html")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def manifest_version():
    versions = set()
    for folder in (ROOT, ROOT / "store"):
        manifest = tomllib.loads((folder / "Cargo.toml").read_text("utf-8"))["package"]
        require(manifest.get("license") == "MPL-2.0", "Expected MPL-2.0 in Cargo metadata")
        versions.add(manifest["version"])
        require(manifest.get("publish") is False, "Cargo publication must be disabled")
        for pkg in tomllib.loads((folder / "Cargo.lock").read_text("utf-8"))["package"]:
            if pkg["name"] in ("brane", "brane-store"):
                versions.add(pkg["version"])
    require(len(versions) == 1, "Version mismatch in Cargo metadata")
    return versions.pop()


def decode(blob):
    return base64.b64decode(blob, validate=True)


def verify():
    version = manifest_version()
    require(sha256((ROOT / "LICENSE").read_bytes()).hexdigest() ==
            "3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04",
            "Expected the unmodified Mozilla Public License 2.0")
    require("SPDX-License-Identifier: MPL-2.0" in (ROOT / "LICENSING.md").read_text("utf-8"),
            "Missing project license notice")
    require((ROOT / "NOTICES.txt").stat().st_size > 0, "Missing third-party notices")
    directory = ROOT / "preview"
    records = (directory / "SHA256SUMS").read_text("utf-8").splitlines()
    require(len(records) == len(PREVIEWS) + 2, "Unexpected checksum list")
    for name, line in zip(PREVIEWS, records):
        path = directory / name
        require(not path.is_symlink(), f"Refusing linked preview {name}")
        raw = path.read_bytes()
        digest = sha256(raw).hexdigest()
        require(line == f"{digest}  {name}", f"Incorrect digest for {name}")
        header = raw.split(b"</head>", 1)[0]
        require(b"SPDX-License-Identifier: MPL-2.0" in header and b"Brane-Source.zip" in header,
                f"Missing license or source information in {name}")
        require(f'name="brane-version" content="{version}"'.encode() in header, f"Version mismatch in {name}")
        require(b"default-src 'none'" in header and b"script-src 'unsafe-inline'" not in header,
                f"Unexpected content policy in {name}")
        scripts = re.findall(rb"<script(?: [^>]*)?>(.*?)</script>", raw, re.S)
        hashes = re.findall(rb"'sha256-([^']+)'", header)
        require(len(scripts) == (1 if name == "Cases.html" else 2)
                and [sha256(s).digest() for s in scripts] == [decode(h) for h in hashes],
                f"Script policy mismatch in {name}")
        if name == "Brane.html":
            require(b'const bundle = "' not in raw, "Embedded private snapshot")
            binaries = re.findall(rb"decodeBytes\('(AGFzbQ[A-Za-z0-9+/=]+)'\)", scripts[0])
            require(len(binaries) == 1, "Unexpected engine count")
            wasm = decode(binaries[0])
            require(sha256(wasm).hexdigest() in (ROOT / "build.py").read_text("utf-8"), "Unknown engine")
            samples = json.loads((ROOT / "demo-manifest.json").read_bytes())
            for file, expected in samples.items():
                require(sha256((ROOT / "demo" / file).read_bytes()).hexdigest() == expected, "Sample mismatch")
            def read_json(key):
                require(scripts[0].count(key) == 1, "Unexpected sample markers")
                return json.JSONDecoder().raw_decode(scripts[0].split(key)[1].decode())[0]
            notes = read_json(b'const example = ')
            songs = read_json(b'const sampleSongs = ')
            embedded = {row["path"]: sha256(row["text"].encode()).hexdigest() for row in notes}
            embedded.update({row["path"]: sha256(decode(row["bytes"])).hexdigest() for row in songs})
            require(len(notes) + len(songs) == len(samples) and embedded == samples, "Unexpected embedded samples")
            require(read_json(b'const exampleMap = ') == json.loads((ROOT / "store/example.brane-map.json").read_bytes()),
                    "Unexpected embedded map")
        if name == "History.html":
            journal = json.loads(scripts[0])
            require(len(journal["events"]) == 6, "Unexpected archive")
            with ZipFile(BytesIO(decode(raw.split(b'data:application/zip;base64,', 1)[1].split(b'"', 1)[0]))) as z:
                require(z.testzip() is None and len(z.infolist()) == 7, "Invalid sample ZIP")
        if name == "Cases.html":
            result = json.JSONDecoder().raw_decode(scripts[0].split(b"const data = ", 1)[1].decode())[0]
            require([r["connected"] for r in result["revisions"]] == [True, True, True, False, True, True],
                    "Unexpected case timeline")
        print("PASS", name, version, digest)
    sample = directory / "Trestle.zip"
    require(not sample.is_symlink() and records[-2] == sha256(sample.read_bytes()).hexdigest() + "  Trestle.zip",
            "Incorrect Trestle checksum")
    with ZipFile(sample) as z:
        require(len(z.infolist()) == len(set(z.namelist())) == 1280
                and all(re.fullmatch(r"(?:[A-Za-z0-9-]+/)+[A-Za-z0-9-]+[.]md", n) for n in z.namelist())
                and sum(i.file_size for i in z.infolist()) < 40 * 1024 * 1024
                and z.testzip() is None, "Invalid dispatches")
    print("PASS", records[-2])
    sample = directory / "Aftershift.zip"
    require(not sample.is_symlink() and records[-1] == sha256(sample.read_bytes()).hexdigest() + "  Aftershift.zip",
            "Incorrect Aftershift checksum")
    with ZipFile(sample) as z:
        require(len(z.infolist()) == len(set(z.namelist())) == 8
                and all(re.fullmatch(r"[A-Za-z]+/[A-Za-z0-9 -]+[.]md", n) for n in z.namelist())
                and sum(i.file_size for i in z.infolist()) < 65536
                and z.testzip() is None, "Invalid dated sample")
    print("PASS", records[-1])
    return wasm


if __name__ == "__main__":
    verify()
