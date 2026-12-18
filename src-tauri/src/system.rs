use crate::{
    config::atomic_write,
    error::{Error, Result},
};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

mod pac;
pub use pac::Pac;
#[cfg(test)]
#[path = "system/contracts.rs"]
mod contracts;

#[cfg(target_os = "windows")]
#[path = "system/windows.rs"]
mod platform;
// 契约测试在独立模块中加载同一实现，以注入模拟命令而不修改本机代理。
#[cfg(target_os = "macos")]
#[cfg_attr(test, allow(clippy::duplicate_mod))]
#[path = "system/macos.rs"]
mod platform;
#[cfg(target_os = "linux")]
#[cfg_attr(test, allow(clippy::duplicate_mod))]
#[path = "system/linux.rs"]
mod platform;

#[derive(Serialize, Deserialize)]
struct Backup {
    original: platform::Snapshot,
    applied: platform::Snapshot,
}
const FILE: &str = "proxy-backup.json";

fn load(dir: &Path) -> Result<Option<Backup>> {
    let p = dir.join(FILE);
    if !p.try_exists()? {
        return Ok(None);
    }
    Ok(Some(serde_json::from_slice(&fs::read(p)?)?))
}
#[cfg(target_os = "macos")]
pub fn follow_default_service(dir: &Path) -> Result<()> {
    if let Some(b) = load(dir)?
        && b.applied.changed_service()?
    {
        // 先核对新服务能否接管。原服务只在仍归本应用管理时恢复。
        platform::Snapshot::read()?;
        release(dir)?;
    }
    Ok(())
}
pub fn active(dir: &Path) -> Result<bool> {
    if let Some(b) = load(dir)? {
        return Ok(b.applied.current()? == b.applied);
    }
    Ok(false)
}
pub fn release(dir: &Path) -> Result<()> {
    if let Some(b) = load(dir)? {
        // 外部软件已更改代理时放弃所有权，不能覆盖新的系统设置。
        if b.applied.current()? == b.applied {
            b.original.apply()?;
        }
        fs::remove_file(dir.join(FILE))?;
    }
    Ok(())
}
pub fn enable(dir: &Path, port: u16, bypass: &[String], pac: Option<&str>) -> Result<()> {
    if active(dir)? {
        return Ok(());
    }
    let original = platform::Snapshot::read()?;
    let applied = original.with_proxy(port, bypass, pac);
    let b = Backup { original, applied };
    let file = dir.join(FILE);
    atomic_write(&file, &serde_json::to_vec(&b)?)?;
    if let Err(e) = b.applied.apply().and_then(|_| {
        if b.applied.current()? == b.applied {
            Ok(())
        } else {
            Err(Error::System("系统没有接受代理设置".into()))
        }
    }) {
        b.original.apply()?;
        fs::remove_file(file)?;
        return Err(e);
    }
    Ok(())
}

#[cfg(unix)]
fn run(tool: &str, args: &[&str]) -> Result<String> {
    let out = std::process::Command::new(tool)
        .env("LC_ALL", "C")
        .args(args)
        .output()
        .map_err(|e| Error::System(format!("{tool} · {e}")))?;
    if !out.status.success() {
        return Err(Error::System(format!(
            "{tool} · {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().into())
}

#[cfg(target_os = "linux")]
fn desktop_name() -> String {
    std::env::var("XDG_CURRENT_DESKTOP")
        .unwrap_or_default()
        .to_lowercase()
}
