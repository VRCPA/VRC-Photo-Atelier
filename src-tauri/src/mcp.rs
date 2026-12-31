use crate::brand::{app_version, brand};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, watch, Mutex as AsyncMutex};

pub const SUPPORTED_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
pub const MAX_BODY: usize = 4 * 1024 * 1024 + 16 * 1024;
pub const CALL_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_HEADER_BYTES: usize = 32 * 1024;

#[derive(Deserialize)]
struct ToolBundle {
    instructions: String,
    tools: Vec<Value>,
}

struct CompiledTools {
    instructions: String,
    tools: Vec<Value>,
    names: HashSet<String>,
}

fn compiled_tools() -> &'static CompiledTools {
    static CELL: OnceLock<CompiledTools> = OnceLock::new();
    CELL.get_or_init(|| {
        let bundle: ToolBundle = serde_json::from_str(include_str!("../mcp-tools.json"))
            .expect("invalid src-tauri/mcp-tools.json");
        let names = bundle
            .tools
            .iter()
            .filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_string))
            .collect();
        CompiledTools {
            instructions: bundle.instructions,
            tools: bundle.tools,
            names,
        }
    })
}

pub fn all_tool_count() -> usize {
    compiled_tools().tools.len()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub running: bool,
    pub port: u16,
    pub error: Option<String>,
}

impl Default for McpStatus {
    fn default() -> Self {
        Self {
            running: false,
            port: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCallEvent {
    pub id: u64,
    pub name: String,
    pub args: Value,
}

#[derive(Debug, Clone)]
pub enum DisabledTools {
    None,
    List(Vec<String>),
    Invalid,
}

pub struct McpPolicySnapshot {
    pub token: Option<String>,
    pub disabled_tools: DisabledTools,
    pub livecam_available: bool,
}

pub type PolicyProvider = Arc<dyn Fn() -> McpPolicySnapshot + Send + Sync>;
pub type ToolHandler = Arc<
    dyn Fn(String, Value) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send>>
        + Send
        + Sync,
>;

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn rpc_error(id: Option<Value>, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id.unwrap_or(Value::Null),
        "error": { "code": code, "message": message.into() }
    })
}

fn is_tool_available(name: &str, snap: &McpPolicySnapshot) -> bool {
    if name.starts_with("livecam_") {
        snap.livecam_available
    } else {
        true
    }
}

fn is_tool_listed(name: &str, snap: &McpPolicySnapshot) -> bool {
    if !is_tool_available(name, snap) {
        return false;
    }
    match &snap.disabled_tools {
        DisabledTools::None => true,
        DisabledTools::Invalid => false,
        DisabledTools::List(list) => !list.iter().any(|item| item == name),
    }
}

struct RunningServer {
    port: u16,
    shutdown_tx: watch::Sender<bool>,
}

struct McpInner {
    status: McpStatus,
    running: Option<RunningServer>,
    pending: HashMap<u64, oneshot::Sender<Result<Value, String>>>,
    call_emitter: Option<Arc<dyn Fn(McpCallEvent) + Send + Sync>>,
    status_emitter: Option<Arc<dyn Fn(McpStatus) + Send + Sync>>,
    custom_handler: Option<ToolHandler>,
    livecam_handler: Option<ToolHandler>,
}

/// Rust Streamable HTTP MCP server (`127.0.0.1:<port>/mcp`) matching `electron/mcp.cjs`.
#[derive(Clone)]
pub struct McpService {
    policy: PolicyProvider,
    inner: Arc<Mutex<McpInner>>,
    lifecycle: Arc<AsyncMutex<()>>,
    next_id: Arc<AtomicU64>,
}

impl McpService {
    pub fn new(policy: PolicyProvider) -> Self {
        Self {
            policy,
            inner: Arc::new(Mutex::new(McpInner {
                status: McpStatus::default(),
                running: None,
                pending: HashMap::new(),
                call_emitter: None,
                status_emitter: None,
                custom_handler: None,
                livecam_handler: None,
            })),
            lifecycle: Arc::new(AsyncMutex::new(())),
            next_id: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn set_emitters<FC, FS>(&self, on_call: FC, on_status: FS)
    where
        FC: Fn(McpCallEvent) + Send + Sync + 'static,
        FS: Fn(McpStatus) + Send + Sync + 'static,
    {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.call_emitter = Some(Arc::new(on_call));
        inner.status_emitter = Some(Arc::new(on_status));
    }

    /// Optional tool handler override (used by unit tests to intercept all tools).
    pub fn set_custom_handler(&self, handler: Option<ToolHandler>) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.custom_handler = handler;
    }

    /// Dedicated handler for `livecam_*` tools (routed to the standalone Windows LiveCam Helper).
    /// Non-`livecam_*` tools continue routing to the main Tauri renderer window.
    pub fn set_livecam_handler(&self, handler: Option<ToolHandler>) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.livecam_handler = handler;
    }

    pub fn status(&self) -> McpStatus {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .status
            .clone()
    }

    pub fn reply(&self, id: u64, result: Option<Value>, error: Option<String>) {
        let tx = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.pending.remove(&id)
        };
        if let Some(sender) = tx {
            let outcome = match error {
                Some(err) => Err(err),
                None => Ok(result.unwrap_or(Value::Null)),
            };
            let _ = sender.send(outcome);
        }
    }

    fn emit_status(&self) {
        let (st, cb) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            (inner.status.clone(), inner.status_emitter.clone())
        };
        if let Some(f) = cb {
            f(st);
        }
    }

    pub async fn start(&self, port: u16) -> McpStatus {
        let _guard = self.lifecycle.lock().await;
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.status.running && inner.status.port == port && port != 0 {
                return inner.status.clone();
            }
        }
        self.stop_locked();

        let bind_addr = format!("127.0.0.1:{port}");
        match TcpListener::bind(&bind_addr).await {
            Ok(listener) => {
                let bound_port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
                let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
                {
                    let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner.status = McpStatus {
                        running: true,
                        port: bound_port,
                        error: None,
                    };
                    inner.running = Some(RunningServer {
                        port: bound_port,
                        shutdown_tx,
                    });
                }
                let svc = self.clone();
                tokio::spawn(async move {
                    loop {
                        tokio::select! {
                            changed = shutdown_rx.changed() => {
                                if changed.is_err() || *shutdown_rx.borrow() {
                                    break;
                                }
                            }
                            accepted = listener.accept() => {
                                match accepted {
                                    Ok((stream, _)) => {
                                        let conn_svc = svc.clone();
                                        tokio::spawn(async move {
                                            handle_connection(conn_svc, stream).await;
                                        });
                                    }
                                    Err(_) => {
                                        tokio::time::sleep(Duration::from_millis(25)).await;
                                    }
                                }
                            }
                        }
                    }
                });
            }
            Err(err) => {
                let msg = if err.kind() == std::io::ErrorKind::AddrInUse {
                    "port_in_use".to_string()
                } else {
                    err.to_string()
                };
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.status = McpStatus {
                    running: false,
                    port,
                    error: Some(msg),
                };
                inner.running = None;
            }
        }
        self.emit_status();
        self.status()
    }

    pub async fn stop(&self) {
        let _guard = self.lifecycle.lock().await;
        self.stop_locked();
        self.emit_status();
    }

    pub fn stop_now(&self) {
        self.stop_locked();
    }

    fn stop_locked(&self) {
        let (old_srv, pending) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.status.running = false;
            inner.status.error = None;
            let srv = inner.running.take();
            let p: Vec<_> = inner.pending.drain().collect();
            (srv, p)
        };
        if let Some(srv) = old_srv {
            let _ = srv.shutdown_tx.send(true);
            let _ = srv.port;
        }
        for (_, tx) in pending {
            let _ = tx.send(Err("MCP server stopped".into()));
        }
    }

    async fn call_renderer_tool(&self, name: String, args: Value) -> Result<Value, String> {
        let (custom, livecam) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            (inner.custom_handler.clone(), inner.livecam_handler.clone())
        };
        if let Some(handler) = custom {
            return handler(name, args).await;
        }

        let snap = (self.policy)();
        if snap.token.is_none() {
            return Err(format!("AI Access is turned off in {}.", brand().name));
        }

        if name.starts_with("livecam_") {
            if let Some(handler) = livecam {
                return handler(name, args).await;
            }
        }

        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        let emitter = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(em) = inner.call_emitter.clone() else {
                return Err(format!("The {} window is not open.", brand().name));
            };
            inner.pending.insert(id, tx);
            em
        };

        emitter(McpCallEvent {
            id,
            name: name.clone(),
            args,
        });

        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err(format!("The {} window closed before replying.", brand().name)),
            Err(_) => {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.pending.remove(&id);
                Err(format!("Timed out waiting for the app ({name})."))
            }
        }
    }

    async fn handle_jsonrpc_message(&self, msg: Value) -> Option<Value> {
        let Some(obj) = msg.as_object() else {
            return Some(rpc_error(None, -32600, "Invalid request"));
        };
        let id = obj.get("id").cloned().filter(|v| !v.is_null());
        let jsonrpc = obj.get("jsonrpc").and_then(Value::as_str);
        let method = obj.get("method").and_then(Value::as_str);
        if jsonrpc != Some("2.0") || method.is_none() {
            return Some(rpc_error(id, -32600, "Invalid request"));
        }
        // Notifications have no id (or null id)
        let id_val = id?;
        let method = method.unwrap();
        let params = obj.get("params");

        match method {
            "initialize" => {
                let asked = params
                    .and_then(|p| p.get("protocolVersion"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let protocol_version = if SUPPORTED_VERSIONS.contains(&asked) {
                    asked
                } else {
                    SUPPORTED_VERSIONS[0]
                };
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "protocolVersion": protocol_version,
                        "capabilities": { "tools": { "listChanged": false } },
                        "serverInfo": {
                            "name": brand().mcp_server_id,
                            "title": brand().name,
                            "version": app_version()
                        },
                        "instructions": compiled_tools().instructions
                    }
                }))
            }
            "ping" => Some(json!({
                "jsonrpc": "2.0",
                "id": id_val,
                "result": {}
            })),
            "tools/list" => {
                let snap = (self.policy)();
                let tools: Vec<&Value> = compiled_tools()
                    .tools
                    .iter()
                    .filter(|t| {
                        t.get("name")
                            .and_then(Value::as_str)
                            .is_some_and(|n| is_tool_listed(n, &snap))
                    })
                    .collect();
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": { "tools": tools }
                }))
            }
            "tools/call" => {
                let name = params
                    .and_then(|p| p.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if !compiled_tools().names.contains(name) {
                    return Some(rpc_error(Some(id_val), -32602, format!("Unknown tool: {name}")));
                }
                let args = params
                    .and_then(|p| p.get("arguments"))
                    .filter(|v| v.is_object())
                    .cloned()
                    .unwrap_or_else(|| json!({}));

                let snap = (self.policy)();
                if !is_tool_available(name, &snap) {
                    return Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": format!("Tool \"{name}\" is not available: the user has not allowed AI to control Live Cam (Settings > AI Access > Tools > Live Cam), or VirtualLens2 mode is off.")
                            }],
                            "isError": true
                        }
                    }));
                }
                if !is_tool_listed(name, &snap) {
                    return Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": format!("Tool \"{name}\" is disabled in Settings > AI Access.")
                            }],
                            "isError": true
                        }
                    }));
                }

                match self.call_renderer_tool(name.to_string(), args).await {
                    Ok(result) => Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": result
                    })),
                    Err(err_msg) => Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": {
                            "content": [{ "type": "text", "text": err_msg }],
                            "isError": true
                        }
                    })),
                }
            }
            other => Some(rpc_error(
                Some(id_val),
                -32601,
                format!("Method not found: {other}"),
            )),
        }
    }
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    extra_headers: &[(&str, &str)],
    body: Option<&str>,
) {
    let payload = body.unwrap_or("");
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n",
        payload.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes()).await;
    if !payload.is_empty() {
        let _ = stream.write_all(payload.as_bytes()).await;
    }
    let _ = stream.flush().await;
}

async fn read_chunked_body<R: AsyncBufReadExt + AsyncReadExt + Unpin>(
    reader: &mut R,
    max_body: usize,
) -> Result<Vec<u8>, u16> {
    let mut out = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line).await.map_err(|_| 400u16)?;
        if n == 0 {
            return Err(400);
        }
        let size_hex = line.trim().split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(size_hex, 16).map_err(|_| 400u16)?;
        if chunk_len == 0 {
            // Drain trailing CRLF / trailer headers
            loop {
                line.clear();
                let m = reader.read_line(&mut line).await.map_err(|_| 400u16)?;
                if m == 0 || line == "\r\n" || line == "\n" {
                    break;
                }
            }
            return Ok(out);
        }
        if out.len().saturating_add(chunk_len) > max_body {
            return Err(413);
        }
        let old = out.len();
        out.resize(old + chunk_len, 0);
        reader
            .read_exact(&mut out[old..old + chunk_len])
            .await
            .map_err(|_| 400u16)?;
        let mut crlf = [0u8; 2];
        reader.read_exact(&mut crlf).await.map_err(|_| 400u16)?;
        if &crlf != b"\r\n" {
            return Err(400);
        }
    }
}

async fn handle_connection(svc: McpService, stream: TcpStream) {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let read_head = tokio::time::timeout(Duration::from_secs(15), async {
        let n = reader.read_line(&mut request_line).await.ok()?;
        if n == 0 || request_line.len() > 8192 {
            return None;
        }
        let mut headers = HashMap::<String, String>::new();
        let mut total_hdr_bytes = n;
        loop {
            let mut line = String::new();
            let m = reader.read_line(&mut line).await.ok()?;
            if m == 0 {
                return None;
            }
            total_hdr_bytes += m;
            if total_hdr_bytes > MAX_HEADER_BYTES {
                return None;
            }
            if line == "\r\n" || line == "\n" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        Some(headers)
    })
    .await;

    let Ok(Some(headers)) = read_head else {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            400,
            "Bad Request",
            &[],
            Some(r#"{"error":"Bad request"}"#),
        )
        .await;
        return;
    };

    let mut parts = request_line.trim().split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let path = target.split('?').next().unwrap_or("");

    if path != "/mcp" {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            404,
            "Not Found",
            &[],
            Some(r#"{"error":"Not found"}"#),
        )
        .await;
        return;
    }

    // DNS rebinding & cross-origin browser protection
    let raw_host = headers.get("host").map(String::as_str).unwrap_or("");
    let host_no_port = raw_host
        .rsplit_once(':')
        .filter(|(_, port)| port.bytes().all(|b| b.is_ascii_digit()))
        .map(|(h, _)| h)
        .unwrap_or(raw_host);
    if host_no_port != "127.0.0.1" && host_no_port != "localhost" {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            403,
            "Forbidden",
            &[],
            Some(r#"{"error":"Forbidden host"}"#),
        )
        .await;
        return;
    }
    if headers.contains_key("origin") {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            403,
            "Forbidden",
            &[],
            Some(r#"{"error":"Browser origins are not allowed"}"#),
        )
        .await;
        return;
    }

    let snap = (svc.policy)();
    let auth_ok = snap.token.as_deref().is_some_and(|expected| {
        headers.get("authorization").is_some_and(|hdr| {
            let trimmed = hdr.trim();
            let Some(rest) = trimmed.get(..7).and_then(|p| {
                if p.eq_ignore_ascii_case("bearer ") {
                    Some(trimmed[7..].trim())
                } else {
                    None
                }
            }) else {
                return false;
            };
            constant_time_eq(rest.as_bytes(), expected.as_bytes())
        })
    });
    if !auth_ok {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            401,
            "Unauthorized",
            &[("WWW-Authenticate", "Bearer")],
            Some(r#"{"error":"Missing or invalid token"}"#),
        )
        .await;
        return;
    }

    if method != "POST" {
        let mut stream = reader.into_inner();
        write_http_response(
            &mut stream,
            405,
            "Method Not Allowed",
            &[("Allow", "POST")],
            Some(r#"{"error":"Method not allowed"}"#),
        )
        .await;
        return;
    }

    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let body_res: Result<Vec<u8>, u16> = if is_chunked {
        read_chunked_body(&mut reader, MAX_BODY).await
    } else if let Some(cl_str) = headers.get("content-length") {
        match cl_str.parse::<usize>() {
            Ok(len) if len > MAX_BODY => Err(413),
            Ok(len) => {
                let mut buf = vec![0u8; len];
                if len > 0 && reader.read_exact(&mut buf).await.is_err() {
                    Err(400)
                } else {
                    Ok(buf)
                }
            }
            Err(_) => Err(400),
        }
    } else {
        Ok(Vec::new())
    };

    let mut stream = reader.into_inner();
    let body_bytes = match body_res {
        Ok(b) => b,
        Err(413) => {
            let txt = rpc_error(None, -32600, "Request too large").to_string();
            write_http_response(&mut stream, 413, "Payload Too Large", &[], Some(&txt)).await;
            return;
        }
        Err(_) => {
            let txt = rpc_error(None, -32700, "Parse error").to_string();
            write_http_response(&mut stream, 400, "Bad Request", &[], Some(&txt)).await;
            return;
        }
    };

    let parsed: Value = match serde_json::from_slice(&body_bytes) {
        Ok(v) => v,
        Err(_) => {
            let txt = rpc_error(None, -32700, "Parse error").to_string();
            write_http_response(&mut stream, 400, "Bad Request", &[], Some(&txt)).await;
            return;
        }
    };

    let is_batch = parsed.is_array();
    let list = match parsed {
        Value::Array(arr) => arr,
        single => vec![single],
    };

    let mut responses = Vec::new();
    for item in list {
        if let Some(reply) = svc.handle_jsonrpc_message(item).await {
            responses.push(reply);
        }
    }

    if responses.is_empty() {
        write_http_response(&mut stream, 202, "Accepted", &[], None).await;
    } else {
        let out_json = if is_batch {
            Value::Array(responses).to_string()
        } else {
            responses.into_iter().next().unwrap().to_string()
        };
        write_http_response(&mut stream, 200, "OK", &[], Some(&out_json)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn enforces_http_security_permissions_and_jsonrpc_contracts() {
        let disabled_state = Arc::new(Mutex::new(DisabledTools::None));
        let livecam_state = Arc::new(Mutex::new(false));
        let disabled_c = Arc::clone(&disabled_state);
        let livecam_c = Arc::clone(&livecam_state);

        let svc = McpService::new(Arc::new(move || McpPolicySnapshot {
            token: Some("secret-token-123".into()),
            disabled_tools: disabled_c.lock().unwrap().clone(),
            livecam_available: *livecam_c.lock().unwrap(),
        }));
        svc.set_custom_handler(Some(Arc::new(|name, _args| {
            Box::pin(async move {
                Ok(json!({ "content": [{ "type": "text", "text": format!("ran:{name}") }] }))
            })
        })));

        let st = svc.start(0).await;
        assert!(st.running);
        assert!(st.port > 0);
        let endpoint = format!("http://127.0.0.1:{}/mcp", st.port);
        let client = reqwest::Client::new();

        // 404 wrong path
        let r404 = client
            .post(format!("http://127.0.0.1:{}/other", st.port))
            .header("Authorization", "Bearer secret-token-123")
            .send()
            .await
            .unwrap();
        assert_eq!(r404.status(), 404);

        // 403 browser Origin header
        let r_origin = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .header("Origin", "https://evil.example")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(r_origin.status(), 403);

        // 401 bad token
        let r401 = client
            .post(&endpoint)
            .header("Authorization", "Bearer wrong-token")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(r401.status(), 401);

        // 405 GET
        let r405 = client
            .get(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .send()
            .await
            .unwrap();
        assert_eq!(r405.status(), 405);

        // Notification -> 202
        let r202 = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r202.status(), 202);

        // initialize & tools/list (36 non-livecam tools when livecam=false)
        let init: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-11-25" } }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-11-25");
        assert_eq!(init["result"]["serverInfo"]["name"], "vrc-photo-atelier");

        let list1: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list1["result"]["tools"].as_array().unwrap().len(), 36);

        // Enable livecam -> all 50 tools
        *livecam_state.lock().unwrap() = true;
        let list2: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list2["result"]["tools"].as_array().unwrap().len(), 50);

        // Invalid disabledTools hides all tools and blocks calls
        *disabled_state.lock().unwrap() = DisabledTools::Invalid;
        let blocked: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "list_photos" } }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(blocked["result"]["isError"], true);

        // Specific disabled list + batch call
        *disabled_state.lock().unwrap() = DisabledTools::List(vec!["undo".into()]);
        let batch: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer secret-token-123")
            .json(&json!([
                { "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "undo" } },
                { "jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": { "name": "list_photos" } }
            ]))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(batch[0]["result"]["isError"], true);
        assert_eq!(batch[1]["result"]["content"][0]["text"], "ran:list_photos");

        svc.stop().await;
        assert!(!svc.status().running);
    }

    #[tokio::test]
    async fn routes_only_livecam_tools_to_livecam_handler() {
        let svc = McpService::new(Arc::new(|| McpPolicySnapshot {
            token: Some("tok-live".into()),
            disabled_tools: DisabledTools::None,
            livecam_available: true,
        }));
        let svc_reply = svc.clone();
        svc.set_emitters(
            move |ev| {
                svc_reply.reply(
                    ev.id,
                    Some(json!({ "content": [{ "type": "text", "text": format!("main:{}", ev.name) }] })),
                    None,
                );
            },
            |_| {},
        );
        svc.set_livecam_handler(Some(Arc::new(|name, _args| {
            Box::pin(async move {
                Ok(json!({ "content": [{ "type": "text", "text": format!("helper:{name}") }] }))
            })
        })));

        let st = svc.start(0).await;
        let endpoint = format!("http://127.0.0.1:{}/mcp", st.port);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();

        let main_res: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer tok-live")
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "list_photos" } }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(main_res["result"]["content"][0]["text"], "main:list_photos");

        let helper_res: Value = client
            .post(&endpoint)
            .header("Authorization", "Bearer tok-live")
            .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "livecam_get_state" } }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            helper_res["result"]["content"][0]["text"],
            "helper:livecam_get_state"
        );

        svc.stop().await;
    }
}
