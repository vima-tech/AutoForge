//! Fedora / Wayland 微信文本采集演示。仅在用户确认后读取一次剪贴板。
//! rustc --edition=2021 scripts/wechat_read.rs -o src-tauri/target/wechat-read
use std::io::{self, IsTerminal, Write};
use std::process::{Command, ExitCode};

fn read_text() -> Result<String, String> {
    let result = Command::new("wl-paste")
        .args(["--no-newline", "--type", "text"])
        .output()
        .map_err(|err| format!("无法启动 wl-paste，检查 wl-clipboard 是否安装。{err}"))?;
    if !result.status.success() {
        return Err(format!(
            "无法读取剪贴板，请在 Wayland 桌面复制纯文本。{}",
            String::from_utf8_lossy(&result.stderr).trim()
        ));
    }
    let text = String::from_utf8(result.stdout).map_err(|_| "剪贴板内容不是 UTF-8 文本")?;
    if text.trim().is_empty() {
        return Err("剪贴板文本为空".into());
    }
    Ok(text)
}

fn run() -> Result<(), String> {
    if std::env::args_os().len() != 1 {
        return Err("直接运行程序，按提示复制微信文字，无需参数。".into());
    }
    eprintln!("请在微信复制要读取的文字，回到这里按回车。将显示当前剪贴板文本，Ctrl+C 取消。");
    if io::stdin()
        .read_line(&mut String::new())
        .map_err(|e| e.to_string())?
        == 0
    {
        return Err("未确认，已取消读取。".into());
    }
    let mut text = read_text()?;
    let mut out = io::stdout().lock();
    if out.is_terminal() {
        // 防止聊天内容中的控制序列操作终端。
        text.retain(|c| !c.is_control() || matches!(c, '\n' | '\t'));
        if !text.ends_with('\n') {
            text.push('\n');
        }
    }
    out.write_all(text.as_bytes()).map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}
