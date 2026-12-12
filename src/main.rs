mod auth;
mod kvm;
mod lxc;
mod storage;
mod telemetry;

use std::env;
use std::net::SocketAddr;

use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse},
    routing::{delete, get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;
use tokio::io::AsyncWriteExt;

use crate::auth::{extract_cookie_token, AuthStore};
use crate::kvm::{
    create_snapshot, create_vm, delete_snapshot, delete_vm, isos_dir, list_snapshots, list_vms,
    rollback_snapshot, start_vm, stop_vm, CreateVmRequest,
};
use crate::lxc::{container_action, create_container, list_containers, CreateContainerRequest};
use crate::storage::{
    delete_iso, download_iso, list_block_disks, list_isos, sanitize_filename, DownloadIsoRequest,
};
use crate::telemetry::collect_telemetry;

const INDEX_HTML: &str = include_str!("assets/index.html");
const APP_CSS: &str = include_str!("assets/app.css");
const APP_JS: &str = include_str!("assets/app.js");
const LOGO_PNG: &[u8] = include_bytes!("assets/logo.png");

#[derive(Clone)]
struct AppState {
    auth: AuthStore,
}

#[derive(Deserialize)]
struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Deserialize)]
struct SnapshotRequest {
    name: String,
}

#[tokio::main]
async fn main() {
    let bind_addr: SocketAddr = env::var("CERO_BIND")
        .unwrap_or_else(|_| "0.0.0.0:8006".into())
        .parse()
        .expect("CERO_BIND must be a valid host:port");

    let state = AppState {
        auth: AuthStore::new(),
    };

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/assets/app.css", get(serve_css))
        .route("/assets/app.js", get(serve_js))
        .route("/assets/logo.png", get(serve_logo))
        .route("/api/v1/health", get(api_health))
        .route("/api/v1/auth/login", post(api_login))
        .route("/api/v1/auth/logout", post(api_logout))
        .route("/api/v1/node/telemetry", get(api_telemetry))
        .route("/api/v1/vms", get(api_list_vms).post(api_create_vm))
        .route("/api/v1/vms/{id}", delete(api_delete_vm))
        .route("/api/v1/vms/{id}/{action}", post(api_vm_action))
        .route(
            "/api/v1/vms/{id}/snapshots",
            get(api_list_snaps).post(api_create_snap),
        )
        .route("/api/v1/vms/{id}/snapshots/{name}", delete(api_delete_snap))
        .route(
            "/api/v1/vms/{id}/snapshots/{name}/rollback",
            post(api_rollback_snap),
        )
        .route(
            "/api/v1/containers",
            get(api_list_cts).post(api_create_ct),
        )
        .route("/api/v1/containers/{name}/{action}", post(api_ct_action))
        .route("/api/v1/storage/isos", get(api_list_isos))
        .route("/api/v1/storage/isos/download", post(api_download_iso))
        .route(
            "/api/v1/storage/isos/upload",
            post(api_upload_iso).layer(DefaultBodyLimit::disable()),
        )
        .route("/api/v1/storage/isos/{name}", delete(api_delete_iso))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .expect("failed to bind Cero VE Native listener");

    println!("Cero VE Native (100% Rust Hypervisor) listening on http://{bind_addr}");

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("server error");
}

async fn require_auth(state: &AppState, headers: &HeaderMap) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let cookie = headers.get(header::COOKIE).and_then(|v| v.to_str().ok());
    if let Some(tok) = extract_cookie_token(cookie) {
        if state.auth.validate(&tok).await {
            return Ok(());
        }
    }
    Err((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Authentication required" }))))
}

async fn serve_index() -> Html<&'static str> {
    Html(INDEX_HTML)
}

async fn serve_css() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], APP_CSS)
}

async fn serve_js() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "application/javascript; charset=utf-8")], APP_JS)
}

async fn serve_logo() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "image/png")], LOGO_PNG)
}

async fn api_health() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "product": "Cero VE Native",
        "engine": "rust-kvm-lxc",
        "version": env!("CARGO_PKG_VERSION")
    }))
}

async fn api_login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> impl IntoResponse {
    if !state.auth.verify_credentials(&req.username, &req.password) {
        return (
            StatusCode::UNAUTHORIZED,
            HeaderMap::new(),
            Json(json!({ "error": "Invalid username or password" })),
        );
    }
    let token = state.auth.create_session().await;
    let mut headers = HeaderMap::new();
    let cookie = format!("CeroSession={token}; Path=/; HttpOnly; SameSite=Lax");
    if let Ok(hv) = HeaderValue::from_str(&cookie) {
        headers.insert(header::SET_COOKIE, hv);
    }
    (StatusCode::OK, headers, Json(json!({ "ok": true, "username": req.username })))
}

async fn api_logout(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let cookie = headers.get(header::COOKIE).and_then(|v| v.to_str().ok());
    if let Some(tok) = extract_cookie_token(cookie) {
        state.auth.revoke(&tok).await;
    }
    let mut out_headers = HeaderMap::new();
    out_headers.insert(
        header::SET_COOKIE,
        HeaderValue::from_static("CeroSession=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"),
    );
    (StatusCode::OK, out_headers, Json(json!({ "ok": true })))
}

async fn api_telemetry(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    Json(json!({
        "telemetry": collect_telemetry(),
        "disks": list_block_disks()
    }))
    .into_response()
}

async fn api_list_vms(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match list_vms() {
        Ok(vms) => Json(json!({ "data": vms })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_create_vm(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateVmRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match create_vm(req) {
        Ok(vm) => (StatusCode::CREATED, Json(json!({ "data": vm }))).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_vm_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, action)): Path<(u32, String)>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let res = match action.as_str() {
        "start" => start_vm(id),
        "shutdown" => stop_vm(id, false),
        "stop" => stop_vm(id, true),
        _ => Err("Unsupported VM action".into()),
    };
    match res {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_delete_vm(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_vm(id) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_snaps(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match list_snapshots(id) {
        Ok(snaps) => Json(json!({ "data": snaps })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_create_snap(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
    Json(req): Json<SnapshotRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match create_snapshot(id, &req.name) {
        Ok(()) => (StatusCode::CREATED, Json(json!({ "ok": true }))).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_rollback_snap(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, name)): Path<(u32, String)>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match rollback_snapshot(id, &name) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_delete_snap(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, name)): Path<(u32, String)>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_snapshot(id, &name) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_cts(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match list_containers() {
        Ok(cts) => Json(json!({ "data": cts })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_create_ct(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateContainerRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match create_container(req) {
        Ok(()) => (StatusCode::CREATED, Json(json!({ "ok": true }))).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_ct_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((name, action)): Path<(String, String)>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match container_action(&name, &action) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_isos(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match list_isos() {
        Ok(isos) => Json(json!({ "data": isos })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_download_iso(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<DownloadIsoRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match download_iso(req).await {
        Ok(name) => (StatusCode::CREATED, Json(json!({ "ok": true, "filename": name }))).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_upload_iso(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let _ = kvm::ensure_dirs();
    while let Ok(Some(mut field)) = multipart.next_field().await {
        if let Some(raw_name) = field.file_name().map(|s| s.to_string()) {
            let clean = match sanitize_filename(&raw_name) {
                Ok(n) => n,
                Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
            };
            let dest = isos_dir().join(&clean);
            let mut file = match tokio::fs::File::create(&dest).await {
                Ok(f) => f,
                Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
            };
            while let Ok(Some(chunk)) = field.chunk().await {
                if let Err(e) = file.write_all(&chunk).await {
                    return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response();
                }
            }
            return (StatusCode::CREATED, Json(json!({ "ok": true, "filename": clean }))).into_response();
        }
    }
    (StatusCode::BAD_REQUEST, Json(json!({ "error": "No file field provided" }))).into_response()
}

async fn api_delete_iso(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_iso(&name) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}
