//! Local Markdown history and a disposable SQLite query index.
mod ingest;
mod map;
mod query;
mod reader;
mod recent;
mod snapshot;
mod sqlite;

use serde_json::Value;
use sqlite::Db;
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

type Res<T> = Result<T, Box<dyn std::error::Error>>;
const USAGE: &str = "brane-store import DB FOLDER [--rebind]
brane-store refresh DB PATH.md
brane-store refresh-many DB PATH.md [OTHER.md ...]
brane-store neighborhood DB PATH.md [LIMIT] [--quotes]
brane-store stats DB
brane-store read-request < REQUEST.json
brane-store search DB QUERY [LIMIT [OFFSET]]
brane-store search-at DB REV QUERY [LIMIT [OFFSET]] [--indexed]
brane-store trace DB FROM.md TO.md [REV [--indexed]]
brane-store trace-dated DB FROM.md TO.md REV KNOWN_DAY
brane-store show DB PATH.md [REV]
brane-store history DB PATH.md
brane-store links DB PATH.md
brane-store verify DB
brane-store rebuild DB
brane-store export DB NEW.jsonl
brane-store restore NEW_DB FILE.jsonl

Use a private database path outside the source folder. Quote multi-word queries.
REV is an import revision, not the date described inside a note.
The Markdown files are read-only inputs. The database and exports contain unencrypted private history.";

fn main() {
    let Some(args) = env::args_os()
        .skip(1)
        .map(|arg| arg.into_string().ok())
        .collect::<Option<Vec<_>>>()
    else {
        eprintln!("brane-store: Use UTF-8 command arguments");
        std::process::exit(1);
    };
    if matches!(args.as_slice(), [k] if k == "-V" || k == "--version") {
        println!("brane-store {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if args.is_empty() || matches!(args[0].as_str(), "help" | "-h" | "--help") {
        println!("{USAGE}");
        return;
    }
    match execute(&args) {
        Ok(v) => println!("{v}"),
        Err(e) => {
            eprintln!("brane-store: {e}");
            std::process::exit(1);
        }
    }
}

fn execute(args: &[String]) -> Res<Value> {
    if matches!(args, [k] if k == "read-request") {
        return reader::run(io::stdin().lock());
    }
    let [command, filename, rest @ ..] = args else {
        return Err(USAGE.into());
    };
    let target = canonical_target(Path::new(filename))?;
    let new = absent(&target)?;
    let input = match (command.as_str(), rest) {
        ("import", [folder]) | ("import", [folder, _]) => {
            if rest.get(1).is_some_and(|s| s != "--rebind") {
                return Err(USAGE.into());
            }
            let root = Path::new(folder).canonicalize()?;
            if !root.is_dir() || target.starts_with(&root) {
                return Err("Keep the database outside the Markdown directory".into());
            }
            Some(root)
        }
        ("import", _) => return Err(USAGE.into()),
        ("restore", [_]) if !new => return Err("Restore requires a new database path".into()),
        ("restore", [_]) => None,
        _ if new => return Err("No database at this path. Start with import or restore".into()),
        _ => None,
    };
    let created = new.then(|| Temp::new(&target)).transpose()?;
    let file = created
        .as_ref()
        .map_or(target.as_path(), |t| t.path.as_path());
    let write = matches!(
        command.as_str(),
        "import" | "refresh" | "refresh-many" | "restore" | "rebuild" | "verify"
    );
    let db = Db::open(file, write)?;
    let report = db.tx(write, || {
        if new {
            db.batch(include_str!("schema.sql"))?;
        } else if db.scalar("PRAGMA application_id")? != 0x42524e45
            || db.scalar("PRAGMA user_version")? != 2
        {
            return Err("Expected a brane-store v2 database".into());
        }
        match (command.as_str(), rest) {
            ("import", _) => ingest::sync(&db, input.as_ref().ok_or(USAGE)?, new, rest.len() == 2),
            ("refresh", [_]) => ingest::update(&db, rest, false),
            ("refresh-many", paths) => ingest::update(&db, paths, true),
            ("neighborhood", [path, options @ ..]) => map::neighborhood(&db, path, options),
            ("stats", []) => query::stats(&db),
            ("search", [q, options @ ..]) => {
                let (limit, offset) = pagination(options)?;
                query::search(&db, q, limit, offset)
            }
            ("search-at", [rev, q, options @ ..]) => {
                let indexed = options.last().is_some_and(|s| s == "--indexed");
                let (limit, offset) = pagination(&options[..options.len() - usize::from(indexed)])?;
                if indexed {
                    query::search_at_indexed(&db, rev.parse()?, q, limit, offset)
                } else {
                    query::search_at(&db, rev.parse()?, q, limit, offset)
                }
            }
            ("trace-dated", [from, to, rev, known]) => {
                query::dated(&db, from, to, rev.parse()?, known.parse()?)
            }
            ("trace", [from, to]) => query::trace(&db, from, to),
            ("trace", [from, to, rev]) => query::past_trace(&db, from, to, rev.parse()?),
            ("trace", [from, to, rev, option]) if option == "--indexed" => {
                recent::trace(&db, from, to, rev.parse()?)
            }
            ("show", [path]) => query::show(&db, path, None),
            ("show", [path, rev]) => query::show(&db, path, Some(rev.parse()?)),
            ("history", [path]) => query::history(&db, path),
            ("links", [path]) => query::links(&db, path),
            ("verify", []) => ingest::verify(&db),
            ("rebuild", []) => {
                ingest::rebuild(&db)?;
                ingest::verify(&db)
            }
            ("export", [output]) => snapshot::export(&db, &canonical_target(Path::new(output))?),
            ("restore", [input]) => snapshot::restore(&db, Path::new(input)),
            _ => Err(USAGE.into()),
        }
    })?;
    drop(db);
    if let Some(created) = created {
        created.publish(&target)?;
    }
    Ok(report)
}

fn pagination(options: &[String]) -> Res<(i64, i64)> {
    match options {
        [] => Ok((50, 0)),
        [limit] => Ok((limit.parse()?, 0)),
        [limit, offset] => Ok((limit.parse()?, offset.parse()?)),
        _ => Err(USAGE.into()),
    }
}

fn canonical_target(path: &Path) -> Res<PathBuf> {
    let parent = path.parent().ok_or("Missing parent directory")?;
    let parent = if parent.as_os_str().is_empty() {
        Path::new(".")
    } else {
        parent
    };
    let name = path.file_name().ok_or("Expected a file path")?;
    Ok(parent.canonicalize()?.join(name))
}

fn absent(path: &Path) -> Res<bool> {
    match path.symlink_metadata() {
        Ok(info) if info.is_file() => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if info.nlink() != 1 {
                    return Err("Expected a database with one name".into());
                }
            }
            Ok(false)
        }
        Ok(_) => Err("Expected a regular file or an unused path".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(e.into()),
    }
}

// Stage new files beside the target. A no-replace rename cannot overwrite
// an existing file or strand a published database with two hard links.
struct Temp {
    path: PathBuf,
    file: fs::File,
    installed: bool,
}
impl Temp {
    fn new(target: &Path) -> Res<Self> {
        let unique = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = target.with_file_name(format!(".brane-{}-{unique}", std::process::id()));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path)?;
        Ok(Self {
            path,
            file,
            installed: false,
        })
    }
    fn publish(mut self, target: &Path) -> Res<()> {
        let directory = fs::File::open(target.parent().ok_or("Missing output directory")?)?;
        self.file.sync_all()?;
        rename_new(&self.path, target)?;
        self.installed = true;
        directory.sync_all().map_err(|e| {
            format!(
                "Output installed but directory sync failed. Verify the file before using it. {e}"
            )
        })?;
        Ok(())
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        if !self.installed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn rename_new(src: &Path, dst: &Path) -> io::Result<()> {
    use std::{
        ffi::{c_char, c_int, c_uint, CString},
        os::unix::ffi::OsStrExt,
    };
    let src = CString::new(src.as_os_str().as_bytes())?;
    let dst = CString::new(dst.as_os_str().as_bytes())?;
    #[cfg(target_os = "macos")]
    let rc = {
        extern "C" {
            fn renamex_np(a: *const c_char, b: *const c_char, flags: c_uint) -> c_int;
        }
        const RENAME_EXCL: c_uint = 4;
        // SAFETY: both paths are live C strings. The OS owns the result.
        unsafe { renamex_np(src.as_ptr(), dst.as_ptr(), RENAME_EXCL) }
    };
    #[cfg(target_os = "linux")]
    let rc = {
        extern "C" {
            fn renameat2(
                af: c_int,
                a: *const c_char,
                bf: c_int,
                b: *const c_char,
                flags: c_uint,
            ) -> c_int;
        }
        const AT_FDCWD: c_int = -100;
        const RENAME_NOREPLACE: c_uint = 1;
        // SAFETY: both paths are live C strings. The OS owns the result.
        unsafe {
            renameat2(
                AT_FDCWD,
                src.as_ptr(),
                AT_FDCWD,
                dst.as_ptr(),
                RENAME_NOREPLACE,
            )
        }
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn rename_new(_src: &Path, _dst: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Atomic creation currently supports macOS and Linux",
    ))
}
