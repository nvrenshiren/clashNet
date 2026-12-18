//! 订阅、文件和粘贴共用同一转换流程。只持久化可编辑的 Clash 配置。
mod ini;
pub(crate) mod json;
mod links;
pub mod rules;
#[cfg(test)]
mod tests;

use crate::{
    config::Profile,
    error::{Error, Result},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD},
};
use serde_json::{Value, json};
use std::collections::HashSet;

pub const FILES: &[&str] = &[
    "yaml", "yml", "json", "jsonc", "txt", "list", "conf", "ini", "cfg", "sub", "b64", "base64",
    "uri", "wg", "sip008",
];
pub const LIMIT: usize = 8 * 1024 * 1024;

fn decode(s: &str) -> Result<String> {
    let clean: String = s.chars().filter(|c| !c.is_ascii_whitespace()).collect();
    [STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD]
        .iter()
        .find_map(|e| {
            e.decode(&clean)
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
        })
        .ok_or(Error::Invalid("Base64 内容无效或不是 UTF-8 文本"))
}
fn required<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(Error::Invalid("节点缺少必填字段"))
}
fn port(v: &Value) -> Result<u16> {
    v.as_u64()
        .and_then(|n| u16::try_from(n).ok())
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|n| *n > 0)
        .ok_or(Error::Invalid("端口应为 1–65535"))
}
fn node(kind: &str, name: &str, host: &str, p: u16) -> Result<Value> {
    if host.trim().is_empty() || host.contains(['\n', '\r', '\0']) || p == 0 {
        return Err(Error::Invalid("节点地址或端口无效"));
    }
    Ok(json!({"type":kind,"name":name.trim(),"server":host.trim_matches(['[',']']),"port":p}))
}
fn checked_name(v: &str) -> bool {
    !v.trim().is_empty() && !v.contains([',', '\r', '\n', '\0'])
}
fn rename(nodes: &mut [Value]) -> Result<()> {
    let mut seen = HashSet::new();
    let mut next = std::collections::HashMap::new();
    for (i, n) in nodes.iter_mut().enumerate() {
        let kind = required(n, "type")?;
        let root = n["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.replace([',', '\n', '\r', '\0'], " "))
            .unwrap_or_else(|| format!("{} {}", kind.to_uppercase(), i + 1));
        let mut name = root.clone();
        let serial = next.entry(root.clone()).or_insert(1);
        while matches!(
            name.as_str(),
            "DIRECT" | "REJECT" | "GLOBAL" | "逐科出口" | "PASS" | "COMPATIBLE"
        ) || !seen.insert(name.clone())
        {
            *serial += 1;
            name = format!("{root} ({serial})");
        }
        n["name"] = name.into();
    }
    Ok(())
}
pub struct Output {
    pub text: String,
    pub format: String,
}
impl Output {
    fn new(format: &str, doc: Value) -> Result<Self> {
        let text = serde_yaml_ng::to_string(&doc)?;
        if text.len() > LIMIT {
            return Err(Error::Invalid("转换后的配置超过 8 MiB"));
        }
        Ok(Self {
            format: format.into(),
            text,
        })
    }
    fn nodes(format: &str, mut nodes: Vec<Value>) -> Result<Self> {
        if nodes.is_empty() {
            return Err(Error::Invalid("没有可导入的节点"));
        }
        rename(&mut nodes)?;
        Self::new(format, json!({"proxies":nodes}))
    }
    pub fn summary(&self) -> Result<Value> {
        let mut doc: serde_yaml_ng::Value = serde_yaml_ng::from_str(&self.text)?;
        doc.apply_merge()?;
        let size = |key: &str| {
            doc.get(key)
                .and_then(|a| a.as_sequence())
                .map_or(0, Vec::len)
        };
        Ok(
            json!({"format":self.format,"nodes":size("proxies"),"groups":size("proxy-groups"),"rules":size("rules"),"providers":doc.get("proxy-providers").and_then(|a|a.as_mapping()).map_or(0,|x|x.len())}),
        )
    }
}
impl Profile {
    pub fn normalize(&mut self, text: String) -> Result<()> {
        let output = convert(&text, self.options.nodes_only)?;
        self.format = output.format;
        self.yaml = output.text;
        Ok(())
    }
}
pub fn convert(raw: &str, nodes_only: bool) -> Result<Output> {
    if raw.len() > LIMIT {
        return Err(Error::Invalid("配置不能超过 8 MiB"));
    }
    let text = raw.trim_start_matches('\u{feff}').trim();
    if text.is_empty() || text.contains('\0') {
        return Err(Error::Invalid("请提供非空的 UTF-8 配置文本"));
    }
    if text.starts_with('<') {
        return Err(Error::Invalid("收到网页内容，请检查订阅地址或登录状态"));
    }
    if text
        .bytes()
        .all(|b| b.is_ascii_whitespace() || b.is_ascii_alphanumeric() || b"+/=_-".contains(&b))
    {
        let decoded = decode(text)?;
        let mut value = detect(decoded.trim_start_matches('\u{feff}').trim(), nodes_only)?;
        value.format = format!("Base64 · {}", value.format);
        return Ok(value);
    }
    detect(text, nodes_only)
}
fn detect(text: &str, nodes_only: bool) -> Result<Output> {
    let first = text
        .lines()
        .map(str::trim)
        .find(|s| !s.is_empty() && !s.starts_with(['#', ';']) && !s.starts_with("//"))
        .unwrap_or_default();
    if first.contains("://")
        && first.split_once("://").is_some_and(|(scheme, _)| {
            scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        let mut nodes = vec![];
        for (i, line) in text.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() || line.starts_with(['#', ';']) || line.starts_with("//") {
                continue;
            }
            let item =
                links::parse(line).map_err(|e| Error::Config(format!("第 {} 行 · {e}", i + 1)))?;
            nodes.push(item);
        }
        return Output::nodes("节点链接", nodes);
    }
    if first.starts_with('[')
        && first.ends_with(']')
        && first[1..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic())
    {
        return ini::convert(text, nodes_only);
    }
    if text.starts_with(['{', '[']) || text.starts_with("//") || text.starts_with("/*") {
        let doc = match json::parse(text) {
            Ok(value) => value,
            Err(_) => serde_yaml_ng::from_str::<Value>(text)?,
        };
        if doc.is_array()
            || doc.get("servers").is_some()
            || doc.get("outbounds").is_some()
            || doc.get("server_port").is_some()
        {
            return json::convert(&doc, nodes_only);
        }
        if (doc.get("proxies").is_some()
            || doc.get("proxy-providers").is_some()
            || doc.get("rules").is_some() && doc.get("version").is_none())
            && serde_yaml_ng::from_str::<Value>(text).ok().as_ref() != Some(&doc)
        {
            return if nodes_only {
                Output::nodes(
                    "Clash JSON · 仅节点",
                    doc["proxies"].as_array().cloned().unwrap_or_default(),
                )
            } else {
                Output::new("Clash JSONC", doc)
            };
        }
        if doc.get("version").is_some() && doc["rules"].is_array() {
            return Err(Error::Invalid(
                "这是规则集，请在「分流规则 → 导入规则」中打开",
            ));
        }
    }
    let mut doc: serde_yaml_ng::Value = serde_yaml_ng::from_str(text)?;
    doc.apply_merge()?;
    if let Some(nodes) = doc.as_sequence()
        && !nodes.is_empty()
        && nodes.iter().all(|n| n.get("type").is_some())
    {
        return Output::nodes(
            "Clash 节点列表",
            serde_json::to_value(nodes)?
                .as_array()
                .cloned()
                .unwrap_or_default(),
        );
    }
    if doc.get("payload").is_some() || doc.is_sequence() {
        return Err(Error::Invalid("规则列表请在「分流规则 → 导入规则」中打开"));
    }
    if !["rules", "proxies", "proxy-providers"]
        .iter()
        .any(|k| doc.get(k).is_some())
    {
        return Err(Error::Invalid(
            "未识别到代理配置，请检查订阅内容或改用「导入规则」",
        ));
    }
    if nodes_only {
        let nodes = doc
            .get("proxies")
            .and_then(|v| v.as_sequence())
            .ok_or(Error::Invalid("仅提取节点需要静态节点列表"))?;
        return Output::new("Clash · 仅节点", json!({"proxies":nodes}));
    }
    Ok(Output {
        text: text.into(),
        format: if text.starts_with('{') {
            "Clash JSON"
        } else {
            "Clash YAML"
        }
        .into(),
    })
}
