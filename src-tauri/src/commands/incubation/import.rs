//! Pure preview. Accept uploaded bytes or a regular file under the bound repository.
use super::model::*;
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use calamine::{Reader, Xlsx};
use serde::{Deserialize, Serialize};
use std::{
    io::Cursor,
    path::{Component, Path},
};

#[derive(Deserialize)]
pub struct Input {
    pub name: String,
    #[serde(default)]
    pub data: Option<String>,
    #[serde(default)]
    pub kind: String,
}
#[derive(Default, Serialize)]
pub struct Preview {
    pub board: Board,
    pub notices: Vec<String>,
    pub counts: Vec<(String, usize)>,
}
const MAX: usize = 8 * 1024 * 1024;
fn ids(s: &str) -> Vec<String> {
    s.split([',', '、', '，', '；', ';', ' ', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "—")
        .map(String::from)
        .collect()
}
fn src(out: &mut Preview, kind: &str, pos: String, text: String, refs: Vec<String>) {
    let key = match kind {
        "Agent 建议" => format!("{kind}:{}", text.trim()),
        "原行" if !refs.is_empty() => format!("{kind}:{}", refs.join(",")),
        _ => format!("{kind}:{pos}"),
    };
    out.board.sources.push(Source {
        id: format!("S-{}", &hash(&key)[..16]),
        kind: kind.into(),
        position: pos,
        text,
        refs,
        ..Default::default()
    });
}
fn table(out: &mut Preview, label: &str, rows: Vec<(usize, Vec<String>)>) {
    let mut header: Vec<String> = vec![];
    let mut repeats = std::collections::HashMap::new();
    for (line, row) in rows {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        let pos = format!("{label} · {line}");
        let text = row.join(" | ");
        if header.is_empty()
            && row.iter().any(|s| {
                matches!(
                    s.trim(),
                    "requirement"
                        | "需求内容"
                        | "需求"
                        | "功能点"
                        | "page"
                        | "功能描述"
                        | "需求描述"
                        | "requirement_id"
                )
            })
        {
            header = row.iter().map(|s| s.trim().to_lowercase()).collect();
            out.notices.push(format!("{pos} 表头 · {text}"));
            continue;
        }
        let field = |names: &[&str]| {
            header
                .iter()
                .position(|h| names.contains(&h.as_str()))
                .and_then(|i| row.get(i))
                .map(|s| s.trim())
                .unwrap_or("")
        };
        if header.contains(&"原表".into()) && header.contains(&"行号".into()) {
            let at = format!("{} · {} · {}", label, field(&["原表"]), field(&["行号"]));
            src(out, "行对照", at, text, ids(field(&["需求"])));
            continue;
        }
        if header.contains(&"page".into()) {
            src(out, "页面", pos, text, ids(field(&["requirements"])));
            continue;
        }
        let body = field(&[
            "requirement",
            "需求内容",
            "需求",
            "功能点",
            "功能描述",
            "需求描述",
        ]);
        if body.is_empty() || ["报价", "维护费", "合计"].contains(&body) {
            src(out, "待核原行", pos, text, vec![]);
            continue;
        }
        let id = field(&["id", "编号", "需求编号", "requirement_id", "需求id"]);
        let status = field(&["status", "状态"]);
        let origin = field(&["source", "来源"]);
        let locator = if origin.is_empty() {
            pos.clone()
        } else {
            origin.to_string()
        };
        let domain = field(&["domain", "模块", "系统", "功能模块"]);
        let category = label
            .split_once(" / ")
            .map(|(_, sheet)| sheet)
            .unwrap_or_default();
        let identity = format!("{category}\n{domain}\n{body}");
        let n = repeats.entry(identity.clone()).or_insert(0usize);
        *n += 1;
        let mut req = Requirement {
            id: if id.is_empty() {
                format!("R-{}", &hash(&format!("{identity}\n{n}"))[..14])
            } else {
                id.to_string()
            },
            text: body.into(),
            source: locator,
            role: field(&["role", "角色", "岗位"]).into(),
            entry: field(&["pages", "entry", "入口"]).into(),
            domain: domain.into(),
            points: ids(field(&["points", "验收点编号"])),
            disposition: field(&["disposition", "缺口处理"]).into(),
            ac: field(&["acceptance", "验收", "验收条件", "验收标准", "ac"]).into(),
            negative: field(&["negative", "反例"]).into(),
            scene: field(&["scene", "场景"]).into(),
            declared: ids(field(&["package", "开发包"])),
            note: field(&["questions", "决定"]).into(),
            status: status.into(),
            ..Default::default()
        };
        if status.starts_with("不纳入") || status == "排除" {
            req.excluded = if req.ac.is_empty() {
                status.to_string()
            } else {
                req.ac.clone()
            }
        }
        if id.is_empty() {
            out.notices
                .push(format!("{pos} 自动编号 {}，重导请核对来源", req.id))
        }
        src(out, "原行", pos, text, vec![req.id.clone()]);
        out.board.items.push(req);
    }
}
fn workbook(out: &mut Preview, name: &str, bytes: Vec<u8>) -> Result<()> {
    let mut book: Xlsx<_> = Xlsx::new(Cursor::new(bytes))?;
    for sheet in book.sheet_names() {
        let label = format!("{name} / {sheet}");
        let range = book.worksheet_range(&sheet)?;
        let Some((y, x)) = range.start() else {
            out.notices.push(format!("{label} 空工作表"));
            continue;
        };
        let mut rows: Vec<_> = range
            .rows()
            .enumerate()
            .map(|(n, row)| {
                (
                    n + y as usize + 1,
                    row.iter().map(ToString::to_string).collect::<Vec<_>>(),
                )
            })
            .collect();
        for region in book.merge_cells_by_sheet_name(&sheet)? {
            let (r, c) = region.start;
            if c < x || r < y {
                continue;
            }
            let col = (c - x) as usize;
            if let Some(value) = rows
                .get((r - y) as usize)
                .and_then(|row| row.1.get(col))
                .cloned()
            {
                for (_, row) in rows
                    .iter_mut()
                    .take((region.end.0 - y) as usize + 1)
                    .skip((r - y) as usize + 1)
                {
                    if row[col].is_empty() {
                        row[col] = value.clone()
                    }
                }
            }
        }
        out.counts.push((label.clone(), rows.len()));
        table(out, &label, rows);
    }
    Ok(())
}
fn parse(out: &mut Preview, name: &str, kind: &str, bytes: Vec<u8>) -> Result<()> {
    let ext = name.rsplit('.').next().unwrap_or_default().to_lowercase();
    ensure!(bytes.len() <= MAX, "单文件超过 8 MB");
    if matches!(ext.as_str(), "xlsx" | "xlsm") {
        return workbook(out, name, bytes);
    }
    let raw = std::str::from_utf8(&bytes)?.trim_start_matches('\u{feff}');
    match ext.as_str() {
        "csv" | "tsv" => {
            let mut reader = csv::ReaderBuilder::new()
                .has_headers(false)
                .flexible(true)
                .delimiter(if ext == "tsv" { b'\t' } else { b',' })
                .from_reader(raw.as_bytes());
            let mut rows = vec![];
            for rec in reader.records() {
                let r = rec?;
                rows.push((
                    r.position()
                        .map(|p| p.line() as usize)
                        .unwrap_or(rows.len() + 1),
                    r.iter().map(String::from).collect(),
                ));
            }
            out.counts.push((name.into(), rows.len()));
            table(out, name, rows);
        }
        "json" => {
            let values: Vec<serde_json::Value> = serde_json::from_str(raw)?;
            out.counts.push((name.into(), values.len()));
            for mut v in values {
                let mut p: Package = serde_json::from_value(v.clone())?;
                ensure!(
                    !p.id.is_empty() && !p.title.is_empty(),
                    "包索引缺少 id 或 title"
                );
                if let Some(map) = v.as_object_mut() {
                    for key in [
                        "id",
                        "title",
                        "status",
                        "requirements",
                        "depends",
                        "completion_depends",
                        "site",
                        "blocker",
                        "detail",
                        "replaces",
                        "points",
                        "boundary",
                        "hold",
                        "parent",
                        "verified",
                        "joint",
                        "locked",
                        "paused",
                    ] {
                        map.remove(key);
                    }
                    if !map.is_empty() {
                        p.detail = format!("{}\n{}", p.detail, v);
                    }
                }
                if !p.blocker.trim().is_empty() && p.status.is_empty() {
                    p.hold = p.blocker.clone()
                }
                out.board.packages.push(p)
            }
        }
        "txt" | "md" | "markdown" => {
            let mut lines = Vec::new();
            let mut size = 0;
            let mut start = 1;
            for (n, line) in raw.lines().enumerate() {
                if !lines.is_empty() && (line.starts_with('#') || size + line.len() > 8000) {
                    src(
                        out,
                        kind,
                        format!("{name} · {start}-{n}"),
                        lines.join("\n"),
                        vec![],
                    );
                    lines.clear();
                    size = 0;
                    start = n + 1;
                }
                size += line.len();
                lines.push(line);
            }
            if !lines.is_empty() {
                src(
                    out,
                    kind,
                    format!("{name} · {start}-{}", raw.lines().count()),
                    lines.join("\n"),
                    vec![],
                );
            }
            out.counts.push((name.into(), raw.lines().count()));
        }
        _ => bail!("支持 CSV、TSV、JSON、XLSX、XLSM、Markdown 或 TXT"),
    }
    Ok(())
}
pub fn preview(root: &str, files: Vec<Input>) -> Result<Preview> {
    let mut out = Preview::default();
    let mut total = 0;
    for input in files {
        let name = input.name.trim();
        ensure!(
            !name.is_empty()
                && Path::new(name)
                    .components()
                    .all(|c| matches!(c, Component::Normal(_))),
            "非法资料路径 {name}"
        );
        let bytes = if let Some(b) = input.data {
            ensure!(b.len() <= MAX.div_ceil(3) * 4, "上传资料超过限制");
            STANDARD.decode(b)?
        } else {
            ensure!(!root.is_empty(), "项目未绑定仓库");
            let base = Path::new(root).canonicalize()?;
            let file = base.join(name).canonicalize()?;
            ensure!(
                file.starts_with(&base) && file.is_file() && file.metadata()?.len() <= MAX as u64,
                "资料越界或超出限制"
            );
            ensure!(!name.starts_with(".git/"), "不能读取仓库内部元数据");
            std::fs::read(file)?
        };
        total += bytes.len();
        ensure!(total <= MAX, "总资料超过 8 MB，请分批确认");
        parse(
            &mut out,
            name,
            if input.kind.is_empty() {
                "资料"
            } else {
                &input.kind
            },
            bytes,
        )
        .with_context(|| name.to_string())?;
    }
    for s in &out.board.sources {
        clean(&s.text)?;
    }
    clean(&serde_json::to_string(&out)?)?;
    Ok(out)
}
