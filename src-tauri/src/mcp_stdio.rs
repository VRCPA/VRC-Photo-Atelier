use crate::brand::{brand, mcp_protocol};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

fn rpc_fail(id: Value, message: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": -32000, "message": message }
    })
}

fn extract_ids(parsed: &Value) -> Vec<Value> {
    let items: &[Value] = match parsed {
        Value::Array(arr) => arr.as_slice(),
        single => std::slice::from_ref(single),
    };
    items
        .iter()
        .filter_map(|m| m.get("id").filter(|id| !id.is_null()).cloned())
        .collect()
}

/// Forward one newline-delimited JSON-RPC frame to the local HTTP MCP server,
/// returning all response JSON objects to write to stdout (mirrors `electron/mcp-stdio.cjs`).
pub async fn forward_line(
    client: &reqwest::Client,
    endpoint: &str,
    token: &str,
    line: &str,
) -> Vec<Value> {
    let parsed: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => {
            return vec![json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": "Parse error" }
            })];
        }
    };
    let ids = extract_ids(&parsed);
    let app_name = &brand().name;

    let res = match client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream")
        .header("Authorization", format!("Bearer {token}"))
        .body(line.to_string())
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => {
            return ids
                .into_iter()
                .map(|id| {
                    rpc_fail(
                        id,
                        format!("{app_name} is not running, or AI Access (MCP) is turned off. Open the app and enable it in Settings → AI Access."),
                    )
                })
                .collect();
        }
    };

    let status = res.status().as_u16();
    if status == 202 {
        return Vec::new();
    }
    if status == 401 {
        return ids
            .into_iter()
            .map(|id| {
                rpc_fail(
                    id,
                    format!("{app_name} rejected the request (HTTP 401). Make sure AI Access is enabled and copy the latest token from Settings → AI Access."),
                )
            })
            .collect();
    }

    let text = match res.text().await {
        Ok(t) => t,
        Err(_) => {
            return ids
                .into_iter()
                .map(|id| {
                    rpc_fail(
                        id,
                        format!("{app_name} closed the connection while reading the response."),
                    )
                })
                .collect();
        }
    };

    if !(200..300).contains(&status) {
        return ids
            .into_iter()
            .map(|id| rpc_fail(id, format!("{app_name} returned HTTP {status}")))
            .collect();
    }

    let body: Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => {
            return ids
                .into_iter()
                .map(|id| {
                    rpc_fail(
                        id,
                        format!("{app_name} returned an invalid JSON response."),
                    )
                })
                .collect();
        }
    };

    match body {
        Value::Array(arr) => arr,
        single => vec![single],
    }
}

/// Entrypoint for native headless `VRCPA --mcp-stdio` CLI bridge.
/// Never initializes Tauri/WebView and requires no Node.js runtime.
pub fn run_stdio_bridge() -> Result<(), String> {
    let port: u16 = std::env::var("VRCPA_MCP_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|&p| p > 0)
        .unwrap_or_else(|| mcp_protocol().default_port);
    let token = std::env::var("VRCPA_MCP_TOKEN").unwrap_or_default();
    let endpoint = format!("http://127.0.0.1:{port}/mcp");

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("tokio runtime init failed: {e}"))?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let replies = rt.block_on(forward_line(&client, &endpoint, &token, &line));
        for reply in replies {
            let encoded = serde_json::to_string(&reply).map_err(|e| e.to_string())?;
            writeln!(stdout, "{encoded}").map_err(|e| e.to_string())?;
        }
        let _ = stdout.flush();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::{DisabledTools, McpPolicySnapshot, McpService};
    use std::sync::Arc;

    #[tokio::test]
    async fn forwards_stdio_lines_against_live_mcp_server_and_maps_errors() {
        let svc = McpService::new(Arc::new(|| McpPolicySnapshot {
            token: Some("stdio-tok".into()),
            disabled_tools: DisabledTools::None,
            livecam_available: false,
        }));
        let st = svc.start(0).await;
        let ep = format!("http://127.0.0.1:{}/mcp", st.port);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();

        // Parse error
        let bad = forward_line(&client, &ep, "stdio-tok", "{not-json").await;
        assert_eq!(bad[0]["error"]["code"], -32700);

        // Ping OK
        let pong = forward_line(
            &client,
            &ep,
            "stdio-tok",
            r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#,
        )
        .await;
        assert_eq!(pong[0]["id"], 7);
        assert_eq!(pong[0]["result"], json!({}));

        // Notification -> empty replies
        let notif = forward_line(
            &client,
            &ep,
            "stdio-tok",
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        )
        .await;
        assert!(notif.is_empty());

        // 401 wrong token -> -32000 with HTTP 401 hint
        let unauth = forward_line(
            &client,
            &ep,
            "wrong",
            r#"{"jsonrpc":"2.0","id":8,"method":"ping"}"#,
        )
        .await;
        assert_eq!(unauth[0]["error"]["code"], -32000);
        assert!(unauth[0]["error"]["message"].as_str().unwrap().contains("HTTP 401"));

        svc.stop().await;
    }
}
