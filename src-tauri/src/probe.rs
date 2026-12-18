use crate::{
    error::{Error, Result},
    subscription,
};
use serde_json::{Value, json};
use std::{
    io::Read,
    time::{Duration, Instant},
};
// 只展示服务公开返回的区域信号，不根据另一个网站的出口推断播放权限。
fn region(text: &str) -> Option<String> {
    let accept = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_uppercase());
    for line in text.lines() {
        if let Some(code) = line.strip_prefix("loc=")
            && accept(code.trim())
        {
            return Some(code.trim().into());
        }
    }
    for field in [
        "countryCode",
        "currentCountryCode",
        "gl",
        "regionCode",
        "currentTerritory",
        "userCountry",
        "country",
        "region",
        "userCountryCode",
        "country_code",
    ] {
        let prefix = format!("\"{field}\"");
        if let Some((_, tail)) = text.split_once(&prefix)
            && let Some(raw) = tail
                .trim_start()
                .strip_prefix(':')
                .and_then(|s| s.trim_start().strip_prefix('"'))
            && let Some((code, _)) = raw.split_once('"')
            && accept(code)
        {
            return Some(code.into());
        }
    }
    None
}
fn verdict(host: &str, path: &str, code: u16, body: &str) -> (&'static str, &'static str) {
    let lower = body.to_ascii_lowercase();
    if code == 429 || lower.contains("cf-chl-") || lower.contains("captcha required") {
        return ("unknown", "触发限流或人机验证");
    }
    if path.starts_with("unavailable")
        || (host.ends_with("disneyplus.com") && path.starts_with("preview"))
        || [
            "not available in your country",
            "not available in your region",
            "not supported in your country",
            "isn't available in your country",
            "not available in your location",
            "forbidden-location",
            "unsupported_country",
            "\"isservicerestricted\":true",
            "\"isservicerestricted\": true",
            "premium is not available",
        ]
        .iter()
        .any(|s| lower.contains(s))
    {
        return ("restricted", "服务提示地区受限");
    }
    if !(200..300).contains(&code) {
        return ("unknown", "请求未成功，无法判断地区");
    }
    if host == "api.bilibili.com" {
        let result = serde_json::from_str::<Value>(body).ok();
        return match result.as_ref().and_then(|r| r["code"].as_i64()) {
            Some(0) => ("available", "样本接口可用"),
            Some(-10403) => ("restricted", "样本接口返回地区限制"),
            _ => ("unknown", "样本接口未确认"),
        };
    }
    if host == "www.primevideo.com"
        && (lower.contains("\"isservicerestricted\":false")
            || lower.contains("\"isservicerestricted\": false"))
    {
        return ("available", "服务报告当前地区可用");
    }
    if host == "www.youtube.com"
        && lower.contains("youtube premium")
        && (lower.contains("start trial")
            || lower.contains("try it free")
            || lower.contains("get youtube premium"))
    {
        return ("available", "页面提供 Premium 订阅");
    }
    if host == "www.netflix.com" && path.contains("title/") && lower.contains("og:title") {
        return ("available", "样本详情页可访问");
    }
    if region(body).is_some() {
        ("region", "检测到响应地区")
    } else {
        ("reachable", "页面可达，地区未知")
    }
}
pub fn site(port: u16, url: &str, location: bool) -> Result<Value> {
    let uri = subscription::url(if location { "https://ipwho.is/" } else { url })?;
    if !uri.username().is_empty() || uri.password().is_some() {
        return Err(Error::Invalid("测试地址不能包含用户凭据"));
    }
    let media = matches!(
        uri.host_str(),
        Some(
            "www.netflix.com"
                | "www.disneyplus.com"
                | "www.youtube.com"
                | "www.primevideo.com"
                | "www.spotify.com"
                | "www.tiktok.com"
                | "api.bilibili.com"
                | "ani.gamer.com.tw"
                | "muse.ai"
                | "chatgpt.com"
                | "claude.ai"
                | "gemini.google.com"
        )
    );
    let host = uri.host_str().unwrap_or_default().to_owned();
    let client = reqwest::blocking::Client::builder()
        .proxy(reqwest::Proxy::all(format!("http://127.0.0.1:{port}"))?)
        .user_agent("whzhuke-clash")
        .timeout(Duration::from_secs(12))
        .build()?;
    let start = Instant::now();
    let response = client
        .get(uri)
        .send()
        .map_err(|e| Error::Http(e.without_url()))?;
    let mut result = json!({"code":response.status().as_u16(),"ms":start.elapsed().as_millis(),"site":response.url().host_str()});
    if location {
        let info: Value = serde_json::from_reader(response.take(65536))?;
        if info["success"] != true {
            return Err(Error::Invalid("无法获取出口位置"));
        }
        result["location"] = json!({"ip":info["ip"],"country":info["country"],"region":info["region"],"city":info["city"],"isp":info["connection"]["isp"],"timezone":info["timezone"]["id"]})
    } else if media {
        let mut bytes = Vec::new();
        let path = response.url().path().trim_start_matches('/').to_string();
        let status = response.status().as_u16();
        let same = response.url().host_str() == Some(host.as_str());
        response.take(1024 * 1024).read_to_end(&mut bytes)?;
        let text = String::from_utf8_lossy(&bytes);
        let (state, reason) = if same {
            verdict(&host, &path, status, &text)
        } else {
            ("unknown", "跳转至其他服务，无法判断")
        };
        if same {
            result["region"] = json!(region(&text));
        }
        result["restricted"] = json!(state == "restricted");
        result["state"] = json!(state);
        result["reason"] = json!(reason);
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn media_regions() {
        assert_eq!(region("ip=192.0.2.0\nloc=JP\n").as_deref(), Some("JP"));
        assert_eq!(region(r#"{"countryCode": "SG"}"#).as_deref(), Some("SG"));
        assert!(region("test").is_none())
    }
    #[test]
    fn distinguish_media_signals() {
        let test = |h, c, b| verdict(h, "", c, b).0;
        assert_eq!(
            test("api.bilibili.com", 200, r#"{"code":-10403}"#),
            "restricted"
        );
        assert_eq!(test("api.bilibili.com", 200, r#"{"code":0}"#), "available");
        assert_eq!(
            test(
                "www.primevideo.com",
                200,
                r#"{"isServiceRestricted":false}"#
            ),
            "available"
        );
        assert_eq!(test("www.netflix.com", 200, "ok"), "reachable");
        assert_eq!(test("chatgpt.com", 200, "loc=US"), "region");
        assert_eq!(test("claude.ai", 403, "Denied"), "unknown");
        assert_eq!(
            test("www.spotify.com", 429, "not available in your country"),
            "unknown"
        );
    }
    #[test]
    fn local_proxy_probe() -> Result<()> {
        use std::{io::Write, net::TcpListener};
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let t = std::thread::spawn(move || -> Result<()> {
            let (mut stream, _) = listener.accept()?;
            let mut buf = [0; 2048];
            let len = stream.read(&mut buf)?;
            assert!(String::from_utf8_lossy(&buf[..len]).starts_with("GET http://probe.invalid/"));
            stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")?;
            Ok(())
        });
        assert_eq!(site(port, "http://probe.invalid", false)?["code"], 204);
        t.join().map_err(|_| Error::Invalid("测试代理异常"))??;
        Ok(())
    }
}
