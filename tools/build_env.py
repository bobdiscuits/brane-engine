"""Produce Rust artifacts without embedding the local checkout or registry path."""
import os
from pathlib import Path


def cargo_environment(root, *, target=None):
    env = os.environ.copy()
    if target is not None:
        env["CARGO_TARGET_DIR"] = str(target)
    if "CARGO_ENCODED_RUSTFLAGS" not in env and "RUSTFLAGS" not in env:
        # Rust uses the last matching prefix. Home often contains both the
        # checkout and Cargo, and a developer can put Cargo inside a checkout.
        paths = [(Path.home(), "/user"), (root, "/brane"),
                 (Path(env.get("RUSTUP_HOME", Path.home()/".rustup")), "/rustup"),
                 (Path(env.get("CARGO_HOME", Path.home()/".cargo")), "/cargo")]
        paths.sort(key=lambda item: len(item[0].parts))
        env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(
            f"--remap-path-prefix={src}={dst}" for src, dst in paths)
    return env
