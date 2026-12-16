//! A narrow, single-threaded SQLite adapter. All user values go through bindings.
//! No callbacks cross the ABI. The statements borrow the connection, and the
//! step loop copies all SQLite-owned values before returning to the caller.
use crate::Res;
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::Path,
    ptr,
};

type Handle = *mut c_void;
type Destructor = Option<unsafe extern "C" fn(*mut c_void)>;
type Callback =
    Option<unsafe extern "C" fn(Handle, c_int, *mut *mut c_char, *mut *mut c_char) -> c_int>;

#[link(name = "sqlite3")]
extern "C" {
    fn sqlite3_open_v2(
        path: *const c_char,
        db: *mut Handle,
        flags: c_int,
        vfs: *const c_char,
    ) -> c_int;
    fn sqlite3_close_v2(db: Handle) -> c_int;
    fn sqlite3_busy_timeout(db: Handle, millis: c_int) -> c_int;
    fn sqlite3_errmsg(db: Handle) -> *const c_char;
    fn sqlite3_exec(
        db: Handle,
        sql: *const c_char,
        callback: Callback,
        data: Handle,
        error: *mut *mut c_char,
    ) -> c_int;
    fn sqlite3_prepare_v2(
        db: Handle,
        sql: *const c_char,
        len: c_int,
        stmt: *mut Handle,
        tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_bind_parameter_count(s: Handle) -> c_int;
    fn sqlite3_bind_null(s: Handle, p: c_int) -> c_int;
    fn sqlite3_bind_int64(s: Handle, p: c_int, value: i64) -> c_int;
    fn sqlite3_bind_text(
        s: Handle,
        p: c_int,
        text: *const c_char,
        size: c_int,
        d: Destructor,
    ) -> c_int;
    fn sqlite3_step(s: Handle) -> c_int;
    fn sqlite3_column_type(s: Handle, i: c_int) -> c_int;
    fn sqlite3_column_text(s: Handle, i: c_int) -> *const u8;
    fn sqlite3_column_bytes(s: Handle, i: c_int) -> c_int;
    fn sqlite3_column_int64(s: Handle, i: c_int) -> i64;
    fn sqlite3_column_count(s: Handle) -> c_int;
    fn sqlite3_reset(s: Handle) -> c_int;
    fn sqlite3_clear_bindings(s: Handle) -> c_int;
    fn sqlite3_finalize(s: Handle) -> c_int;
}

pub enum Param<'a> {
    I(i64),
    S(&'a str),
    Null,
}
pub use Param::*;

pub struct Db(Handle);
pub struct Statement<'db> {
    db: &'db Db,
    raw: Handle,
}
pub struct Row<'stmt, 'db>(&'stmt Statement<'db>);

impl Db {
    /// Caller creates a new file exclusively before opening it. Never let
    /// SQLite create a file as a side effect of a mistyped query path.
    pub fn open(file: &Path, write: bool) -> Res<Self> {
        const READONLY: i32 = 1;
        const READWRITE: i32 = 2;
        const NOFOLLOW: i32 = 0x0100_0000;
        let path = CString::new(file.to_str().ok_or("Invalid database path")?)?;
        let mut db = ptr::null_mut();
        let flags = NOFOLLOW | if write { READWRITE } else { READONLY };
        // SAFETY: CString lives through open, db is a valid out pointer.
        let status = unsafe { sqlite3_open_v2(path.as_ptr(), &mut db, flags, ptr::null()) };
        if db.is_null() {
            return Err("SQLite could not allocate a connection".into());
        }
        let db = Self(db);
        db.ok(status)?;
        // SAFETY: Db owns a valid connection until drop.
        db.ok(unsafe { sqlite3_busy_timeout(db.0, 3500) })?;
        db.batch("PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")?;
        Ok(db)
    }
    fn ok(&self, code: c_int) -> Res<()> {
        if code == 0 {
            Ok(())
        } else {
            // SAFETY: The connection is live. Copy the message before the next call.
            let msg = unsafe { CStr::from_ptr(sqlite3_errmsg(self.0)) }.to_string_lossy();
            Err(format!("SQLite ({code}): {msg}").into())
        }
    }
    /// Only for trusted static SQL. No user-controlled fragments.
    pub fn batch(&self, sql: &'static str) -> Res<()> {
        let sql = CString::new(sql)?;
        // SAFETY: null options disable callbacks and ownership of error strings.
        self.ok(unsafe {
            sqlite3_exec(self.0, sql.as_ptr(), None, ptr::null_mut(), ptr::null_mut())
        })
    }
    pub fn prepare(&self, sql: &str) -> Res<Statement<'_>> {
        let sql = CString::new(sql)?;
        let mut raw = ptr::null_mut();
        // SAFETY: valid null-terminated input, output pointer and live db.
        self.ok(unsafe {
            sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut raw, ptr::null_mut())
        })?;
        if raw.is_null() {
            return Err("Empty SQL statement".into());
        }
        Ok(Statement { db: self, raw })
    }
    pub fn scalar(&self, sql: &str) -> Res<i64> {
        self.prepare(sql)?
            .one(&[], |r| r.int(0))?
            .ok_or_else(|| "Missing scalar".into())
    }
    pub fn tx<T>(&self, write: bool, f: impl FnOnce() -> Res<T>) -> Res<T> {
        self.batch(if write { "BEGIN IMMEDIATE" } else { "BEGIN" })?;
        match f() {
            Ok(result) => {
                self.batch("COMMIT")?;
                Ok(result)
            }
            Err(e) => {
                self.batch("ROLLBACK")?;
                Err(e)
            }
        }
    }
}
impl Drop for Db {
    fn drop(&mut self) {
        // SAFETY: every statement borrows Db. No statements remain on drop.
        unsafe {
            sqlite3_close_v2(self.0);
        }
    }
}
impl Drop for Statement<'_> {
    fn drop(&mut self) {
        // SAFETY: raw belongs to this Statement alone.
        unsafe {
            sqlite3_finalize(self.raw);
        }
    }
}

// Never let a SQLITE_STATIC binding outlive the borrowed parameter. This guard
// is local to query() and runs even on a conversion error or unwinding.
struct Reset(Handle);
impl Drop for Reset {
    fn drop(&mut self) {
        // SAFETY: query holds exclusive access to a live statement.
        unsafe {
            sqlite3_reset(self.0);
            sqlite3_clear_bindings(self.0);
        }
    }
}
impl Statement<'_> {
    pub fn query(
        &mut self,
        params: &[Param<'_>],
        mut f: impl FnMut(&Row<'_, '_>) -> Res<()>,
    ) -> Res<()> {
        let _reset = Reset(self.raw);
        // SAFETY: raw remains uniquely borrowed until the reset guard clears
        // all bindings. Each string has an explicit byte count and is valid UTF-8.
        unsafe {
            if sqlite3_bind_parameter_count(self.raw) as usize != params.len() {
                return Err("Wrong parameter count".into());
            }
            for (index, value) in params.iter().enumerate() {
                let p = (index + 1) as i32;
                self.db.ok(match value {
                    I(n) => sqlite3_bind_int64(self.raw, p, *n),
                    S(text) => sqlite3_bind_text(
                        self.raw,
                        p,
                        text.as_ptr().cast(),
                        text.len().try_into()?,
                        None,
                    ),
                    Null => sqlite3_bind_null(self.raw, p),
                })?;
            }
            loop {
                match sqlite3_step(self.raw) {
                    100 => f(&Row(self))?,
                    101 => break,
                    code => self.db.ok(code)?,
                }
            }
        }
        Ok(())
    }
    pub fn one<T>(
        &mut self,
        params: &[Param<'_>],
        f: impl Fn(&Row<'_, '_>) -> Res<T>,
    ) -> Res<Option<T>> {
        let mut value = None;
        self.query(params, |row| {
            if value.is_some() {
                return Err("Expected one row".into());
            }
            value = Some(f(row)?);
            Ok(())
        })?;
        Ok(value)
    }
    pub fn exec(&mut self, params: &[Param<'_>]) -> Res<()> {
        self.query(params, |_| Err("Unexpected result row".into()))
    }
}
impl Row<'_, '_> {
    fn kind(&self, i: c_int) -> Res<c_int> {
        // SAFETY: Row is created only on SQLITE_ROW, before advancing.
        unsafe {
            if !(0..sqlite3_column_count(self.0.raw)).contains(&i) {
                return Err("Column out of bounds".into());
            }
            Ok(sqlite3_column_type(self.0.raw, i))
        }
    }
    pub fn int(&self, i: c_int) -> Res<i64> {
        if self.kind(i)? != 1 {
            return Err("Expected integer".into());
        }
        // SAFETY: Checked INTEGER, within bounds.
        Ok(unsafe { sqlite3_column_int64(self.0.raw, i) })
    }
    pub fn optional(&self, i: c_int) -> Res<Option<String>> {
        if self.kind(i)? == 5 {
            return Ok(None);
        }
        self.text(i).map(Some)
    }
    pub fn text(&self, i: c_int) -> Res<String> {
        if self.kind(i)? != 3 {
            return Err("Expected text".into());
        }
        // SAFETY: Checked TEXT, within bounds. SQLite owns the UTF-8 buffer
        // and guarantees its lifetime until conversion or the next step.
        unsafe {
            let ptr = sqlite3_column_text(self.0.raw, i);
            if ptr.is_null() {
                return Err("Failed to read SQLite text".into());
            }
            let len = sqlite3_column_bytes(self.0.raw, i).try_into()?;
            Ok(std::str::from_utf8(std::slice::from_raw_parts(ptr, len))?.to_owned())
        }
    }
}
