//! 仅对当前用户已登记的应用容器执行单项回环豁免。
use crate::error::{Error, Result};
use serde_json::{Value, json};
use std::{
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::PathBuf,
    process::Command,
};
use windows_sys::Win32::{
    System::SystemInformation::GetSystemDirectoryW, UI::Shell::ShellExecuteW,
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

pub(crate) fn system_dir() -> Result<PathBuf> {
    let mut buf = vec![0u16; 32768];
    // SAFETY: buf 提供声明的可写 UTF-16 容量，返回后检查系统报告的实际长度。
    let n = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 || n >= buf.len() {
        return Err(Error::Invalid("找不到 Windows 系统目录"));
    }
    Ok(PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
}
fn tool() -> Result<PathBuf> {
    Ok(system_dir()?.join("CheckNetIsolation.exe"))
}
use std::os::windows::ffi::OsStringExt;
fn valid(name: &str) -> bool {
    name.len() < 180
        && name.contains('_')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
fn entries() -> Result<Vec<Value>> {
    let key=RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppContainer\Mappings")?;
    let out = Command::new(tool()?)
        .args(["LoopbackExempt", "-s"])
        .creation_flags(0x08000000)
        .output()?;
    if !out.status.success() {
        return Err(Error::Invalid("系统拒绝读取应用容器豁免列表"));
    }
    let text = String::from_utf8_lossy(&out.stdout)
        .replace('\0', "")
        .to_ascii_lowercase();
    let tokens: std::collections::HashSet<&str> = text
        .split(|c: char| !(c.is_ascii_alphanumeric() || "._-".contains(c)))
        .collect();
    let mut rows = Vec::new();
    for sid in key.enum_keys().flatten() {
        let Ok(entry) = key.open_subkey(&sid) else {
            continue;
        };
        let Ok(name) = entry.get_value::<String, _>("Moniker") else {
            continue;
        };
        if !valid(&name) || !sid.starts_with("S-1-15-2-") {
            continue;
        }
        let on = tokens.contains(sid.to_ascii_lowercase().as_str())
            || tokens.contains(name.to_ascii_lowercase().as_str());
        rows.push(json!({"name":name,"on":on}))
    }
    rows.sort_by_cached_key(|v| v["name"].as_str().unwrap_or_default().to_ascii_lowercase());
    Ok(rows)
}
pub fn run(package: Option<String>, on: Option<bool>) -> Result<Value> {
    let rows = entries()?;
    let Some(name) = package else {
        return Ok(json!(rows));
    };
    let target = on.ok_or(Error::Invalid("请指定豁免状态"))?;
    if !valid(&name) || !rows.iter().any(|r| r["name"] == name) {
        return Err(Error::Invalid("应用容器已变化，请刷新"));
    }
    let flag = if target { "-a" } else { "-d" };
    let args: Vec<u16> = format!("LoopbackExempt {flag} -n={name}\0")
        .encode_utf16()
        .collect();
    let path: Vec<u16> = tool()?.as_os_str().encode_wide().chain([0]).collect();
    let verb: Vec<u16> = "runas\0".encode_utf16().collect();
    // SAFETY: 路径固定在系统目录，参数来自已核对的包族名。三个以 NUL 结尾的缓冲区均覆盖本次调用。
    let status = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            path.as_ptr(),
            args.as_ptr(),
            std::ptr::null(),
            1,
        )
    };
    if status as isize <= 32 {
        return Err(Error::Invalid("已取消授权或无法启动 Windows 回环工具"));
    }
    for _ in 0..15 {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let items = entries()?;
        if items.iter().any(|r| r["name"] == name && r["on"] == target) {
            return Ok(json!(items));
        }
    }
    Err(Error::Invalid("系统尚未确认豁免变更，请刷新后检查"))
}
#[cfg(test)]
mod tests {
    #[test]
    fn only_package_family() {
        assert!(super::valid("Example.App_12345"));
        assert!(!super::valid("Example.App_12345 -c"));
        assert!(!super::valid("Example_X\""));
    }
}
