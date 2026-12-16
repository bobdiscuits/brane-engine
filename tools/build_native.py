"""Build both locked CLIs in separate Cargo roots. Copy only the reported executables."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tomllib

from build_env import cargo_environment

ROOT = Path(__file__).resolve().parents[1]


def build(folder, target, offline=False):
    folder = folder.resolve()
    manifest = folder / "Cargo.toml"
    project = tomllib.loads(manifest.read_text(encoding="utf-8"))["package"]
    name = project["name"]
    # The root uses size optimization and LTO. Store links a differently
    # optimized rlib with the same name. Never let one replace the other.
    env = cargo_environment(ROOT, target=target / name)
    command = ["cargo", "build", "--release", "--locked", "--bin", name,
               "--message-format=json-render-diagnostics"]
    if offline:
        command.append("--offline")
    raw = subprocess.check_output(command, cwd=folder, env=env)
    found = []
    for line in raw.splitlines():
        record = json.loads(line)
        if (record["reason"] == "compiler-artifact" and record.get("executable")
                and record["target"]["name"] == name
                and Path(record["manifest_path"]).resolve() == manifest):
            found.append(Path(record["executable"]))
    if len(found) != 1:
        raise RuntimeError(f"Expected one Cargo executable for {name}")
    binary = found[0]
    data = binary.read_bytes()
    if any(str(path).encode() in data for path in (ROOT, Path.home()) if len(str(path)) > 1):
        raise RuntimeError("A local path was embedded. Check RUSTFLAGS and the toolchain.")
    version = subprocess.check_output([binary, "--version"], text=True).strip()
    if version != name + " " + project["version"]:
        raise RuntimeError("Unexpected executable version")
    return binary


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path, help="new destination directory")
    cli.add_argument("--target-dir", type=Path, default=ROOT/"target"/"native")
    cli.add_argument("--offline", action="store_true")
    args = cli.parse_args()
    if args.output.exists() or args.output.is_symlink():
        cli.error("Choose a new output directory")
    programs = [build(path, args.target_dir.resolve(), args.offline)
                for path in (ROOT, ROOT/"store")]
    args.output.mkdir(parents=True)
    for binary in programs:
        path = args.output / binary.name
        with binary.open("rb") as source, path.open("xb") as out:
            shutil.copyfileobj(source, out)
        path.chmod(0o755)
        print(path)


if __name__ == "__main__":
    main()
