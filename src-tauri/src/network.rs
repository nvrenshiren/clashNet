use crate::config::Settings;
use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::net::TcpListener;

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Network {
    pub pac: bool,
    pub bypass: Vec<String>,
    pub guard: bool,
    pub http: u16,
    pub socks: u16,
    pub redir: u16,
    pub tproxy: u16,
    pub lan: bool,
    pub ipv6: Option<bool>,
    pub unified: bool,
    pub level: String,
    pub interface: String,
    pub tun: String,
    pub dns: String,
    pub tunnels: String,
    pub controller: u16,
    pub ipv6_control: bool,
    pub origins: Vec<String>,
    pub private_network: bool,
}
impl Default for Network {
    fn default() -> Self {
        Self {
            pac: false,
            bypass: vec![],
            guard: false,
            http: 0,
            socks: 0,
            redir: 0,
            tproxy: 0,
            lan: false,
            ipv6: None,
            unified: false,
            level: "info".into(),
            interface: String::new(),
            tun: String::new(),
            dns: String::new(),
            tunnels: String::new(),
            controller: 0,
            ipv6_control: false,
            origins: vec![],
            private_network: false,
        }
    }
}
impl Network {
    pub fn validate(&self, port: u16) -> Result<()> {
        let mut used = std::collections::HashSet::new();
        if port < 1024 {
            return Err(Error::Invalid("混合端口范围为 1024–65535"));
        }
        for v in [
            port,
            self.http,
            self.socks,
            self.redir,
            self.tproxy,
            self.controller,
        ] {
            if v != 0 && (v < 1024 || !used.insert(v)) {
                return Err(Error::Invalid("已启用的端口不能小于 1024 或重复"));
            }
        }
        if !matches!(
            self.level.as_str(),
            "debug" | "info" | "warning" | "error" | "silent"
        ) {
            return Err(Error::Invalid("无效的日志级别"));
        }
        if (self.tproxy > 0 && !cfg!(target_os = "linux")) || (self.redir > 0 && cfg!(windows)) {
            return Err(Error::Invalid("当前平台不支持该透明代理端口"));
        }
        if self.bypass.len() > 512
            || self.bypass.iter().any(|n| {
                n.is_empty()
                    || n.len() > 255
                    || n.starts_with('-')
                    || !n
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || ".:_-*/?".contains(c))
            })
        {
            return Err(Error::Invalid("绕过列表仅接受域名、地址和通配符，每行一项"));
        }
        for origin in &self.origins {
            let u = crate::subscription::url(origin)?;
            if u.origin().ascii_serialization() != *origin {
                return Err(Error::Invalid("允许来源应填写协议、域名和可选端口"));
            }
        }
        Ok(())
    }
    pub fn probe(&self, port: u16) -> Result<()> {
        self.validate(port)?;
        for p in [
            port,
            self.http,
            self.socks,
            self.redir,
            self.tproxy,
            self.controller,
        ]
        .into_iter()
        .filter(|p| *p != 0)
        {
            let _socket = TcpListener::bind((
                if p == self.controller && self.ipv6_control {
                    "::1"
                } else if self.lan && p != self.controller {
                    "0.0.0.0"
                } else {
                    "127.0.0.1"
                },
                p,
            ))
            .map_err(|_| Error::Config(format!("端口 {p} 已被占用，请更换端口")))?;
        }
        Ok(())
    }
    pub fn apply(&self, cfg: &mut Mapping, on: bool) -> Result<()> {
        let mut tun = serde_yaml_ng::from_str::<Mapping>(
            "stack: mixed\nauto-route: true\nauto-detect-interface: true\ndns-hijack: ['any:53']",
        )?;
        if !self.tun.trim().is_empty() {
            tun.extend(serde_yaml_ng::from_str::<Mapping>(&self.tun)?)
        }
        tun.insert("enable".into(), on.into());
        cfg.insert("tun".into(), Value::Mapping(tun));
        if let Some(ipv6) = self.ipv6 {
            cfg.insert("ipv6".into(), ipv6.into());
        }
        if !self.interface.is_empty() {
            cfg.insert("interface-name".into(), self.interface.as_str().into());
        }
        if !self.dns.trim().is_empty() {
            let mut config: Mapping = serde_yaml_ng::from_str(&self.dns)?;
            if let Some(hosts) = config.remove("hosts") {
                cfg.insert("hosts".into(), hosts);
            }
            cfg.insert("dns".into(), Value::Mapping(config));
        }
        if !self.tunnels.trim().is_empty() {
            let tunnels = serde_yaml_ng::from_str::<Vec<Value>>(&self.tunnels)?;
            cfg.insert("tunnels".into(), Value::Sequence(tunnels));
        }
        let managed = serde_json::json!({"port":self.http,"socks-port":self.socks,"redir-port":self.redir,"tproxy-port":self.tproxy,
   "allow-lan":self.lan,"bind-address":if self.lan{"*"}else{"127.0.0.1"},"unified-delay":self.unified,
   "log-level":self.level,"external-controller-cors":{"allow-origins":self.origins,"allow-private-network":self.private_network}});
        cfg.extend(serde_yaml_ng::from_value::<Mapping>(
            serde_yaml_ng::to_value(managed)?,
        )?);
        Ok(())
    }
}
impl Settings {
    pub fn validate(&self) -> Result<()> {
        self.network.validate(self.port)?;
        self.find(&self.active)?;
        let mut ids = std::collections::HashSet::new();
        for p in &self.profiles {
            p.options.validate()?;
            if let Some(url) = &p.url {
                crate::subscription::url(url)?;
            }
            if !ids.insert(&p.id)
                || p.name.trim().is_empty()
                || p.name.chars().count() > 64
                || p.yaml.len() > 8 * 1024 * 1024
            {
                return Err(Error::Invalid("配置重名、名称或大小无效"));
            }
        }
        let local = self.find("local")?;
        if local.url.is_some() || local.yaml != Settings::default().find("local")?.yaml {
            return Err(Error::Invalid("备份中的直连配置无效"));
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deny_duplicate_ports() {
        let n = Network {
            http: 12345,
            ..Default::default()
        };
        assert!(n.validate(12345).is_err());
    }
}
