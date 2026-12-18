//! 应用事件不写入路径、地址、配置内容或错误详情。
use crate::error::Result;
use std::{fs, io::Write, path::Path};
const LOG: &str = "app.log";
const PREVIOUS: &str = "app.previous.log";
pub fn record(dir: &Path, message: &'static str, failed: bool) -> Result<()> {
    let path = dir.join(LOG);
    if fs::metadata(&path).is_ok_and(|m| m.len() >= 256 * 1024) {
        fs::rename(&path, dir.join(PREVIOUS))?;
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    writeln!(
        file,
        "{} level={} {message}",
        chrono::Utc::now().to_rfc3339(),
        if failed { "error" } else { "info" }
    )?;
    Ok(())
}
pub fn lines(dir: &Path, clear: bool) -> Result<Vec<String>> {
    let mut lines = vec![];
    for name in [LOG, PREVIOUS] {
        let path = dir.join(name);
        if !path.try_exists()? {
            continue;
        }
        if clear {
            fs::remove_file(path)?
        } else {
            lines.extend(
                fs::read_to_string(path)?
                    .lines()
                    .rev()
                    .take(1500 - lines.len())
                    .map(str::to_owned),
            )
        }
    }
    Ok(lines)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotation() -> Result<()> {
        let dir = tempfile::tempdir()?;
        fs::write(dir.path().join(LOG), vec![b' '; 256 * 1024])?;
        record(dir.path(), "应用已启动", false)?;
        assert!(dir.path().join(PREVIOUS).exists());
        assert_eq!(lines(dir.path(), false)?.len(), 2);
        lines(dir.path(), true)?;
        assert!(lines(dir.path(), false)?.is_empty());
        Ok(())
    }
}
