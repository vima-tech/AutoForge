//! 前台显示当前用户的微信桌面通知。只读通知摘要和预览，Ctrl+C 退出。
use std::{
    collections::HashMap,
    error::Error,
    io::{self, Write},
};
use zbus::{
    blocking::{fdo::MonitoringProxy, Connection, MessageIterator},
    message::Type,
    zvariant::Value,
    MatchRule,
};

const APPS: &[&str] = &["微信", "WeChat", "wechat", "Weixin", "weixin"];
const NOTIFY: &str = "org.freedesktop.Notifications";
type Notification<'a> = (
    &'a str,
    u32,
    &'a str,
    &'a str,
    &'a str,
    Vec<&'a str>,
    HashMap<&'a str, Value<'a>>,
    i32,
);

// 一条通知占一行，防止正文中的终端控制字符生效。
fn single_line(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(char::is_control, "")
}

fn main() -> Result<(), Box<dyn Error>> {
    let conn = Connection::session()?;
    // 让消息总线先按应用名筛选。空规则会接收所有流量，不能作为回退。
    let mut rules = Vec::new();
    for &app in APPS {
        rules.push(
            MatchRule::builder()
                .msg_type(Type::MethodCall)
                .interface(NOTIFY)?
                .path("/org/freedesktop/Notifications")?
                .member("Notify")?
                .add_arg(app)?
                .build(),
        );
    }
    assert!(!rules.is_empty());
    let messages = MessageIterator::from(&conn);
    MonitoringProxy::new(&conn)?.become_monitor(&rules, 0)?;
    eprintln!("正在等待微信桌面通知，按 Ctrl+C 停止。");
    let mut out = io::stdout().lock();
    for msg in messages {
        let msg = msg?;
        if msg.message_type() != Type::MethodCall {
            continue;
        }
        let body = msg.body();
        let Ok((app, _, _, title, preview, _, _, _)) = body.deserialize::<Notification>() else {
            continue;
        };
        if !APPS.contains(&app) {
            continue;
        }
        let title = single_line(title);
        let preview = single_line(preview);
        write!(out, "[{}]", if title.is_empty() { "微信" } else { &title })?;
        if !preview.is_empty() {
            write!(out, " {preview}")?;
        }
        writeln!(out)?;
        out.flush()?;
    }
    Err("桌面通知连接已断开".into())
}
