mod auth;
mod backup;
mod cluster;
mod firewall;
mod kvm;
mod lxc;
mod storage;
mod tasks;
mod telemetry;

use std::env;
use std::net::SocketAddr;
use std::process::Stdio;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Multipart, Path, Query, State,
    },
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse},
    routing::{delete, get, post, put},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::auth::{extract_cookie_token, AuthStore};
use crate::backup::{create_vm_backup, delete_backup, list_backups, restore_backup};
use crate::cluster::{
    add_cluster_node, create_cluster, delete_ha_resource, list_ha_resources, load_cluster,
    remove_cluster_node, run_ha_watchdog, upsert_ha_resource, CreateClusterRequest,
    JoinNodeRequest, UpsertHaRequest,
};
use crate::firewall::{add_rule, delete_rule, list_rules, AddFirewallRuleRequest};
use crate::kvm::{
    create_snapshot, create_vm, delete_snapshot, delete_vm, get_vm_config, isos_dir,
    list_snapshots, list_vms, qmp_shutdown, rollback_snapshot, sanitize_tag, start_vm, stop_vm,
    update_vm, CreateVmRequest, UpdateVmRequest,
};
use crate::lxc::{container_action, create_container, list_containers, CreateContainerRequest};
use crate::storage::{
    delete_iso, download_iso, list_block_disks, list_isos, sanitize_filename, DownloadIsoRequest,
};
use crate::tasks::TaskStore;
use crate::telemetry::collect_telemetry;

const INDEX_HTML: &str = include_str!("assets/index.html");
const APP_CSS: &str = include_str!("assets/app.css");
const APP_JS: &str = include_str!("assets/app.js");
const LOGO_PNG: &[u8] = include_bytes!("assets/logo.png");

#[derive(Clone)]
struct AppState {
    auth: AuthStore,
    tasks: TaskStore,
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

#[derive(Deserialize)]
struct ShellQuery {
    target: Option<String>,
}

#[tokio::main]
async fn main() {
    let bind_addr: SocketAddr = env::var("CERO_BIND")
        .unwrap_or_else(|_| "0.0.0.0:8006".into())
        .parse()
        .expect("CERO_BIND must be a valid host:port");

    let state = AppState {
        auth: AuthStore::new(),
        tasks: TaskStore::new(),
    };

    tokio::spawn(run_ha_watchdog());

    let app = Router::new()
        .route("/", get(serve_index))
        .route("/assets/app.css", get(serve_css))
        .route("/assets/app.js", get(serve_js))
        .route("/assets/logo.png", get(serve_logo))
        .route("/api/v1/health", get(api_health))
        .route("/api/v1/auth/login", post(api_login))
        .route("/api/v1/auth/logout", post(api_logout))
        .route("/api/v1/node/telemetry", get(api_telemetry))
        .route("/api/v1/tasks", get(api_list_tasks))
        .route("/api/v1/cluster", get(api_get_cluster))
        .route("/api/v1/cluster/create", post(api_create_cluster))
        .route("/api/v1/cluster/join", post(api_join_cluster))
        .route("/api/v1/cluster/nodes/{name}", delete(api_remove_cluster_node))
        .route("/api/v1/ha", get(api_list_ha).post(api_upsert_ha))
        .route("/api/v1/ha/{vmid}", delete(api_delete_ha))
        .route("/api/v1/firewall", get(api_list_fw).post(api_add_fw))
        .route("/api/v1/firewall/{id}", delete(api_delete_fw))
        .route("/api/v1/shell/ws", get(ws_shell))
        .route("/api/v1/vms", get(api_list_vms).post(api_create_vm))
        .route("/api/v1/vms/{id}", put(api_update_vm).delete(api_delete_vm))
        .route("/api/v1/vms/{id}/vnc", get(ws_vnc_proxy))
        .route("/api/v1/vms/{id}/backup", post(api_backup_vm))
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
        .route("/api/v1/backups", get(api_list_backups))
        .route("/api/v1/backups/{name}", delete(api_delete_backup))
        .route("/api/v1/backups/{name}/restore", post(api_restore_backup))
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

    println!("Cero VE Native v{} listening on http://{bind_addr}", env!("CARGO_PKG_VERSION"));

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("server error");
}

async fn require_auth(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let cookie = headers.get(header::COOKIE).and_then(|v| v.to_str().ok());
    if let Some(tok) = extract_cookie_token(cookie) {
        if state.auth.validate(&tok).await {
            return Ok(());
        }
    }
    Err((
        StatusCode::UNAUTHORIZED,
        Json(json!({ "error": "Authentication required" })),
    ))
}

async fn serve_index() -> Html<&'static str> {
    Html(INDEX_HTML)
}

async fn serve_css() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], APP_CSS)
}

async fn serve_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "application/javascript; charset=utf-8")],
        APP_JS,
    )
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
    (
        StatusCode::OK,
        headers,
        Json(json!({ "ok": true, "username": req.username })),
    )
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

async fn api_list_tasks(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    Json(json!({ "data": state.tasks.list().await })).into_response()
}

// Inline WebSocket-to-VNC TCP proxy (no external websockify needed)
async fn ws_vnc_proxy(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let cfg = match get_vm_config(id) {
        Ok(c) => c,
        Err(e) => return (StatusCode::NOT_FOUND, Json(json!({ "error": e }))).into_response(),
    };
    let port = cfg.vnc_port;
    ws.protocols(["binary"])
        .on_upgrade(move |socket| handle_vnc_socket(socket, port))
        .into_response()
}

async fn handle_vnc_socket(ws: WebSocket, vnc_port: u16) {
    let Ok(tcp) = TcpStream::connect(("127.0.0.1", vnc_port)).await else {
        return;
    };
    let (mut tcp_read, mut tcp_write) = tcp.into_split();
    let (mut ws_tx, mut ws_rx) = ws.split();

    let to_ws = tokio::spawn(async move {
        let mut buf = [0u8; 16384];
        while let Ok(n) = tcp_read.read(&mut buf).await {
            if n == 0 {
                break;
            }
            if ws_tx.send(Message::Binary(buf[..n].to_vec().into())).await.is_err() {
                break;
            }
        }
    });

    let to_tcp = tokio::spawn(async move {
        while let Some(Ok(msg)) = ws_rx.next().await {
            match msg {
                Message::Binary(data) => {
                    if tcp_write.write_all(&data).await.is_err() {
                        break;
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    let _ = tokio::select! {
        _ = to_ws => {},
        _ = to_tcp => {},
    };
}

// Interactive Host & LXC Web Shell over WebSocket
async fn ws_shell(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ShellQuery>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let target = q.target.unwrap_or_else(|| "host".into());
    ws.on_upgrade(move |socket| handle_shell_socket(socket, target))
        .into_response()
}

async fn handle_shell_socket(ws: WebSocket, target: String) {
    let mut cmd = if let Some(ct) = target.strip_prefix("lxc:") {
        let Ok(clean) = sanitize_tag(ct) else {
            return;
        };
        let mut c = tokio::process::Command::new("lxc-attach");
        c.args(["-n", &clean, "--", "/bin/sh"]);
        c
    } else {
        let mut c = tokio::process::Command::new("/bin/bash");
        c.arg("-i");
        c
    };

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("TERM", "xterm-256color");

    let Ok(mut child) = cmd.spawn() else {
        return;
    };
    let Some(mut stdin) = child.stdin.take() else { return };
    let Some(mut stdout) = child.stdout.take() else { return };
    let Some(mut stderr) = child.stderr.take() else { return };

    let (ws_tx, mut ws_rx) = ws.split();
    let ws_tx = std::sync::Arc::new(tokio::sync::Mutex::new(ws_tx));
    let ws_tx_err = ws_tx.clone();

    let out_task = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        while let Ok(n) = stdout.read(&mut buf).await {
            if n == 0 {
                break;
            }
            let text = String::from_utf8_lossy(&buf[..n]).to_string();
            if ws_tx.lock().await.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    let err_task = tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        while let Ok(n) = stderr.read(&mut buf).await {
            if n == 0 {
                break;
            }
            let text = String::from_utf8_lossy(&buf[..n]).to_string();
            if ws_tx_err.lock().await.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    let in_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = ws_rx.next().await {
            match msg {
                Message::Text(txt) => {
                    if stdin.write_all(txt.as_bytes()).await.is_err() {
                        break;
                    }
                    let _ = stdin.flush().await;
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    let _ = tokio::select! {
        _ = out_task => {},
        _ = err_task => {},
        _ = in_task => {},
    };
    let _ = child.kill().await;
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
    let name = req.name.clone();
    match create_vm(req) {
        Ok(vm) => {
            state
                .tasks
                .record_instant("vm-create", &format!("vm-{} ({name})", vm.config.id), &Ok(()))
                .await;
            (StatusCode::CREATED, Json(json!({ "data": vm }))).into_response()
        }
        Err(e) => {
            state.tasks.record_instant("vm-create", &name, &Err(e.clone())).await;
            (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response()
        }
    }
}

async fn api_update_vm(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
    Json(req): Json<UpdateVmRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match update_vm(id, req) {
        Ok(cfg) => {
            state
                .tasks
                .record_instant("vm-config", &format!("vm-{id}"), &Ok(()))
                .await;
            Json(json!({ "data": cfg })).into_response()
        }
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
        "shutdown" => qmp_shutdown(id).await,
        "stop" => stop_vm(id, true),
        _ => Err("Unsupported VM action".into()),
    };
    state
        .tasks
        .record_instant(&format!("vm-{action}"), &format!("vm-{id}"), &res)
        .await;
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
    let res = delete_vm(id);
    state
        .tasks
        .record_instant("vm-delete", &format!("vm-{id}"), &res)
        .await;
    match res {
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
    let res = create_snapshot(id, &req.name);
    state
        .tasks
        .record_instant("snapshot-create", &format!("vm-{id}@{}", req.name), &res)
        .await;
    match res {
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
    let res = rollback_snapshot(id, &name);
    state
        .tasks
        .record_instant("snapshot-rollback", &format!("vm-{id}@{name}"), &res)
        .await;
    match res {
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
    let res = delete_snapshot(id, &name);
    state
        .tasks
        .record_instant("snapshot-delete", &format!("vm-{id}@{name}"), &res)
        .await;
    match res {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_backups(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match list_backups() {
        Ok(list) => Json(json!({ "data": list })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_backup_vm(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let tasks = state.tasks.clone();
    let tid = tasks.start("backup", &format!("vm-{id}")).await;
    tokio::spawn(async move {
        match create_vm_backup(id).await {
            Ok(archive) => tasks.finish(&tid, true, format!("Created {archive}")).await,
            Err(e) => tasks.finish(&tid, false, e).await,
        }
    });
    (StatusCode::ACCEPTED, Json(json!({ "ok": true }))).into_response()
}

async fn api_restore_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let tid = state.tasks.start("restore", &name).await;
    match restore_backup(&name).await {
        Ok(()) => {
            state.tasks.finish(&tid, true, format!("Restored {name}")).await;
            Json(json!({ "ok": true })).into_response()
        }
        Err(e) => {
            state.tasks.finish(&tid, false, e.clone()).await;
            (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response()
        }
    }
}

async fn api_delete_backup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_backup(&name) {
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
    let name = req.name.clone();
    let res = create_container(req);
    state.tasks.record_instant("ct-create", &name, &res).await;
    match res {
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
    let res = container_action(&name, &action);
    state
        .tasks
        .record_instant(&format!("ct-{action}"), &name, &res)
        .await;
    match res {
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
    let fname = req.filename.clone();
    let tid = state.tasks.start("iso-download", &fname).await;
    match download_iso(req).await {
        Ok(name) => {
            state.tasks.finish(&tid, true, format!("Downloaded {name}")).await;
            (StatusCode::CREATED, Json(json!({ "ok": true, "filename": name }))).into_response()
        }
        Err(e) => {
            state.tasks.finish(&tid, false, e.clone()).await;
            (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response()
        }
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
                Err(e) => {
                    return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response()
                }
            };
            let dest = isos_dir().join(&clean);
            let mut file = match tokio::fs::File::create(&dest).await {
                Ok(f) => f,
                Err(e) => {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": e.to_string() })),
                    )
                        .into_response()
                }
            };
            while let Ok(Some(chunk)) = field.chunk().await {
                if let Err(e) = file.write_all(&chunk).await {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": e.to_string() })),
                    )
                        .into_response();
                }
            }
            state.tasks.record_instant("iso-upload", &clean, &Ok(())).await;
            return (StatusCode::CREATED, Json(json!({ "ok": true, "filename": clean })))
                .into_response();
        }
    }
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "No file field provided" })),
    )
        .into_response()
}

async fn api_delete_iso(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let res = delete_iso(&name);
    state.tasks.record_instant("iso-delete", &name, &res).await;
    match res {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_get_cluster(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    Json(json!({ "data": load_cluster() })).into_response()
}

async fn api_create_cluster(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateClusterRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match create_cluster(req) {
        Ok(c) => {
            state.tasks.record_instant("cluster-create", &c.cluster_name, &Ok(())).await;
            (StatusCode::CREATED, Json(json!({ "data": c }))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_join_cluster(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<JoinNodeRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let n = req.name.clone();
    match add_cluster_node(req) {
        Ok(c) => {
            state.tasks.record_instant("cluster-join", &n, &Ok(())).await;
            Json(json!({ "data": c })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_remove_cluster_node(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match remove_cluster_node(&name) {
        Ok(c) => {
            state.tasks.record_instant("cluster-remove", &name, &Ok(())).await;
            Json(json!({ "data": c })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_ha(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    Json(json!({ "data": list_ha_resources() })).into_response()
}

async fn api_upsert_ha(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<UpsertHaRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    let vmid = req.vmid;
    match upsert_ha_resource(req) {
        Ok(list) => {
            state.tasks.record_instant("ha-policy", &format!("vm-{vmid}"), &Ok(())).await;
            Json(json!({ "data": list })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_delete_ha(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(vmid): Path<u32>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_ha_resource(vmid) {
        Ok(list) => Json(json!({ "data": list })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_list_fw(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    Json(json!({ "data": list_rules() })).into_response()
}

async fn api_add_fw(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AddFirewallRuleRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match add_rule(req) {
        Ok(rules) => {
            state.tasks.record_instant("firewall-add", "datacenter", &Ok(())).await;
            (StatusCode::CREATED, Json(json!({ "data": rules }))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn api_delete_fw(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u32>,
) -> impl IntoResponse {
    if let Err(e) = require_auth(&state, &headers).await {
        return e.into_response();
    }
    match delete_rule(id) {
        Ok(rules) => Json(json!({ "data": rules })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}
