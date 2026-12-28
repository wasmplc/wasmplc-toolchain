//! Every wasm module is built by WasmPLC's `cc` (wasm_cc's module doc), and
//! by no other compiler that happens to be there.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use wasmplc_modkit::wasm_cc::{cc_at, find};

const OURS: &str =
    "clang version 22.1.8\nTarget: wasm32-unknown-wasip1\nWasmPLC's LLVM cc0623ebe938";

/// One test at a time: a program one thread has just written cannot be run
/// while another, starting its own, holds it open ("Text file busy").
fn alone() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(|e| e.into_inner())
}

/// A program named `cc` in `folder` that answers `says`.
fn program(folder: &Path, says: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(folder).unwrap();
    let cc = folder.join("cc");
    std::fs::write(&cc, format!("#!/bin/sh\ncat <<'E'\n{says}\nE\n")).unwrap();
    std::fs::set_permissions(&cc, std::fs::Permissions::from_mode(0o755)).unwrap();
    cc
}

#[test]
fn what_it_says_it_is_is_taken_from_it() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let cc = cc_at(&program(dir.path(), OURS)).unwrap();
    assert_eq!(
        (cc.version.as_str(), cc.commit.as_str()),
        ("22.1.8", "cc0623ebe938")
    );
}

#[test]
fn a_systems_compiler_is_refused_by_what_it_says() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    for theirs in [
        "cc (Ubuntu 11.4.0) 11.4.0",
        "clang version 22.1.8\nTarget: x86_64-linux",
    ] {
        let why = cc_at(&program(dir.path(), theirs)).unwrap_err().to_string();
        assert!(why.contains("is not WasmPLC's cc"), "{why}");
        assert!(why.contains(theirs.lines().next().unwrap()), "{why}");
        assert!(why.contains("WASMPLC_CC"), "{why}");
    }
}

#[test]
fn one_named_is_the_only_one_looked_at_and_none_says_what_to_do() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let beside = dir.path().join("beside");
    program(&beside, OURS);
    assert_eq!(find(None, Some(&beside)).unwrap().binary, beside.join("cc"));
    let why = find(Some(&dir.path().join("none")), Some(&beside))
        .unwrap_err()
        .to_string();
    assert!(why.contains("does not run"), "{why}");
    let why = find(None, Some(dir.path())).unwrap_err().to_string();
    assert!(
        why.contains("no C compiler") && why.contains("WASMPLC_CC"),
        "{why}"
    );
}

/// wasmplc-core's hmi/web/build.sh takes this line with sed (ZIG_VERSION's
/// doc): it stays in that form, on one line.
#[test]
fn the_hmi_build_reads_zigs_version() {
    let source =
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/wasm_cc.rs"))
            .unwrap();
    let line = format!(
        "pub const ZIG_VERSION: &str = \"{}\";",
        wasmplc_modkit::wasm_cc::ZIG_VERSION
    );
    assert!(source.lines().any(|l| l == line), "{line}");
}
