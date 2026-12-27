//! A tool in WebAssembly run as a command: its end, what it sees, and the
//! machine code kept for it.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn runner(folder: &Path, arguments: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_wasmplc-wasm-tool"))
        .args(arguments)
        .current_dir(folder)
        .output()
        .expect("the runner starts")
}

fn tool(folder: &Path, text: &str) -> PathBuf {
    let path = folder.join("tool-1.0.wasm");
    std::fs::write(&path, wat::parse_str(text).unwrap()).unwrap();
    path
}

fn ends_with(code: u32) -> String {
    format!(
        r#"(module (import "wasi_snapshot_preview1" "proc_exit" (func $exit (param i32)))
             (memory (export "memory") 1)
             (func (export "_start") (call $exit (i32.const {code}))))"#
    )
}

/// Ends with the number of folders it was given: WASI numbers them from 3.
const COUNTS_ITS_FOLDERS: &str = r#"(module
    (import "wasi_snapshot_preview1" "proc_exit" (func $exit (param i32)))
    (import "wasi_snapshot_preview1" "fd_prestat_get" (func $folder (param i32 i32) (result i32)))
    (memory (export "memory") 1)
    (func (export "_start") (local $n i32)
      (loop $next
        (if (i32.eqz (call $folder (i32.add (local.get $n) (i32.const 3)) (i32.const 0)))
          (then (local.set $n (i32.add (local.get $n) (i32.const 1))) (br $next))))
      (call $exit (local.get $n))))"#;

fn kept(folder: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|kind| kind == "cwasm"))
        .collect()
}

#[test]
fn its_exit_code_is_the_tools() {
    let folder = tempfile::tempdir().unwrap();
    let tool = tool(folder.path(), &ends_with(3));
    let done = runner(folder.path(), &[tool.to_str().unwrap()]);
    assert_eq!(done.status.code(), Some(3), "{done:?}");
}

#[test]
fn a_tool_that_breaks_is_told_from_one_that_refuses() {
    let folder = tempfile::tempdir().unwrap();
    let text = r#"(module (memory (export "memory") 1) (func (export "_start") unreachable))"#;
    let tool = tool(folder.path(), text);
    let done = runner(folder.path(), &[tool.to_str().unwrap()]);
    assert_eq!(done.status.code(), Some(134), "{done:?}");
    assert!(String::from_utf8_lossy(&done.stderr).contains("unreachable"));
}

#[test]
fn it_sees_its_folder_and_those_of_the_paths_it_is_given() {
    let folder = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    let tool = tool(folder.path(), COUNTS_ITS_FOLDERS);
    let tool = tool.to_str().unwrap();
    let alone = runner(folder.path(), &[tool, "--flag", "beside.wasm"]);
    assert_eq!(alone.status.code(), Some(1), "{alone:?}");
    let given = other.path().join("program.wasm");
    let given = runner(folder.path(), &[tool, "-o", given.to_str().unwrap()]);
    assert_eq!(given.status.code(), Some(2), "{given:?}");
}

#[test]
fn prepared_code_is_run_until_the_tool_is_replaced() {
    let folder = tempfile::tempdir().unwrap();
    let not_prepared = "is not prepared for this machine";
    let said = |done: &Output| String::from_utf8_lossy(&done.stderr).into_owned();

    let path = tool(folder.path(), &ends_with(3));
    let path = path.to_str().unwrap();
    assert!(said(&runner(folder.path(), &[path])).contains(not_prepared));
    assert!(runner(folder.path(), &["--prepare", path]).status.success());
    let first = kept(folder.path());
    assert_eq!(first.len(), 1);
    let done = runner(folder.path(), &[path]);
    assert_eq!((done.status.code(), said(&done)), (Some(3), String::new()));

    // Another tool of the same name: never the code of the one before.
    tool(folder.path(), &ends_with(44));
    let done = runner(folder.path(), &[path]);
    assert_eq!(done.status.code(), Some(44));
    assert!(said(&done).contains(not_prepared));
    assert!(runner(folder.path(), &["--prepare", path]).status.success());
    let second = kept(folder.path());
    assert_eq!(second.len(), 1);
    assert_ne!(first, second);
}

#[test]
fn prepared_code_that_cannot_be_run_here_is_made_again() {
    let folder = tempfile::tempdir().unwrap();
    let path = tool(folder.path(), &ends_with(3));
    let path = path.to_str().unwrap();
    assert!(runner(folder.path(), &["--prepare", path]).status.success());
    std::fs::write(&kept(folder.path())[0], "of another Wasmtime").unwrap();
    assert_eq!(runner(folder.path(), &[path]).status.code(), Some(3));
}

/// What a package holds: made for the kind of CPU, kept at the install.
#[test]
fn code_made_for_this_kind_of_cpu_is_kept_and_other_code_made_again() {
    let folder = tempfile::tempdir().unwrap();
    let path = tool(folder.path(), &ends_with(3));
    let path = path.to_str().unwrap();
    let runs = || {
        let done = runner(folder.path(), &[path]);
        assert_eq!((done.status.code(), &done.stderr[..]), (Some(3), &b""[..]));
    };
    let be_prepared = || {
        let done = runner(folder.path(), &["--be-prepared", path]);
        assert!(done.status.success(), "{done:?}");
        String::from_utf8(done.stdout).unwrap()
    };
    let here = std::env::consts::ARCH;
    let made = runner(folder.path(), &["--prepare-for", here, path]);
    assert!(made.status.success(), "{made:?}");
    runs();
    let packaged = std::fs::read(&kept(folder.path())[0]).unwrap();
    // Left by an earlier package, whose files the server made itself.
    let earlier = folder.path().join("tool-1.0.12-34.000000000.cwasm");
    std::fs::write(&earlier, "code of the one before").unwrap();
    assert_eq!(be_prepared(), "");
    assert!(!earlier.exists());
    assert_eq!(std::fs::read(&kept(folder.path())[0]).unwrap(), packaged);

    std::fs::write(&kept(folder.path())[0], "of another CPU").unwrap();
    assert!(be_prepared().contains("preparing"));
    runs();
    std::fs::remove_file(&kept(folder.path())[0]).unwrap();
    assert!(be_prepared().contains("preparing"));
    runs();
}

/// `bin/<name>`, a link to the runner, with `toolchain/` beside `bin/`.
fn installed_as(name: &str, folder: &Path) -> PathBuf {
    let bin = folder.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir_all(folder.join("toolchain")).unwrap();
    let link = bin.join(name);
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_wasmplc-wasm-tool"), &link).unwrap();
    link
}

/// The toolchain's manifest, as far as a server's compilers read it.
const MANIFEST: &str = r#"{"build": {
    "files": {"cc": {"file": "cc-1a2b.wasm"}, "iecf": {"file": "iecf-cli-3c4d.wasm"},
              "sysroot": {"file": "sysroot-5e6f.pack"}},
    "identity": {"cc": {"compiler": "zig", "version": "9.8.7"}}}}"#;

/// A pack as tools/pack.mjs writes one.
fn pack(files: &[(&str, &str)]) -> Vec<u8> {
    let index: Vec<(&str, usize)> = files
        .iter()
        .map(|(path, text)| (*path, text.len()))
        .collect();
    let index = serde_json::to_vec(&index).unwrap();
    let mut pack = b"WPK1".to_vec();
    pack.extend(u32::try_from(index.len()).unwrap().to_le_bytes());
    pack.extend(index);
    for (_, text) in files {
        pack.extend(text.as_bytes());
    }
    pack
}

fn started(link: &Path, arguments: &[&str]) -> Output {
    Command::new(link).args(arguments).output().unwrap()
}

#[test]
fn started_as_a_compiler_it_is_the_one_the_manifest_names() {
    let folder = tempfile::tempdir().unwrap();
    let link = installed_as("iecf", folder.path());
    let toolchain = folder.path().join("toolchain");
    std::fs::write(toolchain.join("manifest.json"), MANIFEST).unwrap();
    let text = wat::parse_str(ends_with(7)).unwrap();
    std::fs::write(toolchain.join("iecf-cli-3c4d.wasm"), text).unwrap();
    let done = started(&link, &["check"]);
    assert_eq!(done.status.code(), Some(7), "{done:?}");
    // One the manifest does not name is none, whatever files are there.
    let other = installed_as("mpy-cross", folder.path());
    std::fs::write(toolchain.join("mpy-cross.wasm"), "").unwrap();
    let refused = started(&other, &[]);
    assert_eq!(refused.status.code(), Some(2), "{refused:?}");
    assert!(String::from_utf8_lossy(&refused.stderr).contains("names no mpy-cross"));
}

#[test]
fn zig_is_its_cc_with_the_unpacked_headers_and_the_version_the_manifest_says() {
    let folder = tempfile::tempdir().unwrap();
    let link = installed_as("zig", folder.path());
    let toolchain = folder.path().join("toolchain");
    std::fs::write(toolchain.join("manifest.json"), MANIFEST).unwrap();
    // Its own folder, and zig's headers.
    let text = wat::parse_str(COUNTS_ITS_FOLDERS).unwrap();
    std::fs::write(toolchain.join("cc-1a2b.wasm"), text).unwrap();
    let sysroot = toolchain.join("sysroot-5e6f.pack");
    std::fs::write(
        &sysroot,
        pack(&[("/zig/lib/a.h", "one"), ("/zig/rt/libc.a", "two")]),
    )
    .unwrap();
    // Not unpacked, it says how; it writes nothing beside its compilers.
    let not_yet = started(&link, &["cc", "-c"]);
    assert_eq!(not_yet.status.code(), Some(2), "{not_yet:?}");
    assert!(String::from_utf8_lossy(&not_yet.stderr).contains("--unpack"));
    let unpacked = runner(folder.path(), &["--unpack", sysroot.to_str().unwrap()]);
    assert!(unpacked.status.success(), "{unpacked:?}");
    let header = toolchain.join("sysroot-5e6f/zig/lib/a.h");
    assert_eq!(std::fs::read_to_string(header).unwrap(), "one");
    let version = started(&link, &["version"]);
    assert_eq!(String::from_utf8_lossy(&version.stdout), "9.8.7\n");
    assert_eq!(started(&link, &["cc", "-c"]).status.code(), Some(2));
    let refused = started(&link, &["build-exe"]);
    assert!(!refused.status.success());
    assert!(String::from_utf8_lossy(&refused.stderr).contains("zig cc"));
}

#[test]
fn the_compilers_of_a_server_are_the_ones_the_manifest_names() {
    let folder = tempfile::tempdir().unwrap();
    let files = r#"{"build": {"files": {"cc": {"file": "cc-1.wasm"}, "iecf": {"file": "iecf-cli-2.wasm"},
        "mpy-cross": {"file": "mpy-cross-3.wasm"}, "wasm-opt": {"file": "wasm-opt-4.wasm"},
        "wamrc": {"file": "wamrc-5.wasm"}, "wasmplc-build": {"file": "wasmplc-build-6.wasm"}}}}"#;
    std::fs::write(folder.path().join("manifest.json"), files).unwrap();
    let here = folder.path().to_str().unwrap();
    let said = runner(folder.path(), &["--compilers", here]);
    let names: Vec<String> = String::from_utf8_lossy(&said.stdout)
        .lines()
        .map(|line| line.rsplit('/').next().unwrap().to_owned())
        .collect();
    let wanted = [
        "cc-1.wasm",
        "iecf-cli-2.wasm",
        "mpy-cross-3.wasm",
        "wasm-opt-4.wasm",
        "wamrc-5.wasm",
    ];
    assert_eq!(names, wanted, "{said:?}");
}

#[test]
fn a_pack_that_would_write_outside_its_folder_is_refused_whole() {
    let folder = tempfile::tempdir().unwrap();
    let bad = folder.path().join("bad.pack");
    std::fs::write(&bad, pack(&[("/zig/a.h", "one"), ("/../escaped", "two")])).unwrap();
    let refused = runner(folder.path(), &["--unpack", bad.to_str().unwrap()]);
    assert_eq!(refused.status.code(), Some(2), "{refused:?}");
    assert!(!folder.path().join("bad").exists());
    assert!(!folder.path().join("escaped").exists());
}

#[test]
fn a_header_above_an_include_folder_is_in_reach() {
    // `-I/x/port` with `#include "../config.h"`: /x is given, once.
    let folder = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    std::fs::create_dir(other.path().join("port")).unwrap();
    let tool = tool(folder.path(), COUNTS_ITS_FOLDERS);
    let include = format!("-I{}", other.path().join("port").display());
    let source = other.path().join("port/main.c");
    let arguments = [tool.to_str().unwrap(), &include, source.to_str().unwrap()];
    let done = runner(folder.path(), &arguments);
    assert_eq!(done.status.code(), Some(2), "{done:?}");
}
