use super::*;
use windows_sys::Win32::Networking::WinInet::{
    INTERNET_OPTION_REFRESH, INTERNET_OPTION_SETTINGS_CHANGED, InternetSetOptionW,
};
use winreg::{
    RegKey,
    enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE},
    types::{FromRegValue, ToRegValue},
};
const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";
#[derive(PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    enabled: Option<u32>,
    server: Option<String>,
    pac: Option<String>,
    #[serde(default)]
    bypass: Option<Override>,
}
#[derive(PartialEq, Serialize, Deserialize)]
struct Override {
    value: Option<String>,
}
fn optional<T>(v: std::io::Result<T>) -> Result<Option<T>> {
    match v {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
fn write<T: ToRegValue + FromRegValue>(key: &RegKey, name: &str, v: &Option<T>) -> Result<()> {
    if let Some(val) = v {
        key.set_value(name, val)?;
    } else {
        optional(key.delete_value(name))?;
    }
    Ok(())
}
impl Snapshot {
    fn capture() -> Result<Self> {
        let k = RegKey::predef(HKEY_CURRENT_USER).open_subkey(KEY)?;
        Ok(Self {
            enabled: optional(k.get_value("ProxyEnable"))?,
            server: optional(k.get_value("ProxyServer"))?,
            pac: optional(k.get_value("AutoConfigURL"))?,
            bypass: Some(Override {
                value: optional(k.get_value("ProxyOverride"))?,
            }),
        })
    }
    pub fn read() -> Result<Self> {
        let s = Self::capture()?;
        if s.pac.as_ref().is_some_and(|url| !url.is_empty()) {
            return Err(Error::System("请先停用系统的自动代理脚本（PAC）".into()));
        }
        Ok(s)
    }
    pub fn current(&self) -> Result<Self> {
        let mut current = Self::capture()?;
        if self.bypass.is_none() {
            current.bypass = None
        }
        Ok(current)
    }
    pub fn with_proxy(&self, port: u16, bypass: &[String], pac: Option<&str>) -> Self {
        Self {
            server: Some(format!("127.0.0.1:{port}")),
            enabled: Some(u32::from(pac.is_none())),
            pac: pac.map(str::to_owned).or_else(|| self.pac.clone()),
            bypass: Some(Override {
                value: if bypass.is_empty() || pac.is_some() {
                    self.bypass.as_ref().and_then(|s| s.value.clone())
                } else {
                    Some(bypass.join(";"))
                },
            }),
        }
    }
    pub fn apply(&self) -> Result<()> {
        let key =
            RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(KEY, KEY_READ | KEY_WRITE)?;
        write(&key, "ProxyServer", &self.server)?;
        if let Some(bypass) = &self.bypass {
            write(&key, "ProxyOverride", &bypass.value)?;
        }
        write(&key, "AutoConfigURL", &self.pac)?;
        write(&key, "ProxyEnable", &self.enabled)?;
        for flag in [INTERNET_OPTION_SETTINGS_CHANGED, INTERNET_OPTION_REFRESH] {
            // SAFETY: 两个全局通知选项均使用空句柄和长度为 0 的空缓冲区。
            if unsafe { InternetSetOptionW(std::ptr::null(), flag, std::ptr::null(), 0) } == 0 {
                return Err(std::io::Error::last_os_error().into());
            }
        }
        Ok(())
    }
}
