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

    // Exercise the very same project draft as the desktop through authenticated RPC.
    let repo = temp.path().join("fixture");
    std::fs::create_dir(&repo)?;
    std::fs::write(
        repo.join("input.csv"),
        "id,requirement,acceptance\nR1,预约,只生成一条记录",
    )?;
    let project: Value = rpc("create_project")
        .json(&json!({"payload":{"name":"fixture","slug":"fixture","repo_path":repo}}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let pid = &project["id"];
    // Both kinds of worktree are discoverable through the same authenticated API.
    let git = |args: &[&str]| -> anyhow::Result<()> {
        let output = std::process::Command::new("git").current_dir(&repo).args(args).output()?;
        anyhow::ensure!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        Ok(())
    };
    git(&["init", "-b", "dev"])?;
    git(&["-c", "user.name=test", "-c", "user.email=test@local", "commit", "--allow-empty", "-m", "base"])?;
    let external = temp.path().join("task one");
    let internal = temp.path().join("worktrees/cr1-i1");
    git(&["worktree", "add", "-b", "feat/example", external.to_str().unwrap()])?;
    git(&["worktree", "add", "-b", "autoforge/cr1-i1", internal.to_str().unwrap()])?;
    std::fs::write(external.join("draft.txt"), "draft")?;
    let trees: Vec<Value> = rpc("list_project_worktrees")
        .json(&json!({"projectId":pid})).send().await?.error_for_status()?.json().await?;
    assert_eq!(trees.len(), 2);
    assert!(trees.iter().any(|t| t["internal"] == true && t["state"] == "干净"));
    assert!(trees.iter().any(|t| t["internal"] == false && t["branch"] == "feat/example"
        && t["state"] == "有未提交改动" && t["bytes"].as_u64().unwrap() >= 5));

    let preview: Value = rpc("preview_incubation_import")
        .json(&json!({"projectId":pid,"files":[{"name":"input.csv"}]}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert_eq!(preview["board"]["items"][0]["id"], "R1");
    let args = json!({"projectId":pid,"revision":0,"board":preview["board"]});
    let (a, b) = tokio::join!(
        rpc("save_incubation").json(&args).send(),
        rpc("save_incubation").json(&args).send()
    );
    assert_ne!(a?.status().is_success(), b?.status().is_success());
    let draft: Value = rpc("get_incubation")
        .json(&json!({"projectId":pid}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert_eq!(draft["revision"], 1);
    assert_eq!(draft["board"], preview["board"]);
    assert!(draft["rows"].as_array().unwrap().is_empty());
    assert!(!rpc("preview_incubation_import")
        .json(&json!({"projectId":pid,"files":[{"name":"../token"}]}))
        .send()
        .await?
        .status()
        .is_success());
    let basis: Value = rpc("incubation_review_basis")
        .json(&json!({"ids":[]}))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert_eq!(basis, json!([]));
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
