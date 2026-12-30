use anyhow::{ensure, Context};
use autoforge_service::{token_path, Service};
use std::path::PathBuf;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    autoforge_core::init_logging();
    let dir = PathBuf::from(
        std::env::var_os("AUTOFORGE_DATA_DIR")
            .context("set AUTOFORGE_DATA_DIR to the service's private data directory")?,
    );
    ensure!(dir.is_absolute(), "AUTOFORGE_DATA_DIR must be absolute");
    let addr = std::env::var("AUTOFORGE_LISTEN").unwrap_or_else(|_| "127.0.0.1:8787".into());
    let (_ctx, service) = Service::start(&dir, addr.parse()?, &token_path()?, None).await?;
    let result = tokio::select! {
        result = service.serve() => result,
        result = shutdown_signal() => result,
    };
    autoforge_core::shutdown();
    Ok(result?)
}

#[cfg(unix)]
async fn shutdown_signal() -> std::io::Result<()> {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate())?;
    tokio::select! {
        result = tokio::signal::ctrl_c() => result,
        _ = term.recv() => Ok(()),
    }
}

#[cfg(not(unix))]
async fn shutdown_signal() -> std::io::Result<()> {
    tokio::signal::ctrl_c().await
}
