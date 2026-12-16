# Contributing to Brane

Brane is licensed under [MPL 2.0](LICENSE). Submit only material you have the right to contribute under those terms. Identify any third-party material and include its license and attribution. Preserve existing notices. See [licensing and source availability](LICENSING.md).

## Start with a reproducible problem

Give the version, environment, expected behavior and observed result. A three-note fictional vault is often enough to show an ambiguous link or an incorrect route. For a historical bug, include the import order and the revision that gives the wrong answer. Use the [security guidance](SECURITY.md) for sensitive findings.

## Make the smallest testable change

- Keep matching, link resolution and evidence in Rust. Exercise both a fresh index and an incremental edit when changing parser behavior.
- For Store changes, check a current view, at least one earlier view, failure rollback and export followed by restoration to an empty destination.
- For UI changes, cover keyboard use, narrow windows, recovery and an offline profile. Keep application-specific logic out of the shared index.
- For performance claims, record the build digest, fixture, workload and run count. Distinguish one-time import from warm queries. See [the measurements](docs/measurements.md).
- Use generated fixtures. Never commit a real vault, support ticket, recovery file, database, local credential, private log or desktop recording.

## Before review

Run the [build and verification commands](DEVELOPER.md). Review the diff and every new path before changing [the release inventory](tools/release-files.txt). Regenerate changed previews from clean source and compare their contents before updating checksums. Keep third-party notices with bundled code. A successful local build does not authorize a release.
