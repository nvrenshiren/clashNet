use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

pub struct Pac {
    pub url: String,
    stop: Arc<AtomicBool>,
}
impl Drop for Pac {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release)
    }
}
impl Pac {
    pub fn start(port: u16, exceptions: &[String]) -> Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        listener.set_nonblocking(true)?;
        let path = format!("/{}.pac", uuid::Uuid::new_v4());
        let url = format!("http://{}{path}", listener.local_addr()?);
        let mut rules = vec!["localhost".to_owned(), "127.*".to_owned(), "::1".to_owned()];
        rules.extend_from_slice(exceptions);
        let body = format!(
            r#"function FindProxyForURL(url,host){{
 var skip={};
 for(var i=0;i<skip.length;i++){{if(shExpMatch(host,skip[i]))return "DIRECT";}}
 return "PROXY 127.0.0.1:{port}";
}}"#,
            serde_json::to_string(&rules)?
        );
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/x-ns-proxy-autoconfig\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let expected = format!("GET {path} HTTP/");
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        std::thread::spawn(move || {
            while !flag.load(Ordering::Acquire) {
                let Ok((mut conn, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(60));
                    continue;
                };
                let _ = conn.set_read_timeout(Some(Duration::from_millis(500)));
                let _ = conn.set_write_timeout(Some(Duration::from_millis(500)));
                let mut bytes = [0; 4096];
                if let Ok(n) = conn.read(&mut bytes)
                    && bytes[..n].starts_with(expected.as_bytes())
                {
                    let _ = conn.write_all(response.as_bytes());
                } else {
                    let _ = conn.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                }
            }
        });
        Ok(Self { url, stop })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_pac() -> Result<()> {
        let pac = Pac::start(18000, &["*.example".into()])?;
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()?;
        let body = client.get(&pac.url).send()?.text()?;
        assert!(body.contains("PROXY 127.0.0.1:18000") && body.contains("*.example"));
        assert_eq!(client.get(format!("{}x", pac.url)).send()?.status(), 404);
        Ok(())
    }
}
