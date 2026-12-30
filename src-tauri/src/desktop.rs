//! Tauri-specific commands. All business RPCs are dispatched by the Core registry.
use autoforge_core::{Ctx, ExportIssuesQuery, IssueExportResult};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn rpc_dispatch(
    cmd: String,
    args: serde_json::Value,
    ctx: State<'_, Ctx>,
) -> Result<serde_json::Value, String> {
    autoforge_core::global_registry()
        .dispatch(&cmd, ctx.inner().clone(), args)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_url(url: String, app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string())
}

fn reveal(app: AppHandle, path: PathBuf) -> Result<(), String> {
    if app.opener().reveal_item_in_dir(&path).is_err() {
        let dir = path.parent().ok_or("无法定位所在文件夹")?;
        app.opener()
            .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn reveal_delivery_artifact(
    id: String,
    ctx: State<'_, Ctx>,
    app: AppHandle,
) -> Result<(), String> {
    reveal(
        app,
        autoforge_core::delivery_artifact_path(id, &ctx.state).await?,
    )
}

#[tauri::command]
pub async fn reveal_backup(path: String, app: AppHandle) -> Result<(), String> {
    reveal(app, autoforge_core::backup_path(path)?)
}

#[tauri::command]
pub async fn open_conflict_workspace(
    cr_id: String,
    ctx: State<'_, Ctx>,
    app: AppHandle,
) -> Result<String, String> {
    let path = autoforge_core::open_conflict_workspace(cr_id, &ctx.state).await?;
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| e.to_string())?;
    Ok(path)
}

async fn save_download(
    app: AppHandle,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().temp_dir())
        .unwrap_or_else(|_| std::env::temp_dir());
    let name = std::path::Path::new(&file_name)
        .file_name()
        .ok_or("无效文件名")?;
    let dest = dir.join(name);
    tokio::fs::write(&dest, bytes)
        .await
        .map_err(|e| format!("写入导出文件失败: {e}"))?;
    let _ = app.opener().reveal_item_in_dir(&dest);
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn export_issues(
    query: ExportIssuesQuery,
    ctx: State<'_, Ctx>,
    app: AppHandle,
) -> Result<IssueExportResult, String> {
    let (name, bytes, count) = autoforge_core::export_issues(query, &ctx.state).await?;
    let path = save_download(app, name, bytes).await?;
    Ok(IssueExportResult { path, count })
}

#[tauri::command]
pub async fn export_bulk_template(format: String, app: AppHandle) -> Result<String, String> {
    let (name, _, bytes) = autoforge_core::template_bytes(&format)?;
    save_download(app, name, bytes).await
}
