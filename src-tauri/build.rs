use sha2::{Digest, Sha256};
use std::{env, fs};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (os, ext) = match env::var("CARGO_CFG_TARGET_OS")?.as_str() {
        "macos" => ("darwin", "gz"),
        "linux" => ("linux", "gz"),
        "windows" => ("windows", "zip"),
        _ => return Err("Unsupported OS".into()),
    };
    let arch = match env::var("CARGO_CFG_TARGET_ARCH")?.as_str() {
        "aarch64" => "arm64",
        "x86_64" => "amd64-v1",
        _ => return Err("Unsupported architecture".into()),
    };
    let info: serde_json::Value = serde_json::from_str(include_str!("resources/core.json"))?;
    println!("cargo:rustc-env=CORE_TARGET={os}-{arch}");
    println!("cargo:rustc-env=CORE_EXT={ext}");
    let archive = format!("resources/mihomo.{ext}");
    println!("cargo:rerun-if-changed=resources/core.json");
    println!("cargo:rerun-if-changed={archive}");
    let bytes = fs::read(archive).map_err(|_| "Missing Mihomo. Run pnpm core first.")?;
    if info["digests"][format!("{os}-{arch}")] != format!("{:x}", Sha256::digest(&bytes)) {
        return Err("Mihomo digest mismatch. Run pnpm core for this target.".into());
    }
    println!(
        "cargo:rustc-env=CORE_VERSION={}",
        info["version"].as_str().ok_or("Invalid version")?
    );
    tauri_build::build();
    Ok(())
}
