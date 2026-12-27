//! The runner started as a compiler: a link to it in the folder of
//! `wasmplc-build`, under the name the build looks for.
//!
//! ```text
//! bin/wasmplc-build
//! bin/wasmplc-wasm-tool
//! bin/zig, iecf, mpy-cross, wasm-opt   links to wasmplc-wasm-tool
//! toolchain/manifest.json              which file is which compiler, and
//!                                      which zig cc is the clang of
//! toolchain/cc-<hash>.wasm, ...        the compilers, named by content
//! toolchain/sysroot-<hash>.pack        zig's headers and C runtime
//! toolchain/sysroot-<hash>/zig/        the same, unpacked (`--unpack`)
//! ```
//!
//! `toolchain/` is the wasmplc-toolchain repository's `dist/` as it is: the
//! folder a server gives browsers from. There is no second layout for a
//! server (there was, `dist/server-tools`, until 2026-12-27).

use std::path::{Path, PathBuf};

/// (the name it is started by, its name in the manifest's `build.files`).
const COMPILERS: [(&str, &str); 4] = [
    ("zig", "cc"),
    ("iecf", "iecf"),
    ("mpy-cross", "mpy-cross"),
    ("wasm-opt", "wasm-opt"),
];

pub struct Compiler {
    name: &'static str,
    pub wasm: PathBuf,
    /// (where it reads it, the folder here).
    pub folders: Vec<(&'static str, PathBuf)>,
    /// What `zig version` says: the zig `cc` is the clang of.
    zig_version: Option<String>,
}

/// What a call of a compiler comes to.
pub enum Asked<'a> {
    /// An answer this gives in its place.
    Says(String),
    Runs(&'a [String]),
}

/// The compiler this was started as, or none: started as itself.
pub fn compiler(program: &str) -> Result<Option<Compiler>, String> {
    let name = Path::new(program)
        .file_name()
        .and_then(|name| name.to_str());
    let Some((name, key)) = COMPILERS.into_iter().find(|(known, _)| name == Some(known)) else {
        return Ok(None);
    };
    let link = found(program).ok_or(format!("no {program} on the PATH"))?;
    // The link's folder, not that of what it leads to.
    let link = std::path::absolute(link).map_err(|error| error.to_string())?;
    let folder = link
        .parent()
        .and_then(Path::parent)
        .ok_or(format!("{} is in no folder", link.display()))?
        .join("toolchain");
    let manifest = manifest(&folder)?;
    let wasm = folder.join(file_of(&manifest, &folder, key)?);
    let folders = match name {
        "zig" => vec![("/zig", unpacked(&folder, &manifest)?.join("zig"))],
        _ => Vec::new(),
    };
    Ok(Some(Compiler {
        name,
        wasm,
        folders,
        zig_version: manifest["build"]["identity"]["cc"]["version"]
            .as_str()
            .map(str::to_owned),
    }))
}

fn manifest(folder: &Path) -> Result<serde_json::Value, String> {
    let path = folder.join("manifest.json");
    let why = |error: &dyn std::fmt::Display| format!("{}: {error}", path.display());
    let text = std::fs::read_to_string(&path).map_err(|error| why(&error))?;
    serde_json::from_str(&text).map_err(|error| why(&error))
}

/// The file the manifest names `key`: a name and no path.
fn file_of(manifest: &serde_json::Value, folder: &Path, key: &str) -> Result<String, String> {
    manifest["build"]["files"][key]["file"]
        .as_str()
        .filter(|file| !file.contains('/') && !file.starts_with('.'))
        .map(str::to_owned)
        .ok_or(format!(
            "{} names no {key}",
            folder.join("manifest.json").display()
        ))
}

/// The compilers a server runs, of the toolchain in `folder`: those whose
/// machine code is worth making once and keeping (`--prepare-for`,
/// `--be-prepared`). The rest of the folder is a browser's.
pub fn of_a_server(folder: &Path) -> Result<Vec<PathBuf>, String> {
    let manifest = manifest(folder)?;
    ["cc", "iecf", "mpy-cross", "wasm-opt", "wamrc"]
        .into_iter()
        .map(|key| Ok(folder.join(file_of(&manifest, folder, key)?)))
        .collect()
}

/// Where a pack is unpacked: beside it, under its name without `.pack`.
pub fn unpacked_path(pack: &Path) -> PathBuf {
    pack.with_extension("")
}

/// zig's headers and C runtime, unpacked. Not unpacked here: a build may
/// write nothing beside its compilers.
fn unpacked(folder: &Path, manifest: &serde_json::Value) -> Result<PathBuf, String> {
    let pack = folder.join(file_of(manifest, folder, "sysroot")?);
    let unpacked = unpacked_path(&pack);
    if unpacked.is_dir() {
        return Ok(unpacked);
    }
    Err(format!(
        "{} is not unpacked - run `wasmplc-wasm-tool --unpack` on it once",
        pack.display()
    ))
}

/// Unpack a pack (the wasmplc-toolchain repository's `tools/pack.mjs`:
/// `WPK1`, the index's length, the index `[[path, size], ...]`, the files)
/// beside itself. Whole or not at all, and once: one that is there stays.
pub fn unpack(pack: &Path) -> Result<(), String> {
    let why = |error: &dyn std::fmt::Display| format!("{}: {error}", pack.display());
    let into = unpacked_path(pack);
    if into.is_dir() {
        return Ok(());
    }
    let bytes = std::fs::read(pack).map_err(|error| why(&error))?;
    let index_ends = bytes
        .get(4..8)
        .filter(|_| bytes.starts_with(b"WPK1"))
        .map(|n| 8 + u32::from_le_bytes([n[0], n[1], n[2], n[3]]) as usize)
        .filter(|end| *end <= bytes.len())
        .ok_or_else(|| why(&"not a pack"))?;
    let index: Vec<(String, usize)> =
        serde_json::from_slice(&bytes[8..index_ends]).map_err(|error| why(&error))?;
    let unfinished = into.with_extension("unfinished");
    let _ = std::fs::remove_dir_all(&unfinished);
    let written = write_all(&bytes[index_ends..], index, &unfinished);
    if written.is_err() {
        let _ = std::fs::remove_dir_all(&unfinished);
    }
    written.map_err(|error| why(&error))?;
    std::fs::rename(&unfinished, &into).map_err(|error| why(&error))
}

/// `program` as a path: a bare name is the one on the PATH, as the shell
/// found it.
fn found(program: &str) -> Option<PathBuf> {
    if program.contains('/') {
        return Some(PathBuf::from(program));
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|folder| folder.join(program))
        .find(|path| path.is_file())
}

impl Compiler {
    /// `cc` is the part of zig a build uses, `zig cc`; which zig's it is,
    /// the manifest says.
    pub fn asked<'a>(&self, arguments: &'a [String]) -> Result<Asked<'a>, String> {
        if self.name != "zig" {
            return Ok(Asked::Runs(arguments));
        }
        match arguments.split_first() {
            Some((command, rest)) if command == "cc" => Ok(Asked::Runs(rest)),
            Some((command, [])) if command == "version" => self.zig_version().map(Asked::Says),
            _ => Err("zig in WebAssembly is `zig cc` and `zig version` alone".to_owned()),
        }
    }

    fn zig_version(&self) -> Result<String, String> {
        self.zig_version
            .clone()
            .ok_or_else(|| "the toolchain's manifest names no version of cc".to_owned())
    }
}

/// The files of a pack's index, from `bytes` in its order, under `folder`.
fn write_all(bytes: &[u8], index: Vec<(String, usize)>, folder: &Path) -> Result<(), String> {
    let mut at = 0usize;
    for (path, size) in index {
        let inside = Path::new(path.trim_start_matches('/'));
        let is_inside = inside
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
        let content = at.checked_add(size).and_then(|end| bytes.get(at..end));
        let content = content
            .filter(|_| is_inside)
            .ok_or(format!("{path}: not a file of a pack"))?;
        at += size;
        let file = folder.join(inside);
        std::fs::create_dir_all(file.parent().unwrap_or(folder))
            .and_then(|()| std::fs::write(&file, content))
            .map_err(|error| format!("{}: {error}", file.display()))?;
    }
    Ok(())
}
