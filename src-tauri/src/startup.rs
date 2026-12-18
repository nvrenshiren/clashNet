//! 只接受本机文件选择器的选择。批准记录独立于订阅、偏好和备份。
use crate::{
    config::atomic_write,
    error::{Error, Result},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[cfg(windows)]
const EXT: &str = "ps1";
#[cfg(unix)]
const EXT: &str = "sh";

#[derive(Serialize, Deserialize, Clone)]
pub struct Script {
    pub path: PathBuf,
    pub digest: String,
}

impl Script {
    fn read(path: PathBuf) -> Result<Self> {
        if !path.is_absolute()
            || path.extension().and_then(|s| s.to_str()) != Some(EXT)
            || !path.symlink_metadata()?.is_file()
        {
            return Err(Error::Invalid("请从本机选择支持的脚本文件"));
        }
        #[cfg(windows)]
        if !matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
        {
            return Err(Error::Invalid("请使用本机磁盘上的脚本"));
        }
        let mut data = Vec::new();
        fs::File::open(&path)?
            .take(1024 * 1024 + 1)
            .read_to_end(&mut data)?;
        if data.is_empty() || data.len() > 1024 * 1024 {
            return Err(Error::Invalid("脚本不能为空或超过 1 MiB"));
        }
        Ok(Self {
            path,
            digest: format!("{:x}", Sha256::digest(&data)),
        })
    }
    pub fn pick() -> Result<Option<Self>> {
        rfd::FileDialog::new()
            .set_title("请选择已审阅的启动脚本")
            .add_filter("启动脚本", &[EXT])
            .pick_file()
            .map(Self::read)
            .transpose()
    }
    fn verify(&self) -> Result<()> {
        if Self::read(self.path.clone())?.digest != self.digest {
            return Err(Error::Invalid("脚本内容已更改，请重新选择并确认"));
        }
        Ok(())
    }
    fn run(&self) -> Result<()> {
        #[cfg(windows)]
        let mut cmd = {
            let mut cmd = Command::new(
                crate::uwp::system_dir()?.join(r"WindowsPowerShell\v1.0\powershell.exe"),
            );
            cmd.args(["-NoProfile", "-NonInteractive", "-File"]);
            cmd
        };
        #[cfg(unix)]
        let mut cmd = Command::new("/bin/bash");
        self.verify()?;
        let mut child = cmd
            .arg(&self.path)
            .current_dir(self.path.parent().ok_or(Error::Invalid("脚本目录无效"))?)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(60) {
            if let Some(status) = child.try_wait()? {
                return if status.success() {
                    Ok(())
                } else {
                    Err(Error::Invalid("启动脚本运行失败"))
                };
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        let _ = child.kill();
        let _ = child.wait();
        Err(Error::Invalid("启动脚本超时"))
    }
}
pub fn read(dir: &Path) -> Result<Option<Script>> {
    let file = dir.join("startup.json");
    if !file.try_exists()? {
        return Ok(None);
    }
    Ok(serde_json::from_slice(&fs::read(file)?)?)
}
pub fn save(dir: &Path, script: Option<&Script>) -> Result<()> {
    if let Some(s) = script {
        s.verify()?
    }
    atomic_write(&dir.join("startup.json"), &serde_json::to_vec(&script)?)
}
pub fn launch(dir: PathBuf) {
    std::thread::spawn(move || {
        let result = match read(&dir) {
            Ok(None) => return,
            Ok(Some(script)) => script.run(),
            Err(e) => Err(e),
        };
        let _ = crate::journal::record(&dir, "本机启动脚本", result.is_err());
    });
}

#[test]
fn changed_script_needs_approval() -> Result<()> {
    let root = tempfile::tempdir()?;
    let dir = root.path();
    let path = dir.join(format!("sample.{EXT}"));
    assert!(read(dir)?.is_none());
    fs::write(&path, "# v1")?;
    let script = Script::read(path.clone())?;
    save(dir, Some(&script))?;
    let approved = read(dir)?.unwrap();
    approved.verify()?;
    fs::write(path, "# v2")?;
    assert!(approved.verify().is_err());
    assert!(save(dir, Some(&approved)).is_err());
    save(dir, None)?;
    assert!(read(dir)?.is_none());
    Ok(())
}
