use std::env;
use std::net::SocketAddr;

use tokio::io::{copy_bidirectional, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const INDEX_HTML: &[u8] = include_bytes!("../assets/index.html");
const APP_CSS: &[u8] = include_bytes!("../assets/app.css");
const APP_JS: &[u8] = include_bytes!("../assets/app.js");
const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");

#[tokio::main]
async fn main() {
    let bind_addr: SocketAddr = env::var("CERO_PROXY_BIND")
        .unwrap_or_else(|_| "0.0.0.0:8006".into())
        .parse()
        .expect("CERO_PROXY_BIND must be host:port");

    let daemon_addr = env::var("CERO_DAEMON_ADDR").unwrap_or_else(|_| "127.0.0.1:85".into());

    let listener = TcpListener::bind(bind_addr)
        .await
        .expect("cero-proxy failed to bind");

    println!(
        "cero-proxy v{} listening on http://{bind_addr} -> cero-daemon ({daemon_addr})",
        env!("CARGO_PKG_VERSION")
    );

    loop {
        let Ok((mut client, _)) = listener.accept().await else {
            continue;
        };
        let target = daemon_addr.clone();
        tokio::spawn(async move {
            let mut peek_buf = [0u8; 512];
            let Ok(n) = client.peek(&mut peek_buf).await else {
                return;
            };
            let head = String::from_utf8_lossy(&peek_buf[..n]);
            let first_line = head.lines().next().unwrap_or("");

            // Serve embedded static UI directly from non-root cero-proxy
            if let Some((ct, body)) = match_static_asset(first_line) {
                let mut discard = [0u8; 2048];
                let _ = client.try_read(&mut discard);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = client.write_all(resp.as_bytes()).await;
                let _ = client.write_all(body).await;
                let _ = client.shutdown().await;
                return;
            }

            // Transparently splice HTTP API, streaming ISO uploads, and WebSockets to cero-daemon
            match TcpStream::connect(&target).await {
                Ok(mut upstream) => {
                    let _ = copy_bidirectional(&mut client, &mut upstream).await;
                }
                Err(_) => {
                    let msg = r#"{"error":"cero-daemon (127.0.0.1:85) is not running"}"#;
                    let resp = format!(
                        "HTTP/1.1 502 Bad Gateway\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{msg}",
                        msg.len()
                    );
                    let _ = client.write_all(resp.as_bytes()).await;
                }
            }
        });
    }
}

fn match_static_asset(first_line: &str) -> Option<(&'static str, &'static [u8])> {
    if first_line.starts_with("GET / HTTP/") || first_line.starts_with("GET /index.html HTTP/") {
        Some(("text/html; charset=utf-8", INDEX_HTML))
    } else if first_line.starts_with("GET /assets/app.css HTTP/") {
        Some(("text/css; charset=utf-8", APP_CSS))
    } else if first_line.starts_with("GET /assets/app.js HTTP/") {
        Some(("application/javascript; charset=utf-8", APP_JS))
    } else if first_line.starts_with("GET /assets/logo.png HTTP/") {
        Some(("image/png", LOGO_PNG))
    } else {
        None
    }
}
