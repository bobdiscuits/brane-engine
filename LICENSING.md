# Brane licensing

**SPDX-License-Identifier: MPL-2.0**

The following notice applies to Brane's original software in the [release inventory](tools/release-files.txt), including the Rust engine, Store, browser and Mac interfaces, bundled views, build tools, tests and example programs.

> This Source Code Form is subject to the terms of the Mozilla Public
> License, v. 2.0. If a copy of the MPL was not distributed with this
> file, You can obtain one at https://mozilla.org/MPL/2.0/.

See [LICENSE](LICENSE) for the full terms. The same license applies to the original accompanying documentation and fictional example materials distributed in this inventory, including generated sample audio and screenshots, to the extent of the contributors' rights. Third-party materials retain their own terms. See [NOTICES.txt](NOTICES.txt). This notice makes no claim over notes, recordings, databases or other content a user imports.

## Getting the source

The sources for [the offline previews](preview/README.md) are in this same revision. The portable browser bundle includes a matching `Brane-Source.zip` alongside the HTML files. Extract that ZIP, open `Brane/DEVELOPER.md` and follow the reproducible build instructions. The notebook embeds a compiled WebAssembly engine, so its HTML alone is insufficient to rebuild the software.

## Redistributing a build

Preserve license and attribution notices. When distributing executables, tell recipients how to obtain the matching covered source, including your changes to covered files, under MPL 2.0. The simplest approach is to include it. Separately authored files containing no covered code may have different terms. See [Mozilla's FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) for examples.
