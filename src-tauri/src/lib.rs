mod desktop;

use autoforge_core::{AppEvent, Ctx, EventSink};
use std::sync::Arc;
use tauri::{Emitter, Manager};

struct Desktop(tauri::AppHandle);

impl EventSink for Desktop {
    fn emit(&self, event: AppEvent) {
        let _ = self.0.emit("autoforge://event", &event);
    }
}

// Preserve existing invoke(command, args) clients without duplicating the command list.
fn handle(invoke: tauri::ipc::Invoke<tauri::Wry>) -> bool {
    let cmd = invoke.message.command();
    let registry = autoforge_core::global_registry();
    if registry.get(cmd).is_none() {
        let desktop: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            desktop::rpc_dispatch,
            desktop::open_url,
            desktop::reveal_delivery_artifact,
            desktop::reveal_backup,
            desktop::open_conflict_workspace,
            desktop::export_issues,
            desktop::export_bulk_template,
        ];
        return desktop(invoke);
    }
    let tauri::ipc::InvokeBody::Json(args) = invoke.message.payload() else {
        invoke.resolver.reject("expected JSON arguments");
        return true;
    };
    let ctx = invoke.message.state_ref().get::<Ctx>().inner().clone();
    let cmd = cmd.to_owned();
    let args = args.clone();
    invoke.resolver.respond_async(async move {
        registry
            .dispatch(&cmd, ctx, args)
            .await
            .map_err(|e| e.to_string().into())
    });
    true
}

pub fn run() {
    autoforge_core::init_logging();
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let output = Arc::new(Desktop(app.handle().clone()));
            let data_dir = app.path().app_data_dir()?;
            let ctx = tauri::async_runtime::block_on(async {
                if let Some(addr) = std::env::var_os("AUTOFORGE_LISTEN") {
                    let (ctx, server) = autoforge_service::Service::start(
                        &data_dir,
                        addr.to_string_lossy().parse()?,
                        &autoforge_service::token_path()?,
                        Some(output),
                    )
                    .await?;
                    tokio::spawn(async move {
                        if let Err(error) = server.serve().await {
                            eprintln!("AutoForge service stopped: {error}");
                        }
                    });
                    Ok(ctx)
                } else {
                    autoforge_core::start(&data_dir, output).await
                }
            })?;
            app.manage(ctx);

            // 显式设置窗口图标，确保 Linux 任务栏在开发模式下也能显示正确图标
            if let Some(win) = app.get_webview_window("main") {
                let icon_bytes = include_bytes!("../icons/icon.png");
                if let Ok(icon) = tauri::image::Image::from_bytes(icon_bytes) {
                    let _ = win.set_icon(icon);
                }

                // Linux/WebKitGTK 默认拒绝 getUserMedia，导致语音录入报 NotAllowedError。
                // 开启 media-stream 并自动放行麦克风/摄像头权限请求（本地桌面应用，可信）。
                // macOS/Windows 的 webview 默认即放行，无需处理。
                #[cfg(target_os = "linux")]
                {
                    use webkit2gtk::glib::object::ObjectExt;
                    use webkit2gtk::{
                        PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt,
                    };
                    let _ = win.with_webview(|webview| {
                        let wv = webview.inner();
                        if let Some(settings) = WebViewExt::settings(&wv) {
                            settings.set_enable_media_stream(true);
                        }
                        // 仅放行麦克风/摄像头（UserMedia）请求，其余权限交回默认处理。
                        wv.connect_permission_request(|_, req| {
                            if req.is::<UserMediaPermissionRequest>() {
                                req.allow();
                                true
                            } else {
                                false
                            }
                        });
                    });
                }
            }

            Ok(())
        })
        .invoke_handler(handle)
        .build(tauri::generate_context!())
        .expect("error building AutoForge")
        .run(|_app, event| {
            // 退出时回收所有在途 code agent 进程组，杜绝退出/重启后 claude（及其
            // ripgrep/构建子进程）变成孤儿继续烧 CPU。
            if let tauri::RunEvent::Exit = event {
                autoforge_core::shutdown();
            }
        });
}
