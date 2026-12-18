use crate::error::{Error, Result};
use rquickjs::{Context, Runtime};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::time::{Duration, Instant};

#[derive(Default, Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Extension {
    pub merge: String,
    pub script: String,
    pub rules: Vec<String>,
    pub chain: Vec<String>,
    pub connected: bool,
}

fn merge(base: &mut Mapping, patch: Mapping) -> Result<()> {
    for (key, v) in patch {
        let name = key.as_str().ok_or(Error::Invalid("覆写字段必须为文本"))?;
        if v.is_null() {
            base.remove(&key);
            continue;
        }
        let target = name.trim_matches(['+', '-']);
        if target != name {
            let values = v
                .as_sequence()
                .ok_or(Error::Invalid("前置、后置和删除操作需要列表"))?;
            let items = base
                .entry(Value::from(target))
                .or_insert(Value::Sequence(vec![]))
                .as_sequence_mut()
                .ok_or(Error::Invalid("要编辑的字段不是列表"))?;
            if name.starts_with('-') {
                items.retain(|i| !values.iter().any(|n| n == i || i.get("name") == Some(n)))
            } else if name.starts_with('+') {
                items.splice(0..0, values.iter().cloned());
            } else {
                items.extend(values.iter().cloned());
            }
        } else if let (Some(parent), Value::Mapping(child)) =
            (base.get_mut(&key).and_then(Value::as_mapping_mut), &v)
        {
            merge(parent, child.clone())?;
        } else {
            base.insert(key, v);
        }
    }
    Ok(())
}

fn script(input: &Mapping, source: &str, profile: &str) -> Result<(Mapping, Vec<String>)> {
    // 每次独立创建不带模块加载器和宿主桥接的 JS 上下文。绝不在 WebView 中执行。
    let js_err = |_: rquickjs::Error| {
        Error::Invalid("脚本失败，请检查 main(config, profileName) 的语法、返回值和资源限制")
    };
    let runtime = Runtime::new().map_err(js_err)?;
    runtime.set_memory_limit(48 * 1024 * 1024);
    runtime.set_max_stack_size(384 * 1024);
    let start = Instant::now();
    runtime.set_interrupt_handler(Some(Box::new(move || {
        start.elapsed() > Duration::from_millis(600)
    })));
    let ctx = Context::full(&runtime).map_err(js_err)?;
    let data = serde_json::to_string(input)?;
    let name = serde_json::to_string(profile)?;
    let code = format!(
        r#""use strict";
 const output=[];
 const log=(...args)=>{{ if(output.length<50)output.push(args.join(" ").slice(0,512)) }};
 const console={{log,info:log,warn:log,error:log}};
 {source}
 const next = main(JSON.parse({}),{name});
 if(!next || typeof next!=="object" || Array.isArray(next) || next.then) throw Error("invalid result");
 JSON.stringify([next,output]);"#,
        serde_json::to_string(&data)?
    );
    let output = ctx.with(|c| c.eval::<String, _>(code)).map_err(js_err)?;
    if output.len() > 8 * 1024 * 1024 {
        return Err(Error::Invalid("脚本输出超过 8 MiB"));
    }
    Ok(serde_json::from_str(&output)?)
}

impl Extension {
    pub fn apply(&self, cfg: &mut Mapping, name: &str) -> Result<Vec<String>> {
        if !self.merge.trim().is_empty() {
            merge(cfg, serde_yaml_ng::from_str(&self.merge)?)?;
        }
        let mut logs = vec![];
        if !self.script.trim().is_empty() {
            (*cfg, logs) = script(cfg, &self.script, name)?;
        }
        if !self.rules.is_empty() {
            let rules = cfg
                .entry("rules".into())
                .or_insert_with(|| Value::Sequence(vec![]))
                .as_sequence_mut()
                .ok_or(Error::Invalid("规则必须为列表"))?;
            rules.splice(0..0, self.rules.iter().map(|r| Value::String(r.clone())));
        }
        if self.connected {
            if self.chain.len() < 2 {
                return Err(Error::Invalid("代理链至少需要两个节点"));
            }
            let mut seen = std::collections::HashSet::new();
            let proxies = cfg
                .get_mut("proxies")
                .and_then(Value::as_sequence_mut)
                .ok_or(Error::Invalid("此配置没有静态节点"))?;
            let mut extra = vec![];
            for (i, node) in self.chain.iter().enumerate() {
                if !seen.insert(node) {
                    return Err(Error::Invalid("代理链不能重复使用同一节点"));
                }
                let mut hop = proxies
                    .iter()
                    .find(|p| p.get("name").and_then(Value::as_str) == Some(node))
                    .cloned()
                    .ok_or(Error::Invalid("代理链包含已失效的节点，请重新选择"))?;
                let label = format!("逐科链路-{}", i + 1);
                if proxies
                    .iter()
                    .any(|p| p["name"].as_str() == Some(label.as_str()))
                {
                    return Err(Error::Invalid("代理链与现有节点重名"));
                }
                hop["name"] = label.into();
                if i > 0 {
                    hop["dialer-proxy"] = format!("逐科链路-{i}").into();
                }
                extra.push(hop);
            }
            proxies.extend(extra);
            let target = format!("逐科链路-{}", self.chain.len());
            cfg.insert(
                "rules".into(),
                serde_yaml_ng::to_value([format!("MATCH,{target}")])?,
            );
        }
        Ok(logs)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layers() -> Result<()> {
        let mut cfg: Mapping =
            serde_yaml_ng::from_str("proxies: [{name: A}, {name: B}]\nrules: ['MATCH,DIRECT']")?;
        let ext = Extension {
            merge: "-proxies: [B]\n+rules: ['DOMAIN,a.test,DIRECT']".into(),
            script: "function main(c,n){console.log(n); c.ipv6=true; return c}".into(),
            ..Default::default()
        };
        assert_eq!(ext.apply(&mut cfg, "test")?, ["test"]);
        assert_eq!(cfg["proxies"].as_sequence().map(Vec::len), Some(1));
        assert_eq!(cfg["rules"][0], "DOMAIN,a.test,DIRECT");
        assert_eq!(cfg["ipv6"], true);
        assert!(script(&cfg, "function main(){while(true){}}", "").is_err());
        Ok(())
    }
}
