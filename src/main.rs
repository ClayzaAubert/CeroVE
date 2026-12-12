mod pve;

use std::env;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::RwLock;

use axum::{
    body::Body,
    extract::{Path, Request, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, Response, StatusCode},
    response::{Html, IntoResponse},
    routing::{any, get, post},
    Json, Router,
};
use serde_json::json;

use crate::pve::{
    apply_demo_action, create_demo_workload, seed_demo_resources, ClusterResource,
    DemoActionRequest, DemoCreateRequest,
};

const INDEX_HTML: &str = include_str!("assets/index.html");
const APP_CSS: &str = include_str!("assets/app.css");
const APP_JS: &str = include_str!("assets/app.js");
const LOGO_PNG: &[u8] = include_bytes!("assets/logo.png");

#[derive(Clone)]
struct AppState {
    pve_url: String,
    demo_mode: bool,
    http: reqwest::Client,
    upload_http: reqwest::Client,
    demo_resources: Arc<RwLock<Vec<ClusterResource>>>,
}

#[tokio::main]
async fn main() {
    let bind_addr: SocketAddr = env::var("CERO_BIND")
        .unwrap_or_else(|_| "0.0.0.0:8080".into())
        .parse()
        .expect("CERO_BIND must be a valid host:port");

    let pve_url = env::var("CERO_PVE_URL")
        .unwrap_or_else(|_| "https://127.0.0.1:8006".into())
        .trim_end_matches('/')
        .to_string();

    let demo_mode = env::var("CERO_DEMO")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    // Local PVE 9 API uses a self-signed certificate on 127.0.0.1:8006.
    let http = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .expect("failed to build HTTP client");

    // Dedicated client without short timeout for streaming large ISO/template uploads.
    let upload_http = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .expect("failed to build upload HTTP client");

    let state = AppState {
        pve_url,
        demo_mode,
        http,
        upload_http,
        demo_resources: Arc::new(RwLock::new(seed_demo_resources())),
    };

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/assets/app.css", get(serve_css))
        .route("/assets/app.js", get(serve_js))
        .route("/assets/logo.png", get(serve_logo))
        .route("/cero/health", get(health_check))
        .route("/cero/demo/resources", get(demo_list))
        .route("/cero/demo/action", post(demo_action))
        .route("/cero/demo/create", post(demo_create))
        .route("/api2/json/{*path}", any(proxy_pve_api))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .expect("failed to bind listener");

    println!("Cero VE server listening on http://{bind_addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

async fn serve_index() -> Html<&'static str> {
    Html(INDEX_HTML)
}

async fn serve_css() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], APP_CSS)
}

async fn serve_js() -> impl IntoResponse {
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        APP_JS,
    )
}

async fn serve_logo() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "image/png")], LOGO_PNG)
}

async fn health_check(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "product": "Cero VE",
        "version": env!("CARGO_PKG_VERSION"),
        "pve_target": state.pve_url,
        "demo_mode": state.demo_mode
    }))
}

async fn demo_list(State(state): State<AppState>) -> impl IntoResponse {
    let data = state.demo_resources.read().await;
    Json(json!({ "data": *data }))
}

async fn demo_action(
    State(state): State<AppState>,
    Json(req): Json<DemoActionRequest>,
) -> impl IntoResponse {
    let mut data = state.demo_resources.write().await;
    match apply_demo_action(&mut data, &req.id, &req.action) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true }))).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

async fn demo_create(
    State(state): State<AppState>,
    Json(req): Json<DemoCreateRequest>,
) -> impl IntoResponse {
    let mut data = state.demo_resources.write().await;
    match create_demo_workload(&mut data, req) {
        Ok(created) => (StatusCode::CREATED, Json(json!({ "data": created }))).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

async fn proxy_pve_api(
    State(state): State<AppState>,
    Path(path): Path<String>,
    req: Request,
) -> Response<Body> {
    let query = req
        .uri()
        .query()
        .map(|q| format!("?{q}"))
        .unwrap_or_default();
    let target_url = format!("{}/api2/json/{}{}", state.pve_url, path, query);

    let method = reqwest::Method::from_bytes(req.method().as_str().as_bytes())
        .unwrap_or(reqwest::Method::GET);

    let mut forward_headers = reqwest::header::HeaderMap::new();
    for name in [
        "cookie",
        "csrfpreventiontoken",
        "content-type",
        "content-length",
        "accept",
    ] {
        if let Some(val) = req.headers().get(name) {
            if let Ok(parsed_name) = reqwest::header::HeaderName::from_bytes(name.as_bytes()) {
                if let Ok(parsed_val) = reqwest::header::HeaderValue::from_bytes(val.as_bytes()) {
                    forward_headers.insert(parsed_name, parsed_val);
                }
            }
        }
    }

    let is_upload = path.ends_with("/upload");
    let client = if is_upload {
        &state.upload_http
    } else {
        &state.http
    };

    let upstream = if is_upload {
        let stream_body = reqwest::Body::wrap_stream(req.into_body().into_data_stream());
        client
            .request(method, &target_url)
            .headers(forward_headers)
            .body(stream_body)
            .send()
            .await
    } else {
        let body_bytes = match axum::body::to_bytes(req.into_body(), 16 * 1024 * 1024).await {
            Ok(b) => b,
            Err(_) => {
                return (StatusCode::BAD_REQUEST, "Request body too large").into_response();
            }
        };
        client
            .request(method, &target_url)
            .headers(forward_headers)
            .body(body_bytes)
            .send()
            .await
    };

    match upstream {
        Ok(resp) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            let mut out_headers = HeaderMap::new();
            for (k, v) in resp.headers() {
                let lower = k.as_str().to_ascii_lowercase();
                if lower == "content-type" || lower == "set-cookie" {
                    if let (Ok(hn), Ok(hv)) = (
                        HeaderName::from_bytes(k.as_str().as_bytes()),
                        HeaderValue::from_bytes(v.as_bytes()),
                    ) {
                        out_headers.append(hn, hv);
                    }
                }
            }
            let bytes = resp.bytes().await.unwrap_or_default();

            // PVE /access/ticket returns ticket in JSON body (not Set-Cookie); set PVEAuthCookie here
            if path == "access/ticket" && status.is_success() {
                if let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                    if let Some(ticket) = parsed.pointer("/data/ticket").and_then(|v| v.as_str()) {
                        let encoded: String = ticket
                            .bytes()
                            .map(|b| match b {
                                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                                    (b as char).to_string()
                                }
                                _ => format!("%{b:02X}"),
                            })
                            .collect();
                        let cookie = format!("PVEAuthCookie={encoded}; Path=/; SameSite=Lax");
                        if let Ok(hv) = HeaderValue::from_str(&cookie) {
                            out_headers.append(header::SET_COOKIE, hv);
                        }
                    }
                }
            }

            let mut builder = Response::builder().status(status);
            if let Some(headers_mut) = builder.headers_mut() {
                *headers_mut = out_headers;
            }
            builder.body(Body::from(bytes)).unwrap_or_else(|_| {
                (StatusCode::INTERNAL_SERVER_ERROR, "Response error").into_response()
            })
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "error": format!("Unable to reach PVE API ({}): {}", state.pve_url, err)
            })),
        )
            .into_response(),
    }
}
