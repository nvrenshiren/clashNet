use super::*;
use std::collections::HashMap;

pub fn target(s: &str) -> Result<&str> {
    let s = s.trim();
    if !checked_name(s) {
        return Err(Error::Invalid("请选择有效的目标策略"));
    }
    Ok(match s.to_ascii_uppercase().as_str() {
        "DIRECT" | "FREEDOM" => "DIRECT",
        "REJECT" | "BLOCK" | "BLACKHOLE" | "DROP" => "REJECT",
        "REJECT-DROP" => "REJECT-DROP",
        _ => s,
    })
}
fn domain(s: &str) -> Result<String> {
    let s = s.trim();
    if s.is_empty() || s.contains(['/', ':', ',', ' ', '#', '|', '^', '@', '!', '$', '\n', '\r']) {
        return Err(Error::Invalid("无法表示此域名规则"));
    }
    if let Some(v) = s.strip_prefix("+.").or_else(|| s.strip_prefix('.')) {
        return Ok(format!("DOMAIN-SUFFIX,{v}"));
    }
    if s.contains('*') {
        return Ok(format!("DOMAIN-WILDCARD,{s}"));
    }
    Ok(format!("DOMAIN,{s}"))
}
pub fn line(raw: &str, default: &str, override_policy: bool) -> Result<String> {
    let raw = raw.trim();
    if raw.len() > 4096 || raw.contains(['\n', '\r', '\0']) {
        return Err(Error::Invalid("单条规则无效或超过 4096 字节"));
    }
    if raw.starts_with("||") && raw.ends_with('^') {
        let key = &raw[2..raw.len() - 1];
        if key.is_empty() || key.contains(['*', '/', '^', '$', '|', ',']) {
            return Err(Error::Invalid("仅支持简单的域名拦截语法"));
        }
        return Ok(format!("DOMAIN-SUFFIX,{key},{}", target(default)?));
    }
    if raw.eq_ignore_ascii_case("final") || raw.eq_ignore_ascii_case("match") {
        return Ok(format!("MATCH,{}", target(default)?));
    }
    if !raw.contains(',') {
        let part = if let Ok(ip) = raw.parse::<std::net::IpAddr>() {
            if ip.is_ipv4() {
                format!("IP-CIDR,{raw}/32")
            } else {
                format!("IP-CIDR6,{raw}/128")
            }
        } else if let Some((ip, mask)) = raw.split_once('/') {
            let ip = ip
                .parse::<std::net::IpAddr>()
                .map_err(|_| Error::Invalid("请使用域名或 IP 网段"))?;
            if mask
                .parse::<u8>()
                .ok()
                .is_none_or(|m| m > if ip.is_ipv4() { 32 } else { 128 })
            {
                return Err(Error::Invalid("IP 网段掩码无效"));
            }
            format!(
                "{},{raw}",
                if ip.is_ipv4() { "IP-CIDR" } else { "IP-CIDR6" }
            )
        } else {
            domain(raw)?
        };
        return Ok(format!("{part},{}", target(default)?));
    }
    let mut fields: Vec<_> = raw.split(',').map(str::trim).collect();
    let kind = fields[0].to_ascii_uppercase();
    let kind = match kind.as_str() {
        "HOST" => "DOMAIN",
        "HOST-SUFFIX" => "DOMAIN-SUFFIX",
        "HOST-KEYWORD" => "DOMAIN-KEYWORD",
        "HOST-WILDCARD" => "DOMAIN-WILDCARD",
        "IP6-CIDR" | "IP-CIDR6" => "IP-CIDR6",
        "DEST-PORT" => "DST-PORT",
        "SOURCE-IP-CIDR" => "SRC-IP-CIDR",
        "FINAL" => "MATCH",
        t => t,
    };
    if matches!(kind, "AND" | "OR" | "NOT") {
        if !raw.contains("((") {
            return Err(Error::Invalid("逻辑规则需要括号"));
        }
        let tail = raw.rfind(')').ok_or(Error::Invalid("逻辑规则缺少右括号"))? + 1;
        let p = raw[tail..].trim().trim_start_matches(',');
        return Ok(format!(
            "{},{}",
            &raw[..tail],
            target(if p.is_empty() || override_policy {
                default
            } else {
                p
            })?
        ));
    }
    let no_resolve = fields
        .last()
        .is_some_and(|v| v.eq_ignore_ascii_case("no-resolve"));
    if no_resolve {
        fields.pop();
    }
    let min = if kind == "MATCH" { 1 } else { 2 };
    if fields.len() < min || fields.len() > min + 1 || fields.contains(&"") {
        return Err(Error::Invalid("请检查规则字段数量和策略名称"));
    }
    let p = target(if override_policy || fields.len() == min {
        default
    } else {
        fields[min]
    })?;
    if kind == "MATCH" {
        return Ok(format!("MATCH,{p}"));
    }
    if !matches!(
        kind,
        "DOMAIN"
            | "DOMAIN-SUFFIX"
            | "DOMAIN-KEYWORD"
            | "DOMAIN-WILDCARD"
            | "DOMAIN-REGEX"
            | "IP-CIDR"
            | "IP-CIDR6"
            | "SRC-IP-CIDR"
            | "IP-ASN"
            | "SRC-IP-ASN"
            | "SRC-GEOIP"
            | "GEOIP"
            | "GEOSITE"
            | "DST-PORT"
            | "SRC-PORT"
            | "IN-PORT"
            | "IN-TYPE"
            | "IN-NAME"
            | "IN-USER"
            | "PROCESS-NAME"
            | "PROCESS-PATH"
            | "PROCESS-NAME-REGEX"
            | "PROCESS-PATH-REGEX"
            | "PROCESS-PATH-WILDCARD"
            | "PROCESS-NAME-WILDCARD"
            | "NETWORK"
            | "RULE-SET"
            | "DSCP"
            | "UID"
            | "IP-SUFFIX"
            | "SRC-IP-SUFFIX"
    ) {
        return Err(Error::Invalid("规则类型不支持自动转换"));
    }
    Ok(format!(
        "{kind},{},{p}{}",
        fields[1],
        if no_resolve { ",no-resolve" } else { "" }
    ))
}

fn atom(key: &str, val: &str) -> Result<String> {
    if !checked_name(val) {
        return Err(Error::Invalid("规则值包含不支持的字符"));
    }
    let simple = |k: &str| Ok(format!("{k},{val}"));
    match key {
        "domain" if val.starts_with("full:") => simple_suffix("DOMAIN", &val[5..]),
        "domain" if val.starts_with("domain:") => simple_suffix("DOMAIN-SUFFIX", &val[7..]),
        "domain" if val.starts_with("keyword:") => simple_suffix("DOMAIN-KEYWORD", &val[8..]),
        "domain" if val.starts_with("regexp:") => simple_suffix("DOMAIN-REGEX", &val[7..]),
        "domain" if val.starts_with("geosite:") => simple_suffix("GEOSITE", &val[8..]),
        "domain" => simple("DOMAIN"),
        "domain_suffix" => simple_suffix("DOMAIN-SUFFIX", val.trim_start_matches('.')),
        "domain_keyword" | "xray_keyword" => simple("DOMAIN-KEYWORD"),
        "domain_regex" => simple("DOMAIN-REGEX"),
        "network" => simple_suffix("NETWORK", &val.to_ascii_uppercase()),
        "port" => simple("DST-PORT"),
        "source_port" | "sourcePort" => simple("SRC-PORT"),
        "process_name" => simple("PROCESS-NAME"),
        "process_path" => simple("PROCESS-PATH"),
        "geosite" => simple("GEOSITE"),
        "geoip" => simple("GEOIP"),
        "rule_set" => simple("RULE-SET"),
        "ip" | "ip_cidr" | "source" | "source_ip_cidr" => {
            if let Some(v) = val.strip_prefix("geoip:") {
                return simple_suffix(
                    if key == "source" {
                        "SRC-GEOIP"
                    } else {
                        "GEOIP"
                    },
                    v,
                );
            }
            let v = if val.contains('/') {
                val.into()
            } else if val.contains(':') {
                format!("{val}/128")
            } else {
                format!("{val}/32")
            };
            simple_suffix(
                if key.starts_with("source") {
                    "SRC-IP-CIDR"
                } else if val.contains(':') {
                    "IP-CIDR6"
                } else {
                    "IP-CIDR"
                },
                &v,
            )
        }
        _ => Err(Error::Invalid("此路由字段需要原生引擎，请勿拆分复合条件")),
    }
}
fn simple_suffix(kind: &str, s: &str) -> Result<String> {
    if !checked_name(s) {
        return Err(Error::Invalid("路由值为空或包含逗号"));
    }
    Ok(format!("{kind},{s}"))
}
fn combine(op: &str, v: Vec<String>) -> Result<String> {
    if v.is_empty() {
        return Err(Error::Invalid("路由条件不能为空"));
    }
    if v.len() == 1 {
        return Ok(v[0].clone());
    }
    Ok(format!("{op},(({}))", v.join("),(")))
}
pub fn json_rule(
    obj: &Value,
    xray: bool,
    tags: &HashMap<String, String>,
    fallback: &str,
    force: bool,
) -> Result<String> {
    let mut filters = vec![];
    let mut domains = vec![];
    let mut ips = vec![];
    for (k, v) in obj
        .as_object()
        .ok_or(Error::Invalid("JSON 路由条目格式无效"))?
    {
        match k.as_str() {
            "type" if matches!(v.as_str(), Some("field" | "default")) => continue,
            "outbound" | "outboundTag" | "ruleTag" => continue,
            "action" if matches!(v.as_str(), Some("route" | "reject")) => continue,
            "invert" if v == false => continue,
            _ => {}
        }
        let mut alternatives = vec![];
        for item in v
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or(std::slice::from_ref(v))
        {
            let s = match item {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return Err(Error::Invalid("请使用原生引擎处理嵌套路由")),
            };
            let values = if xray && matches!(k.as_str(), "port" | "network" | "sourcePort") {
                s.split(',').collect::<Vec<_>>()
            } else {
                vec![s.as_str()]
            };
            for val in values {
                let key = if xray && k == "domain" && !val.contains(':') {
                    "xray_keyword"
                } else {
                    k.as_str()
                };
                alternatives.push(atom(key, val.trim())?);
            }
        }
        let part = combine("OR", alternatives)?;
        if !xray && k.starts_with("domain") {
            domains.push(part)
        } else if !xray && k == "ip_cidr" {
            ips.push(part)
        } else {
            filters.push(part)
        }
    }
    domains.extend(ips);
    if !domains.is_empty() {
        filters.push(combine("OR", domains)?)
    }
    let condition = combine("AND", filters)?;
    let dest = if force {
        fallback
    } else if obj["action"] == "reject" {
        "REJECT"
    } else {
        let tag = obj["outboundTag"]
            .as_str()
            .or(obj["outbound"].as_str())
            .unwrap_or(fallback);
        if tags.is_empty() {
            tag
        } else {
            tags.get(tag)
                .ok_or(Error::Invalid("路由引用了未定义的出站"))?
                .as_str()
        }
    };
    let dest = if !tags.is_empty() && !force {
        dest
    } else {
        target(dest)?
    };
    let out = format!("{condition},{dest}");
    if out.len() > 4096 {
        return Err(Error::Invalid("合并后的路由过长，请分组处理"));
    }
    Ok(out)
}

pub fn convert(text: &str, default: &str, force: bool) -> Result<Vec<String>> {
    if text.len() > LIMIT {
        return Err(Error::Invalid("规则文件超过 8 MiB"));
    }
    let raw = text.trim_start_matches('\u{feff}').trim();
    let mut out = vec![];
    let first = raw
        .lines()
        .map(str::trim)
        .find(|s| !s.is_empty() && !s.starts_with(['#', ';', '!']) && !s.starts_with("//"))
        .unwrap_or_default();
    let parsed = if first.starts_with(['{', '['])
        && !matches!(
            first.to_ascii_lowercase().as_str(),
            "[rule]" | "[rules]" | "[filter_local]"
        )
        || first.starts_with("/*")
    {
        Some(json::parse(raw).or_else(|_| serde_yaml_ng::from_str::<Value>(raw))?)
    } else if first.starts_with("payload:")
        || first.starts_with("rules:")
        || first.starts_with("- ")
        || first.starts_with("---")
    {
        Some(serde_yaml_ng::from_str::<Value>(raw)?)
    } else {
        None
    };
    let mut seen = HashSet::new();
    let mut add = |idx: usize, res: Result<String>| -> Result<()> {
        let rule = res.map_err(|e| Error::Config(format!("第 {} 条 · {e}", idx + 1)))?;
        if seen.insert(rule.clone()) {
            out.push(rule)
        }
        if out.len() > 20000 {
            return Err(Error::Invalid(
                "最多导入 20000 条，较大的列表请用远程规则集合",
            ));
        }
        Ok(())
    };
    if let Some(v) = parsed {
        let rows = v
            .as_array()
            .or(v["payload"].as_array())
            .or(v["rules"].as_array())
            .or(v["route"]["rules"].as_array())
            .or(v["routing"]["rules"].as_array())
            .ok_or(Error::Invalid("找不到规则数组"))?;
        for (i, item) in rows.iter().enumerate() {
            // 单个字段内的多个候选项互为 OR。拆成相邻规则可避免大型 SRS 超过单行长度。
            // 带端口、网络等复合条件的条目仍作为整体处理。
            if let Some(obj) = item.as_object() {
                let mut meta = serde_json::Map::new();
                let mut criteria = vec![];
                for (key, val) in obj {
                    if matches!(
                        key.as_str(),
                        "type" | "action" | "outbound" | "outboundTag" | "invert" | "ruleTag"
                    ) {
                        meta.insert(key.clone(), val.clone());
                    } else {
                        criteria.push((key, val))
                    }
                }
                if let [(key, Value::Array(values))] = criteria.as_slice()
                    && values.len() > 1
                {
                    let xray = v.get("routing").is_some()
                        || item.get("outboundTag").is_some()
                        || item["type"] == "field";
                    let mut row = Value::Object(meta);
                    for val in values {
                        row[key.as_str()] = val.clone();
                        add(i, json_rule(&row, xray, &HashMap::new(), default, force))?;
                    }
                    continue;
                }
            }
            add(
                i,
                if let Some(s) = item.as_str() {
                    line(s, default, force)
                } else {
                    json_rule(
                        item,
                        v.get("routing").is_some()
                            || item.get("outboundTag").is_some()
                            || item["type"] == "field",
                        &HashMap::new(),
                        default,
                        force,
                    )
                },
            )?;
        }
    } else {
        for (i, s) in raw.lines().enumerate() {
            let s = s.trim();
            if s.is_empty()
                || s.starts_with(['#', ';', '!'])
                || s.starts_with("//")
                || matches!(
                    s.to_ascii_lowercase().as_str(),
                    "[rule]" | "[filter_local]" | "[rules]"
                )
            {
                continue;
            }
            let s = s.split_once(" #").map_or(s, |(v, _)| v.trim());
            if let Some((ip, hosts)) = s.split_once(char::is_whitespace)
                && matches!(ip, "0.0.0.0" | "127.0.0.1" | "::" | "::1")
            {
                for h in hosts.split_whitespace() {
                    add(i, line(h, default, force))?
                }
            } else {
                add(i, line(s, default, force))?
            }
        }
    }
    if out.is_empty() {
        return Err(Error::Invalid("没有可导入的规则"));
    }
    Ok(out)
}
