use crate::{
    app::{State, lock},
    config::atomic_write,
    error::{Error, Result},
};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::Path,
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::Duration,
};

const LIMIT: u64 = 100 * 1024 * 1024;
static ACTIVE: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
static BYTES: AtomicU64 = AtomicU64::new(0);
struct Task;
impl Drop for Task {
    fn drop(&mut self) {
        ACTIVE.store(false, Ordering::Release)
    }
}
#[derive(Deserialize, Serialize, Clone)]
pub struct Asset {
    pub version: String,
    digest: String,
    alpha: bool,
    size: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Check,
    Install,
    Progress,
    Cancel,
    Reset,
}
fn client() -> Result<Client> {
    Ok(Client::builder()
        .https_only(true)
        .user_agent("whzhuke-clash")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(120))
        .build()?)
}
fn valid(a: &Asset) -> bool {
    a.digest.len() == 64
        && a.digest.bytes().all(|x| x.is_ascii_hexdigit())
        && a.version.len() < 64
        && if a.alpha {
            a.version
                .strip_prefix("alpha-")
                .is_some_and(|v| !v.is_empty() && v.bytes().all(|x| x.is_ascii_hexdigit()))
        } else {
            a.version
                .strip_prefix('v')
                .is_some_and(|v| v.split('.').all(|n| n.parse::<u16>().is_ok()))
        }
}
fn prefix() -> String {
    format!("mihomo-{}-", env!("CORE_TARGET"))
}
fn check(alpha: bool) -> Result<Asset> {
    let endpoint = if alpha {
        "tags/Prerelease-Alpha"
    } else {
        "latest"
    };
    let r = client()?
        .get(format!(
            "https://api.github.com/repos/MetaCubeX/mihomo/releases/{endpoint}"
        ))
        .send()?
        .error_for_status()?;
    let info: Value = serde_json::from_reader(r.take(6 * 1024 * 1024))?;
    for item in info["assets"].as_array().into_iter().flatten() {
        let Some(version) = item["name"]
            .as_str()
            .and_then(|s| s.strip_prefix(&prefix()))
            .and_then(|s| s.strip_suffix(concat!(".", env!("CORE_EXT"))))
        else {
            continue;
        };
        if !alpha && info["tag_name"] != version {
            continue;
        }
        let asset = Asset {
            version: version.into(),
            digest: item["digest"]
                .as_str()
                .and_then(|s| s.strip_prefix("sha256:"))
                .unwrap_or_default()
                .into(),
            size: item["size"].as_u64().unwrap_or_default(),
            alpha,
        };
        if valid(&asset) && asset.size > 0 && asset.size < LIMIT {
            return Ok(asset);
        }
    }
    Err(Error::Invalid("没有与本机匹配并且提供 SHA-256 的内核"))
}
fn verify(asset: &Asset, bytes: &[u8]) -> Result<()> {
    if !valid(asset)
        || asset.size != bytes.len() as u64
        || format!("{:x}", Sha256::digest(bytes)) != asset.digest
    {
        return Err(Error::Invalid("内核下载不完整或校验失败"));
    }
    Ok(())
}
fn download(asset: &Asset) -> Result<Vec<u8>> {
    let tag = if asset.alpha {
        "Prerelease-Alpha"
    } else {
        &asset.version
    };
    let url = format!(
        "https://github.com/MetaCubeX/mihomo/releases/download/{tag}/{}{}.{}",
        prefix(),
        asset.version,
        env!("CORE_EXT")
    );
    let mut response = client()?
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| Error::Http(e.without_url()))?;
    let mut bytes = Vec::new();
    let mut block = [0; 65536];
    loop {
        if CANCEL.load(Ordering::Acquire) {
            return Err(Error::Invalid("更新已取消"));
        }
        let n = response.read(&mut block)?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&block[..n]);
        if bytes.len() as u64 > asset.size {
            return Err(Error::Invalid("内核大小异常"));
        }
        BYTES.store(bytes.len() as u64, Ordering::Relaxed);
    }
    verify(asset, &bytes)?;
    Ok(bytes)
}
pub fn selected(dir: &Path) -> Result<Option<Asset>> {
    let path = dir.join("selected-core.json");
    if !path.try_exists()? {
        return Ok(None);
    }
    let asset: Asset = serde_json::from_slice(&fs::read(path)?)?;
    if !valid(&asset) {
        return Err(Error::Invalid("内核元数据错误，请还原内置版"));
    }
    Ok(Some(asset))
}
pub fn archive(dir: &Path, a: &Asset) -> Result<Vec<u8>> {
    let bytes = fs::read(dir.join(format!("{}.archive", a.digest)))?;
    verify(a, &bytes)?;
    Ok(bytes)
}
pub fn run(state: State, action: Op, alpha: bool, expected: Option<String>) -> Result<Value> {
    match action {
        Op::Progress => {
            return Ok(
                json!({"received":BYTES.load(Ordering::Relaxed),"active":ACTIVE.load(Ordering::Acquire)}),
            );
        }
        Op::Cancel => {
            CANCEL.store(true, Ordering::Release);
            return Ok(json!(true));
        }
        Op::Check => return Ok(json!(check(alpha)?)),
        _ => {}
    }
    if ACTIVE.swap(true, Ordering::AcqRel) {
        return Err(Error::Invalid("正在更新内核"));
    }
    let _task = Task;
    CANCEL.store(false, Ordering::Release);
    BYTES.store(0, Ordering::Relaxed);
    if lock(&state)?.core.running() {
        return Err(Error::Invalid("先停止内核再切换版本"));
    }
    let next = if matches!(action, Op::Install) {
        let a = check(alpha)?;
        if Some(&a.digest) != expected.as_ref() {
            return Err(Error::Invalid("远端版本有变更，请重新检查"));
        }
        let bytes = download(&a)?;
        Some((a, bytes))
    } else {
        None
    };
    let mut app = lock(&state)?;
    if app.core.running() || CANCEL.load(Ordering::Acquire) {
        return Err(Error::Invalid("内核已启动或更新已取消"));
    }
    if let Some((a, bytes)) = &next {
        atomic_write(&app.dir.join(format!("{}.archive", a.digest)), bytes)?
    }
    let old = app.core.selection.clone();
    let cfg = app.cfg.clone();
    let path = app.dir.join("selected-core.json");
    let result = (|| -> Result<()> {
        app.core.select(next.map(|(asset, _)| asset));
        let yaml = app.core.render(&cfg, false)?;
        app.core.validate(&yaml)?;
        if CANCEL.load(Ordering::Acquire) {
            return Err(Error::Invalid("更新已取消"));
        }
        if let Some(a) = &app.core.selection {
            atomic_write(&path, &serde_json::to_vec(a)?)?
        } else if path.try_exists()? {
            fs::remove_file(&path)?
        }
        Ok(())
    })();
    if let Err(e) = result {
        app.core.select(old);
        return Err(e);
    }
    app.status()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_asset() {
        let bytes = b"test";
        let mut asset = Asset {
            alpha: true,
            version: "alpha-1234abc".into(),
            size: 4,
            digest: format!("{:x}", Sha256::digest(bytes)),
        };
        assert!(verify(&asset, bytes).is_ok());
        assert!(verify(&asset, b"test2").is_err());
        asset.version = "../test".into();
        assert!(!valid(&asset))
    }
}
