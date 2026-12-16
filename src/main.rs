//! Read-only native vault inspector.
use brane::{audio, catalog::Asset, File, Vault};
use std::{env, fs, io, path::Path};
fn scan(root: &Path, dir: &Path, files: &mut Vec<File>, assets: &mut Vec<Asset>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let e = entry?;
        let path = e.path();
        if e.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let kind = e.file_type()?;
        if kind.is_dir() {
            scan(root, &path, files, assets)?;
            continue;
        }
        if !kind.is_file() {
            continue;
        }
        // Join components instead of replacing literal backslashes on Unix.
        let Some(key) = path
            .strip_prefix(root)
            .map_err(io::Error::other)?
            .iter()
            .map(|part| part.to_str())
            .collect::<Option<Vec<_>>>()
            .map(|parts| parts.join("/"))
        else {
            eprintln!("Skipped non-UTF-8 path {}", path.display());
            continue;
        };
        if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("md"))
        {
            match fs::read_to_string(&path) {
                Ok(text) => files.push(File { path: key, text }),
                Err(e) => eprintln!("Skipped {} ({e})", path.display()),
            }
        } else {
            let ext = path
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            let music = matches!(
                ext.as_str(),
                "mp3"
                    | "m4a"
                    | "mp4a"
                    | "wav"
                    | "aif"
                    | "aiff"
                    | "flac"
                    | "opus"
                    | "ogg"
                    | "aac"
                    | "webm"
                    | "oga"
            );
            if !music
                && !matches!(
                    ext.as_str(),
                    "pdf"
                        | "jpg"
                        | "jpeg"
                        | "png"
                        | "webp"
                        | "gif"
                        | "mp4"
                        | "mov"
                        | "mkv"
                        | "avif"
                )
            {
                continue;
            }
            let mut meta = serde_json::Value::Null;
            if music {
                let tags = e.metadata().and_then(|info| {
                    if info.len() > audio::MAX_AUDIO_BYTES as u64 {
                        return Err(io::Error::other("larger than metadata limit"));
                    }
                    fs::read(&path).map(|b| audio::metadata(&b))
                });
                match tags {
                    Ok(fields) => meta = fields,
                    Err(err) => eprintln!("Indexed {} without tags ({err})", path.display()),
                }
            }
            assets.push(Asset {
                path: key,
                kind: if music { "track" } else { "attachment" }.into(),
                meta,
            });
        }
    }
    Ok(())
}
fn main() -> Result<(), String> {
    let args: Vec<_> = env::args().skip(1).collect();
    let usage =
        "brane FOLDER [search QUERY | related NOTE | trace FROM TO | outline FROM TO | check]";
    if matches!(args.as_slice(), [k] if k == "-V" || k == "--version") {
        println!("brane {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if matches!(args.as_slice(), [k] if k == "-h" || k == "--help") {
        println!("{usage}");
        return Ok(());
    }
    let root = Path::new(args.first().ok_or(usage)?);
    let mut files = vec![];
    let mut assets = vec![];
    scan(root, root, &mut files, &mut assets).map_err(|e| e.to_string())?;
    files.sort_by(|a, b| a.path.cmp(&b.path));
    if files.is_empty() && assets.is_empty() {
        return Err("No supported files found".into());
    }
    assets.sort_by(|a, b| a.path.cmp(&b.path));
    let (v, _) = Vault::collection(files, assets);
    let resolve = |q: &str| {
        v.lookup(q)
            .ok_or_else(|| format!("Missing or ambiguous node: {q}"))
    };
    match args.get(1).map(String::as_str) {
        Some("search") if args.len() > 2 => {
            for i in v.search(&args[2..].join(" ")) {
                println!("{}", v.files[i].path)
            }
        }
        Some("related") if args.len() == 3 => {
            let id = resolve(&args[2])?;
            let related = brane::discover::related(&v, id);
            if let Some(rows) = related.as_array() {
                for row in rows {
                    if let (Some(i), Some(reason)) = (row["id"].as_u64(), row["reason"].as_str()) {
                        println!("{} · {reason}", v.files[i as usize].path);
                    }
                }
            }
        }
        Some("outline") if args.len() == 4 => {
            let a = resolve(&args[2])?;
            let b = resolve(&args[3])?;
            print!(
                "{}",
                v.outline(a, b)
                    .ok_or("Choose two distinct, connected nodes")?
            );
        }
        Some("trace") if args.len() == 4 => {
            let a = resolve(&args[2])?;
            let b = resolve(&args[3])?;
            println!("{}", v.files[a].path);
            for h in v.trace(a, b).ok_or("No path found")? {
                println!(
                    "  {}:{}  {}\n→ {}",
                    v.files[h.source].path,
                    if h.line == 0 {
                        "tags".into()
                    } else {
                        h.line.to_string()
                    },
                    h.quote,
                    v.files[h.to].path
                )
            }
        }
        Some("check") | None => {
            let (mut linked, mut missing, mut ambiguous) = (0, 0, 0);
            for (i, f) in v.files.iter().enumerate() {
                for l in v.links(i) {
                    match l.matches.len() {
                        1 => {
                            linked += 1;
                            continue;
                        }
                        0 => missing += 1,
                        _ => ambiguous += 1,
                    }
                    println!(
                        "{}:{}  {}  {}",
                        f.path,
                        l.line,
                        if l.matches.is_empty() {
                            "unresolved"
                        } else {
                            "ambiguous"
                        },
                        l.target
                    );
                }
            }
            println!(
                "{} nodes · {linked} resolved · {missing} unresolved · {ambiguous} ambiguous",
                v.files.len()
            );
        }
        _ => return Err(usage.into()),
    }
    Ok(())
}
