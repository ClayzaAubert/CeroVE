use std::env;
use std::fs::File;
use std::io::BufReader;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;

use tokio::io::{copy_bidirectional, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::TlsAcceptor;

const INDEX_HTML: &[u8] = include_bytes!("../assets/index.html");
const APP_CSS: &[u8] = include_bytes!("../assets/app.css");
const APP_JS: &[u8] = include_bytes!("../assets/app.js");
const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");

const DEFAULT_CERT: &str = "/etc/cero-ve/tls/cert.pem";
const DEFAULT_KEY: &str = "/etc/cero-ve/tls/key.pem";

#[tokio::main]
async fn main() {
    let bind_addr: SocketAddr = env::var("CERO_PROXY_BIND")
        .unwrap_or_else(|_| "0.0.0.0:8006".into())
        .parse()
        .expect("CERO_PROXY_BIND must be host:port");

    let daemon_addr = env::var("CERO_DAEMON_ADDR").unwrap_or_else(|_| "127.0.0.1:85".into());
    let tls_enabled = env::var("CERO_PROXY_TLS").map(|v| v != "0").unwrap_or(true);
    let cert_path = env::var("CERO_TLS_CERT").unwrap_or_else(|_| DEFAULT_CERT.into());
    let key_path = env::var("CERO_TLS_KEY").unwrap_or_else(|_| DEFAULT_KEY.into());

    let tls_acceptor = if tls_enabled && Path::new(&cert_path).exists() && Path::new(&key_path).exists() {
        load_tls_acceptor(&cert_path, &key_path).ok()
    } else {
        None
    };

    let listener = TcpListener::bind(bind_addr)
        .await
        .expect("cero-proxy failed to bind");

    let scheme = if tls_acceptor.is_some() { "https" } else { "http" };
    println!(
        "cero-proxy v{} listening on {scheme}://{bind_addr} -> cero-daemon ({daemon_addr})",
        env!("CARGO_PKG_VERSION")
    );

    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        let target = daemon_addr.clone();
        let acceptor = tls_acceptor.clone();
        tokio::spawn(async move {
            if let Some(acc) = acceptor {
                // Auto-detect TLS ClientHello (0x16) vs plain HTTP on same port 8006
                let mut first = [0u8; 1];
                if let Ok(Ok(1)) = tokio::time::timeout(
                    std::time::Duration::from_secs(5),
                    stream.peek(&mut first),
                )
                .await
                {
                    if first[0] == 0x16 {
                        if let Ok(tls_stream) = acc.accept(stream).await {
                            handle_stream(tls_stream, &target).await;
                        }
                        return;
                    }
                }
            }
            handle_stream(stream, &target).await;
        });
    }
}

fn load_tls_acceptor(cert_path: &str, key_path: &str) -> Result<TlsAcceptor, String> {
    let cert_file = File::open(cert_path).map_err(|e| e.to_string())?;
    let mut cert_reader = BufReader::new(cert_file);
    let certs: Vec<_> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let key_file = File::open(key_path).map_err(|e| e.to_string())?;
    let mut key_reader = BufReader::new(key_file);
    let key = rustls_pemfile::private_key(&mut key_reader)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No private key found in PEM".to_string())?;

    let cfg = ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| e.to_string())?;
    Ok(TlsAcceptor::from(Arc::new(cfg)))
}

async fn handle_stream<S>(mut client: S, target: &str)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut buf = [0u8; 4096];
    let Ok(n) = client.read(&mut buf).await else {
        return;
    };
    if n == 0 {
        return;
    }

    let head = String::from_utf8_lossy(&buf[..n]);
    let first_line = head.lines().next().unwrap_or("");

    // Serve embedded static UI directly from non-root cero-proxy (no-cache so updates apply instantly)
    if let Some((ct, body)) = match_static_asset(first_line) {
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {ct}\r\nCache-Control: no-store, no-cache, must-revalidate\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = client.write_all(resp.as_bytes()).await;
        let _ = client.write_all(body).await;
        let _ = client.shutdown().await;
        return;
    }

    // Transparently splice HTTP API, streaming ISO uploads, and WebSockets to cero-daemon
    match TcpStream::connect(target).await {
        Ok(mut upstream) => {
            if upstream.write_all(&buf[..n]).await.is_err() {
                return;
            }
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
}

fn match_static_asset(first_line: &str) -> Option<(&'static str, &'static [u8])> {
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let uri = parts.next().unwrap_or("");
    if method != "GET" {
        return None;
    }
    let path = uri.split('?').next().unwrap_or(uri);
    match path {
        "/" | "/index.html" => Some(("text/html; charset=utf-8", INDEX_HTML)),
        "/assets/app.css" => Some(("text/css; charset=utf-8", APP_CSS)),
        "/assets/app.js" => Some(("application/javascript; charset=utf-8", APP_JS)),
        "/assets/logo.png" => Some(("image/png", LOGO_PNG)),
        _ => None,
    }
}
