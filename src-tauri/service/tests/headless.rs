//! Exercise the actual binary with a private database and no desktop session.
#![cfg(target_os = "linux")]

use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    time::timeout,
};

#[tokio::test]
async fn headless_rpc_and_events_share_one_owner_runtime() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let file = temp.path().join("token");
    let token = "test-only-owner-token-for-local-runtime";
    std::fs::write(&file, token)?;
    let mut command = Command::new(env!("CARGO_BIN_EXE_autoforge-service"));
    command
        .kill_on_drop(true)
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .env("DBUS_SESSION_BUS_ADDRESS", "unix:path=/dev/null")
        .env("AUTOFORGE_DATA_DIR", temp.path())
        .env("AUTOFORGE_TOKEN_FILE", file)
        .env("AUTOFORGE_LISTEN", "127.0.0.1:0")
        .stderr(Stdio::piped());
    let mut child = command.spawn()?;
    let mut lines = BufReader::new(child.stderr.take().unwrap()).lines();
    let url = timeout(Duration::from_secs(30), async {
        while let Some(line) = lines.next_line().await? {
            if let Some(url) = line.strip_prefix("AutoForge listening on ") {
                return Ok::<_, anyhow::Error>(url.to_owned());
            }
        }
        anyhow::bail!("service exited before binding")
    })
    .await??;

    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .build()?;
    let rpc = |name: &str| client.post(format!("{url}/rpc/{name}")).bearer_auth(token);
    let events = || client.get(format!("{url}/events"));
    assert_eq!(events().send().await?.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        client
            .post(format!("{url}/rpc/list_projects"))
            .bearer_auth("wrong")
            .json(&json!({}))
            .send()
            .await?
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        rpc("open_url").json(&json!({})).send().await?.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        rpc("list_messages").json(&json!({})).send().await?.status(),
        StatusCode::BAD_REQUEST
    );
    let health: Value = rpc("system_health")
        .json(&json!({}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert_eq!(health["db_ok"], true);
    let group: Value = rpc("create_group_conversation")
        .json(&json!({"name":"test", "memberIds":[]}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let mut stream = events()
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?;
    let msg: Value = rpc("run_conversation_command")
        .json(&json!({"payload":{"conversation_id":group["id"],"command":"test"}}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let mut bytes = Vec::new();
    while !bytes.ends_with(b"\n\n") {
        bytes.extend(stream.chunk().await?.expect("event stream closed"));
    }
    let event: Value =
        serde_json::from_str(std::str::from_utf8(&bytes)?.trim_start_matches("data:"))?;
    assert_eq!(event["type"], "message_received");
    assert_eq!(event["message_id"], msg["id"]);
    assert_eq!(event["conversation_id"], group["id"]);

    let duplicate = timeout(Duration::from_secs(10), command.output()).await??;
    assert!(!duplicate.status.success());
    assert!(String::from_utf8_lossy(&duplicate.stderr).contains("already in use"));
    child.kill().await?;
    Ok(())
}
