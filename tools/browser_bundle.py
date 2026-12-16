# SPDX-License-Identifier: MPL-2.0
"""Build a portable offline browser preview and its matching source from HEAD."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from release_source import ROOT, package
from verify_preview import PREVIEWS, verify


def bundle():
    source = package(ROOT)
    with ZipFile(BytesIO(source)) as archive:
        # Never mix working files, local vaults or a different source revision
        # into the package. The verifier must see the same reviewed files.
        for item in archive.namelist():
            relative = item.removeprefix("Brane/")
            path = ROOT / relative
            if (path.is_symlink() or not path.resolve().is_relative_to(ROOT)
                    or path.read_bytes() != archive.read(item)):
                raise ValueError(f"Checkout differs from packaged source at {relative}")
        verify()
        entries = {name: archive.read("Brane/preview/" + name)
                   for name in ("START-HERE.txt", *PREVIEWS, "Trestle.zip", "Aftershift.zip")}
        for name in ("LICENSE", "LICENSING.md", "NOTICES.txt"):
            entries[name] = archive.read("Brane/" + name)
    entries["Brane-Source.zip"] = source
    entries["SHA256SUMS"] = "".join(
        f"{sha256(data).hexdigest()}  {name}\n" for name, data in entries.items()
    ).encode("ascii")
    out = BytesIO()
    with ZipFile(out, "w") as archive:
        for name, data in entries.items():
            info = ZipInfo("Brane/" + name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    return out.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        data = bundle()
        with args.output.open("xb") as target:
            target.write(data)
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        parser.error(str(error))
    print(sha256(data).hexdigest(), args.output.name)
