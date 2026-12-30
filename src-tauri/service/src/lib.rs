//! Local owner API. Bind and validate configuration before starting any workers.
use anyhow::{ensure, Context};
use autoforge_core::{AppEvent, Ctx, EventSink, RpcError, SharedSink};
use axum::{
    extract::{DefaultBodyLimit, Path as Command, Request, State},
    http::{header::AUTHORIZATION, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive},
        Response, Sse,
    },
    routing::{get, post},
    Json, Router,
};
use futures::{stream, Stream};
use serde_json::Value;
use std::{convert::Infallible, net::SocketAddr, path::Path, sync::Arc};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, sync::broadcast};

struct Output {
    desktop: Option<SharedSink>,
    events: broadcast::Sender<AppEvent>,
}

impl EventSink for Output {
    fn emit(&self, event: AppEvent) {
        if let Some(desktop) = &self.desktop {
            desktop.emit(event.clone());
        }
        let _ = self.events.send(event);
    }
}

#[derive(Clone)]
struct Api {
    ctx: Ctx,
    events: broadcast::Sender<AppEvent>,
}

pub struct Service {
    listener: TcpListener,
    router: Router,
}

impl Service {
    pub async fn start(
        data_dir: &Path,
        address: SocketAddr,
        token_path: &Path,
        desktop: Option<SharedSink>,
    ) -> anyhow::Result<(Ctx, Self)> {
        ensure!(
            address.ip().is_loopback(),
            "AUTOFORGE_LISTEN must be a loopback address"
        );
        let secret =
            std::fs::read_to_string(token_path).context("cannot read AUTOFORGE_TOKEN_FILE")?;
        let token = secret.trim();
        ensure!(
            token.len() >= 32 && token.bytes().all(|c| c.is_ascii_graphic()),
            "use at least 32 printable non-space ASCII characters for the owner token"
        );
        let auth = format!("Bearer {token}");
        let listener = TcpListener::bind(address).await?;
        let (events, _) = broadcast::channel(256);
        let output = Output {
            desktop,
            events: events.clone(),
        };
        let ctx = autoforge_core::start(data_dir, Arc::new(output)).await?;
        let api = Api {
            ctx: ctx.clone(),
            events,
        };
        let router = Router::new()
            .route("/rpc/{cmd}", post(dispatch))
            .route("/events", get(events_stream))
            // Existing 10 MiB attachments arrive base64 encoded.
            .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
            .layer(middleware::from_fn(move |request: Request, next: Next| {
                let authorized = request
                    .headers()
                    .get(AUTHORIZATION)
                    .is_some_and(|v| bool::from(v.as_bytes().ct_eq(auth.as_bytes())));
                async move {
                    if !authorized {
                        return Err(StatusCode::UNAUTHORIZED);
                    }
                    Ok::<Response, StatusCode>(next.run(request).await)
                }
            }))
            .with_state(api);
        Ok((ctx, Self { listener, router }))
    }

    pub async fn serve(self) -> std::io::Result<()> {
        eprintln!(
            "AutoForge listening on http://{}",
            self.listener.local_addr()?
        );
        axum::serve(self.listener, self.router).await
    }
}

pub fn token_path() -> anyhow::Result<std::path::PathBuf> {
    std::env::var_os("AUTOFORGE_TOKEN_FILE")
        .map(Into::into)
        .context("set AUTOFORGE_TOKEN_FILE to a private owner token file")
}

async fn dispatch(
    State(api): State<Api>,
    Command(cmd): Command<String>,
    Json(args): Json<Value>,
) -> Result<Json<Value>, (StatusCode, String)> {
    autoforge_core::global_registry()
        .dispatch(&cmd, api.ctx, args)
        .await
        .map(Json)
        .map_err(|err| {
            let status = match err {
                RpcError::NotFound(_) => StatusCode::NOT_FOUND,
                RpcError::BadArgs(_) => StatusCode::BAD_REQUEST,
                RpcError::Forbidden => StatusCode::FORBIDDEN,
                RpcError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (status, err.to_string())
        })
}

async fn events_stream(
    State(api): State<Api>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let stream = stream::unfold(api.events.subscribe(), |mut rx| async move {
        let frame = match rx.recv().await {
            Ok(ev) => Event::default().json_data(ev).ok()?,
            Err(broadcast::error::RecvError::Lagged(n)) => {
                Event::default().event("lagged").data(n.to_string())
            }
            Err(broadcast::error::RecvError::Closed) => return None,
        };
        Some((Ok(frame), rx))
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}
