//! The one C compiler every wasm module is built with: `cc`, clang and lld
//! of WasmPLC's LLVM, built to WebAssembly (clang/cc.cpp).
//!
//! Every module WasmPLC builds - an ST program, a Python task's MicroPython,
//! a hand-written module - is compiled by it, in a browser and on every
//! server, so a project builds to the same module everywhere, and a module, a
//! benchmark and the AOT code made from it can be compared. A system's own
//! compiler is whatever the distribution ships, and is never used. It brings
//! what the builds need: wasi-libc, compiler-rt and clang's headers.
//!
//! It is found, in this order:
//!
//! 1. `$WASMPLC_CC`: a program that is it;
//! 2. `cc` beside the running program, where an install puts it (a link to
//!    `wasmplc-wasm-tool`, which runs it: wasm-tool/src/named.rs).
//!
//! What is found says what it is (`cc --version`), and one that is not
//! WasmPLC's is refused.

use std::ffi::OsString;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde_json::{json, Value};

use crate::process::Command;

/// The zig that wasmplc-core compiles its screen drawer with (hmi/web), which
/// reads this line. Nothing here uses it, and it goes when that is compiled
/// by `cc` too (TODO.md).
pub const ZIG_VERSION: &str = "0.17.1";

/// No `cc`, or not WasmPLC's.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WasmCcError(String);

impl WasmCcError {
    pub fn message(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for WasmCcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for WasmCcError {}

/// `cc`, and what it says it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cc {
    pub binary: PathBuf,
    /// The LLVM release: "22.1.8".
    pub version: String,
    /// The commit of WasmPLC's LLVM fork, its first twelve digits.
    pub commit: String,
}

/// What a module is compiled for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    /// A module with no imports: no C library.
    Freestanding,
    /// One with wasi-libc.
    Wasi,
}

impl Target {
    fn flags(self) -> &'static [&'static str] {
        match self {
            Target::Freestanding => &["--target=wasm32-unknown-unknown", "-ffreestanding"],
            Target::Wasi => &["--target=wasm32-wasip1"],
        }
    }
}

/// The version and the commit in what `cc --version` says (clang/cc.cpp).
fn said(text: &str) -> Option<(String, String)> {
    let after = |start: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(start))
            .and_then(|rest| rest.split_whitespace().next())
            .map(str::to_owned)
    };
    Some((after("clang version ")?, after("WasmPLC's LLVM ")?))
}

const FIX: &str = "set WASMPLC_CC to WasmPLC's cc: a link named cc to wasmplc-wasm-tool, \
                   beside the toolchain's folder (wasmplc-toolchain's README.md)";

/// The `cc` that is `binary`, or why it is not one.
pub fn cc_at(binary: &Path) -> Result<Cc, WasmCcError> {
    let out = Command::new(binary)
        .arg("--version")
        .output()
        .map_err(|e| WasmCcError(format!("{} does not run: {e} - {FIX}", binary.display())))?;
    let text = String::from_utf8_lossy(&out.stdout);
    match said(&text) {
        Some((version, commit)) if out.status.success() => Ok(Cc {
            binary: binary.to_owned(),
            version,
            commit,
        }),
        _ => Err(WasmCcError(format!(
            "{} is not WasmPLC's cc, which wasm modules are built with{} - {FIX}",
            binary.display(),
            text.lines()
                .chain(String::from_utf8_lossy(&out.stderr).lines())
                .next()
                .map(|line| format!(" (it says: {line})"))
                .unwrap_or_default()
        ))),
    }
}

/// The `cc` of `named` (`$WASMPLC_CC`: the only place looked at when it is
/// set), else the one in `beside`.
pub fn find(named: Option<&Path>, beside: Option<&Path>) -> Result<Cc, WasmCcError> {
    if let Some(named) = named {
        return cc_at(named);
    }
    match beside
        .map(|folder| folder.join("cc"))
        .filter(|cc| cc.is_file())
    {
        Some(cc) => cc_at(&cc),
        None => Err(WasmCcError(format!(
            "no C compiler for wasm modules - {FIX}"
        ))),
    }
}

/// The `cc` this process builds with: found once.
pub fn cc() -> Result<&'static Cc, WasmCcError> {
    static FOUND: OnceLock<Result<Cc, WasmCcError>> = OnceLock::new();
    FOUND
        .get_or_init(|| {
            let named = std::env::var_os("WASMPLC_CC").filter(|v| !v.is_empty());
            let program = std::env::current_exe().ok();
            find(
                named.as_deref().map(Path::new),
                program.as_deref().and_then(Path::parent),
            )
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// The argv prefix that compiles and links C for `target`.
pub fn command(target: Target) -> Result<Vec<OsString>, WasmCcError> {
    let mut argv = vec![cc()?.binary.clone().into_os_string()];
    argv.extend(target.flags().iter().map(OsString::from));
    Ok(argv)
}

/// What compiled a module, for its identity's `toolchain`
/// (wasmplc-core/spec/abi.md §4): for a person, read by nothing that decides.
pub fn identity() -> Result<Value, WasmCcError> {
    let cc = cc()?;
    Ok(json!({"name": "clang", "version": cc.version, "commit": cc.commit}))
}
