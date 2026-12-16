"""Run local Brane checks against fresh builds without replacing developer previews."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from build_env import cargo_environment
from build_native import build, ROOT
from verify_preview import verify, require


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--browser", action="store_true", help="also run both Playwright suites headlessly")
    ap.add_argument("--mac", action="store_true", help="build and self-test the Apple Silicon archive reader")
    ap.add_argument("--offline", action="store_true", help="use an existing Cargo cache only")
    ap.add_argument("--reproduce", action="store_true", help="require exact preview bytes and Rust notices")
    args = ap.parse_args()
    require(__debug__, "Run without Python -O")
    if args.offline:
        os.environ["CARGO_NET_OFFLINE"] = "true"
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    os.environ.setdefault("CARGO_BUILD_JOBS", "2")
    engine = verify()
    ran = []

    def run(*command, env=None, cwd=ROOT, timeout=600):
        name = " ".join(str(x) for x in command)
        print("Running", name, flush=True)
        subprocess.run(command, cwd=cwd, env=env, check=True, timeout=timeout)
        ran.append(name)

    def py(*a, **kw):
        run(sys.executable, "-B", *a, **kw)

    def js(tag, *a):
        run("node", "tests/" + tag + ".cjs", *a)

    with TemporaryDirectory(prefix="brane-check-") as folder:
        work = Path(folder).resolve()
        os.environ["BRANE_TEST_TMPDIR"] = str(work)
        target = work / "cargo"
        reviewed = work / "reviewed.wasm"
        reviewed.write_bytes(engine)
        py("tests/release.py", reviewed)
        py("tests/release-source.py")
        py("examples/trestle.py", "--check", "preview/Trestle.zip")
        py("examples/aftershift.py", "--check", "preview/Aftershift.zip")
        py("examples/history/test_history.py")
        py("store/tests/compression.py")
        py("examples/history/build.py", work / "history")
        for package, code in (("brane", ROOT), ("brane-store", ROOT / "store")):
            env = cargo_environment(ROOT, target=target / package)
            run("cargo", "test", "--locked", "--release", "--", "--include-ignored", "--test-threads=2",
                env=env, cwd=code)
            binary = build(code, target, args.offline)
            if package == "brane":
                run(binary, ROOT / "demo", "check")
            else:
                store = binary
        py("archive/test_reader.py", store)
        py("store/tests/temporal.py", store)
        py("store/tests/dated.py", store)
        py("store/tests/recovery.py", store)
        cases = work / "Cases.html"
        history = work / "history/Brane-History.html"
        py("examples/cases/build.py", store, cases)
        core, studio = work / "Brane-Preview.html", work / "Brane-Studio.html"
        env = {**os.environ, "CARGO_TARGET_DIR": str(target / "wasm")}
        py("build.py", "--core-only", "--output", core, env=env)
        py("build.py", "--output", studio, env=env)
        if args.reproduce:
            py("tools/notices.py", "--check")
            for sample, generated in [("History.html", history), ("Cases.html", cases), ("Brane.html", studio)]:
                require((ROOT / "preview" / sample).read_bytes() == generated.read_bytes(),
                        f"{sample} differs from the release build")
                print("Identical", sample)
        for name in ["extensions", "private-output", "pane-host", "night-graph", "night-graph-render"]:
            js(name)
        js("night-parity", core)
        js("corpus", core, store)
        js("phrases", core, store, *(["--browser", "--varied", "tests/dispatches.cjs"] if args.browser else []))
        if args.browser:
            js("cases-preview", cases)
            js("history-preview", history)
            js("trestle", studio, ROOT / "preview/Trestle.zip")
            js("dated", studio, ROOT / "preview/Aftershift.zip")
            for html in (core, studio):
                for name in ["trace-experiment", "index-map", "current"]:
                    js(name, html)
            for name in ["ingestion", "zip-limits", "night-graph-browser", "edit-live"]:
                js(name, core)
            for name in ["browser", "workspace", "media"]:
                py("tests/" + name + ".py", env={**os.environ, "BRANE_STUDIO": str(studio)})
            for name in ["caseboard", "inspector", "case-load", "marketplace-layout"]:
                js(name, studio)
            for name in ["marketplace", "recovery-live"]:
                js(name, studio, core)
            js("night-recovery", core, studio)
        if args.mac:
            app = work / "Brane Archive.app"
            py("archive/build.py", store, app)
            run(app / "Contents/MacOS/BraneArchive", "--check", timeout=60)
            py("archive/test_cases.py", app)
            if args.browser:
                run("node", "archive/browser.cjs", app)
    print("PASS", len(ran), "local commands and reviewed preview checks")


if __name__ == "__main__":
    main()
