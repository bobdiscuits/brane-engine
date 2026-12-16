//! A single-threaded JSON boundary. The host fills an owned request buffer and
//! reads the returned bytes before the next call. No arbitrary pointers accepted.
use super::*;
use serde_json::{json, Value};
use std::cell::RefCell;
thread_local! {
    static VAULT: RefCell<Vault>=RefCell::default();
    static INPUT: RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    static OUTPUT: RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
#[derive(Deserialize)]
struct Request {
    op: String,
    #[serde(default)]
    id: usize,
    #[serde(default)]
    end: usize,
    #[serde(default)]
    query: String,
    avoid: Option<usize>,
    known: Option<u32>,
    file: Option<File>,
    files: Option<Vec<File>>,
    #[serde(default)]
    assets: Vec<catalog::Asset>,
    #[serde(default)]
    a: Vec<f32>,
    #[serde(default)]
    b: Vec<f32>,
}
fn run(v: &mut Vault, r: Request) -> Result<Value, String> {
    let i = r.id;
    Ok(match r.op.as_str() {
        "load" => {
            let (next, assets) = Vault::collection(r.files.ok_or("Missing files")?, r.assets);
            *v = next;
            json!(assets)
        }
        "put" => {
            v.put(i, r.file.ok_or("Missing note")?)?;
            json!(true)
        }
        "search" => json!(v.search(&r.query)),
        // A graph only needs unambiguous destinations and tags. Do not transfer
        // the rendered documents, source excerpts or backlinks across the bridge.
        "mapSlice" | "caseSlice" => {
            let board = r.op == "caseSlice";
            let end = i.saturating_add(256).min(v.files.len());
            let items: Vec<_> = (i..end)
                .map(|id| {
                    let links: Vec<_> = v
                        .links(id)
                        .iter()
                        .filter_map(|l| match l.matches.as_slice() {
                            [target] => Some(*target),
                            _ => None,
                        })
                        .collect();
                    let mut row = json!({"tags": v.tags(id), "links": links});
                    if board {
                        row["heading"] = json!(first_heading(&v.files[id].text));
                    }
                    row
                })
                .collect();
            json!({"items": items})
        }
        _ if i >= v.files.len() => return Err("No such note".into()),
        "dated" => v.dated_trace(i, r.end, r.known.unwrap_or(u32::MAX), r.avoid, 4096),
        "related" => discover::related(v, i),
        "compare" => listen::compare(&r.a, &r.b),
        "inspect" => v.inspect(i),
        "graph" | "local" => v.graph(i, r.op == "local"),
        "trace" => json!(v.trace_excluding(i, r.end, r.avoid)),
        "outline" => json!(v.outline_excluding(i, r.end, r.avoid)),
        _ => return Err("Unknown operation".into()),
    })
}
#[no_mangle]
pub extern "C" fn prepare(size: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|b| {
        b.resize(size, 0);
        b.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn dispatch() -> *const u8 {
    let req = INPUT.with_borrow_mut(|b| {
        let data = std::mem::take(b);
        // Large JSON imports allocate thousands of small strings. Repeated
        // 64 KiB WASM memory grows can dominate parse time. Seed dlmalloc
        // once with a bounded, fallible free block for initial large loads.
        // Never do this for audio samples, edits, or a pre-grown instance.
        let size = data.len();
        // This is a hint for our JS host, never a requirement on JSON order.
        // A different layout or allocation failure uses normal gradual growth.
        if size >= 8 * 1024 * 1024
            && data.starts_with(br#"{"op":"load","#)
            && std::arch::wasm32::memory_size(0) < (size / 65536) + 64
        {
            let mut block = Vec::<u8>::new();
            // Capped at the size of the sweep used for 100k synthetic
            // notes. Smaller batches use only a proportional amount.
            let extra = (size.saturating_mul(5) / 2).min(384 * 1024 * 1024);
            if block.try_reserve_exact(extra).is_ok() {
                std::hint::black_box(&block);
            }
        }
        serde_json::from_slice::<Request>(&data)
    });
    let result = req
        .map_err(|e| e.to_string())
        .and_then(|r| VAULT.with_borrow_mut(|v| run(v, r)))
        .unwrap_or_else(|e| json!({"error":e}));
    OUTPUT.with_borrow_mut(|b| {
        *b = serde_json::to_vec(&result).unwrap();
        b.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn length() -> usize {
    OUTPUT.with_borrow(Vec::len)
}

/// Use a separate instance from the notebook so malformed binary tags cannot affect drafts.
#[no_mangle]
pub extern "C" fn read_audio() -> *const u8 {
    let data = INPUT.with_borrow_mut(std::mem::take);
    let tags = audio::metadata(&data);
    OUTPUT.with_borrow_mut(|b| {
        *b = serde_json::to_vec(&tags).unwrap();
        b.as_ptr()
    })
}

/// Accept little-endian float32 PCM, with duration bounded again in Rust.
#[no_mangle]
pub extern "C" fn analyze_audio(rate: u32) -> *const u8 {
    let data = INPUT.with_borrow_mut(std::mem::take);
    let samples: Vec<_> = data
        .chunks_exact(4)
        .take(rate.min(48000) as usize * 30)
        .map(|s| f32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .collect();
    let result = listen::describe(&samples, rate);
    OUTPUT.with_borrow_mut(|b| {
        *b = serde_json::to_vec(&result).unwrap();
        b.as_ptr()
    })
}
