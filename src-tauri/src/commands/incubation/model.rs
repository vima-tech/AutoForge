use crate::core::security;
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Requirement {
    pub id: String,
    pub domain: String,
    pub source: String,
    pub text: String,
    pub ac: String,
    pub role: String,
    pub entry: String,
    pub negative: String,
    pub scene: String,
    pub question: String,
    pub note: String,
    pub status: String,
    pub declared: Vec<String>,
    pub excluded: String,
    pub locked: bool,
    pub disposition: String,
    pub points: Vec<String>,
    pub version: String,
    pub environment: String,
}
#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Package {
    pub id: String,
    pub title: String,
    pub requirements: Vec<String>,
    pub joint: Vec<String>,
    pub points: Vec<String>,
    pub replaces: bool,
    pub depends: Vec<String>,
    pub verified: Vec<String>,
    pub completion_depends: Vec<String>,
    pub status: String,
    pub blocker: String,
    pub site: String,
    pub detail: String,
    pub boundary: String,
    pub hold: String,
    pub locked: bool,
    pub paused: bool,
    pub parent: String,
}
#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Source {
    pub id: String,
    pub kind: String,
    pub position: String,
    pub text: String,
    pub refs: Vec<String>,
    pub resolution: String,
    pub supersedes: String,
}
#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Evidence {
    pub target: String,
    pub point: String,
    pub kind: String,
    pub result: String,
    pub role: String,
    pub environment: String,
    pub version: String,
    pub actual: String,
    pub stamp: String,
    pub at: String,
}
#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Board {
    pub items: Vec<Requirement>,
    pub packages: Vec<Package>,
    pub sources: Vec<Source>,
    pub evidence: Vec<Evidence>,
    pub retired: Vec<String>,
}
#[derive(Default, Serialize, sqlx::FromRow, Clone)]
pub struct Link {
    pub package_id: String,
    pub issue_id: String,
    pub status: Option<String>,
    pub review_cr: Option<String>,
    pub cr_status: Option<String>,
    pub analysis_job: Option<String>,
    pub job_status: Option<String>,
    #[serde(skip_serializing)]
    pub snapshot: String,
}
#[derive(Serialize, Default)]
pub struct Verdict {
    pub id: String,
    pub reasons: Vec<String>,
    pub completion: Vec<String>,
    pub stamp: String,
    pub link: Option<Link>,
    pub changed: bool,
}
#[derive(Serialize, Default)]
pub struct View {
    pub revision: i64,
    pub board: Board,
    pub rows: Vec<Verdict>,
    pub site_checks: BTreeMap<String, String>,
    pub checks: BTreeMap<String, String>,
    pub stamps: BTreeMap<String, String>,
}
pub fn hash(t: &str) -> String {
    hex::encode(Sha256::digest(t.as_bytes()))
}
pub fn clean(t: &str) -> Result<()> {
    ensure!(
        !security::has_obvious_injection(t),
        "输入包含可疑指令，请核对原文"
    );
    Ok(())
}
pub fn check_id(s: &str) -> Result<()> {
    ensure!(
        !s.is_empty()
            && s.len() <= 180
            && s.trim() == s
            && !s.contains([',', '、', '\n', '\t', ';', '，', '；']),
        "编号为空、过长或包含分隔符：{s}"
    );
    Ok(())
}
fn unique<'a>(ids: impl Iterator<Item = &'a String>) -> Result<()> {
    let mut seen = HashSet::new();
    for id in ids {
        check_id(id)?;
        ensure!(seen.insert(id), "重复编号 {id}");
    }
    Ok(())
}
impl Board {
    pub fn validate(&self, old: &Self, links: &[Link]) -> Result<()> {
        let json = serde_json::to_string(self)?;
        ensure!(
            json.len() < 12 * 1024 * 1024,
            "资料超出 12 MB，分组整理后重试，未写入"
        );
        clean(&json)?;
        for r in &self.items {
            for value in [&r.text, &r.source, &r.ac, &r.note, &r.negative, &r.question] {
                clean(value)?;
            }
        }
        for p in &self.packages {
            for value in [&p.title, &p.detail, &p.boundary] {
                clean(value)?;
            }
        }
        for doc in &self.sources {
            clean(&doc.text)?;
            clean(&doc.resolution)?;
            if let Some(previous) = old
                .sources
                .iter()
                .find(|s| s.id == doc.id && matches!(s.kind.as_str(), "用户决定" | "已发接口"))
            {
                ensure!(
                    doc.text == previous.text && doc.kind == previous.kind,
                    "{} 原文需保留，请另增修订并注明替代条款",
                    doc.id
                );
            }
        }
        ensure!(
            old.sources
                .iter()
                .filter(|s| matches!(s.kind.as_str(), "用户决定" | "已发接口"))
                .all(|s| self.sources.iter().any(|d| d.id == s.id)),
            "不能删除已确认的用户决定或外发版本"
        );
        unique(
            self.items
                .iter()
                .map(|x| &x.id)
                .chain(self.packages.iter().map(|x| &x.id)),
        )?;
        unique(self.sources.iter().map(|x| &x.id))?;
        ensure!(
            self.packages.len() <= 2000,
            "单项目开发包超过 2000 个，请先整理范围"
        );
        unique(self.retired.iter())?;
        ensure!(self.retired.starts_with(&old.retired), "移除记录不可覆盖");
        for id in &self.retired {
            ensure!(
                !self.packages.iter().any(|p| p.id == *id),
                "{} 已拆分、合并或移除，请换用新包号",
                id
            );
        }
        for item in &self.items {
            unique(item.points.iter())?;
        }
        for p in &self.packages {
            unique(p.requirements.iter())?;
            unique(p.joint.iter())?;
            unique(p.points.iter())?;
            ensure!(
                !p.joint.iter().any(|k| p.requirements.contains(k)),
                "{} 负责和联验的需求不能重复",
                p.id
            );
            ensure!(!p.replaces || !p.parent.is_empty(), "替代范围需要原包编号");
            unique(p.depends.iter().chain(p.verified.iter()))?;
            unique(p.completion_depends.iter())?;
            ensure!(
                p.parent.is_empty() || p.id != p.parent,
                "不能作为自己的增量"
            );
        }
        for r in old.items.iter().filter(|r| r.locked) {
            let mut unlocked = r.clone();
            unlocked.locked = false;
            ensure!(
                self.items.iter().any(|v| v == r || v == &unlocked),
                "{} 已锁定，请先解锁并保存",
                r.id
            );
        }
        for p in &old.packages {
            let next = self.packages.iter().find(|v| v.id == p.id);
            if next.is_none() {
                ensure!(
                    p.status.is_empty() && self.retired.contains(&p.id),
                    "不能移除存量包或静默删除候选"
                );
                ensure!(
                    !self.packages.iter().any(|q| q.depends.contains(&p.id)
                        || q.verified.contains(&p.id)
                        || q.completion_depends.contains(&p.id)
                        || q.parent == p.id),
                    "存在下游引用，请先指定承接包"
                );
            }
            if p.locked {
                let mut v = next.cloned().unwrap_or_default();
                v.locked = true;
                v.paused = p.paused;
                ensure!(v == *p, "{} 已锁定，请先解锁并保存", p.id);
            }
            if links.iter().any(|l| l.package_id == p.id) {
                let mut v = next.cloned().unwrap_or_default();
                v.paused = p.paused;
                v.locked = p.locked;
                ensure!(v == *p, "{} 已发单，保留原包并另建增量", p.id);
            }
        }
        ensure!(
            self.evidence.starts_with(&old.evidence),
            "不允许改写已有验收记录"
        );
        for e in &self.evidence[old.evidence.len()..] {
            ensure!(
                ["software", "site", "external"].contains(&e.kind.as_str())
                    && ["pass", "fail", "pending", "na"].contains(&e.result.as_str()),
                "无效验收状态"
            );
            ensure!(
                [&e.target, &e.actual, &e.environment, &e.role, &e.version]
                    .iter()
                    .all(|s| !s.trim().is_empty()),
                "请填写对象、角色、环境、版本和实测结果"
            );
            if e.kind != "external" {
                let r = self
                    .items
                    .iter()
                    .find(|r| r.id == e.target)
                    .ok_or_else(|| anyhow::anyhow!("未找到验收对象"))?;
                ensure!(
                    (r.points.is_empty() && e.point.is_empty()) || r.points.contains(&e.point),
                    "请选择当前需求的验收点"
                );
                ensure!(
                    e.result != "pass" || e.kind != "site" || !e.environment.contains("模拟"),
                    "模拟环境不能作为现场通过证据"
                );
            } else {
                ensure!(
                    !self.packages.iter().any(|p| p.id == e.target),
                    "本项目包请从实际需求验收，不能当作外部前置"
                );
            }
        }
        Ok(())
    }
    pub fn evidence_stamp(&self, id: &str, links: &[Link]) -> String {
        let r = self
            .items
            .iter()
            .find(|r| r.id == id)
            .cloned()
            .map(|mut r| {
                r.locked = false;
                r
            });
        let docs: Vec<_> = self
            .sources
            .iter()
            .filter(|s| s.refs.iter().any(|x| x == id))
            .collect();
        let mut implementations = std::collections::BTreeMap::new();
        for p in self
            .packages
            .iter()
            .filter(|p| p.requirements.iter().any(|k| k == id))
        {
            if let Some(l) = links.iter().find(|l| l.package_id == p.id) {
                implementations.insert(&p.id, (&l.review_cr, &l.cr_status));
            }
        }
        hash(&serde_json::to_string(&(r, docs, implementations)).unwrap_or_default())
    }
    pub fn check(&self, id: &str, kind: &str, stamp: &str) -> String {
        if kind == "external" {
            return self
                .evidence
                .iter()
                .rev()
                .find(|e| e.target == id && e.kind == kind)
                .map(|e| e.result.clone())
                .unwrap_or_else(|| "pending".into());
        }
        let Some(r) = self.items.iter().find(|r| r.id == id) else {
            return "pending".into();
        };
        let mut passed = 0;
        let mut missing = false;
        let mut contexts = HashSet::new();
        let fallback = [String::new()];
        let points = if r.points.is_empty() {
            &fallback[..]
        } else {
            &r.points[..]
        };
        for point in points {
            let Some(e) = self
                .evidence
                .iter()
                .rev()
                .find(|e| e.target == id && e.kind == kind && e.point == *point)
                .filter(|e| {
                    e.stamp == stamp
                        && (r.role.is_empty() || r.role == e.role)
                        && (r.version.is_empty() || r.version == e.version)
                        && (kind == "site"
                            || r.environment.is_empty()
                            || r.environment == e.environment)
                })
            else {
                missing = true;
                continue;
            };
            match e.result.as_str() {
                "fail" => return "fail".into(),
                "pass" => {
                    passed += 1;
                    contexts.insert((&e.environment, &e.version));
                }
                "na" => {}
                _ => missing = true,
            }
        }
        if missing || contexts.len() > 1 {
            "pending"
        } else if passed > 0 {
            "pass"
        } else {
            "na"
        }
        .into()
    }
    pub fn context(&self, p: &Package) -> String {
        let mut pkg = p.clone();
        pkg.locked = false;
        pkg.paused = false;
        let mut items = Vec::new();
        for id in p.requirements.iter().chain(p.joint.iter()) {
            if let Some(r) = self.items.iter().find(|r| &r.id == id) {
                let mut r = r.clone();
                r.locked = false;
                items.push(r);
            }
        }
        let mut suggestions = HashSet::new();
        let refs: Vec<_> = self
            .sources
            .iter()
            .filter(|s| {
                s.refs
                    .iter()
                    .any(|k| p.requirements.contains(k) || p.joint.contains(k) || k == &p.id)
                    || items.iter().any(|r| r.source == s.id)
            })
            .filter(|s| s.kind != "Agent 建议" || suggestions.insert(s.text.trim()))
            .collect();
        serde_json::json!({"package":pkg,"requirements":items,"sources":refs}).to_string()
    }
}

type Waits = HashMap<String, Vec<String>>;
// Model the milestones separately. A joint check may wait for the consumer
// after the provider has merged, without preventing the consumer from starting.
fn cycle(g: &Waits, root: String) -> Option<String> {
    let mut stack = vec![(root, 0usize)];
    let mut done = HashSet::new();
    let mut active = HashSet::new();
    while let Some((key, index)) = stack.pop() {
        if index == 0 {
            if done.contains(&key) {
                continue;
            }
            if !active.insert(key.clone()) {
                let mut path: Vec<_> = stack.into_iter().map(|(k, _)| k).collect();
                path.push(key);
                return Some(path.join(" → "));
            }
        }
        if let Some(next) = g.get(&key).and_then(|e| e.get(index)) {
            stack.push((key, index + 1));
            stack.push((next.clone(), 0));
        } else {
            active.remove(&key);
            done.insert(key);
        }
    }
    None
}
impl View {
    pub fn make(board: Board, revision: i64, links: Vec<Link>) -> Self {
        let stamps: BTreeMap<_, _> = board
            .items
            .iter()
            .map(|r| (r.id.clone(), board.evidence_stamp(&r.id, &links)))
            .collect();
        let mut site_checks: BTreeMap<_, _> = stamps
            .iter()
            .map(|(k, s)| (k.clone(), board.check(k, "site", s)))
            .collect();
        let mut checks: BTreeMap<_, _> = stamps
            .iter()
            .map(|(k, s)| (k.clone(), board.check(k, "software", s)))
            .collect();
        let linked: HashMap<_, _> = links
            .into_iter()
            .map(|l| (l.package_id.clone(), l))
            .collect();
        let packages: HashMap<_, _> = board.packages.iter().map(|p| (p.id.clone(), p)).collect();
        let items: HashMap<_, _> = board.items.iter().map(|i| (i.id.clone(), i)).collect();
        let merged = |p: &Package| {
            !p.paused
                && linked.get(&p.id).map_or(p.status == "DONE", |l| {
                    l.cr_status.as_deref() == Some("merged")
                        && l.status.as_deref() == Some("merged")
                })
        };
        for p in &board.packages {
            if linked.contains_key(&p.id) && !merged(p) {
                for k in &p.requirements {
                    for states in [&mut checks, &mut site_checks] {
                        if states.get(k).is_some_and(|s| s == "pass") {
                            states.insert(k.clone(), "pending".into());
                        }
                    }
                }
            }
        }
        // 已回退或暂停的版本不能借历史完成记录消除等待。
        let mut verified = HashSet::new();
        let mut graph = Waits::new();
        for p in &board.packages {
            let id = &p.id;
            if !merged(p) {
                graph.insert(format!("{id}·合并"), vec![format!("{id}·开工")]);
                graph.insert(
                    format!("{id}·开工"),
                    p.depends
                        .iter()
                        .map(|i| format!("{i}·合并"))
                        .chain(p.verified.iter().map(|i| format!("{i}·验收")))
                        .collect(),
                );
            }
            let mut final_steps = vec![format!("{id}·合并")];
            final_steps.extend(p.completion_depends.iter().map(|i| format!("{i}·验收")));
            graph.insert(format!("{id}·验收"), final_steps);
        }
        let external = |k: &str| board.check(k, "external", "") == "pass";
        loop {
            let prev = verified.len();
            for p in &board.packages {
                if !merged(p) || verified.contains(&p.id) || p.requirements.is_empty() {
                    continue;
                }
                let accepted = p.requirements.iter().all(|k| {
                    let state = checks.get(k).map(String::as_str);
                    state == Some("pass")
                });
                if accepted
                    && p.completion_depends.iter().all(|k| {
                        if packages.contains_key(k) {
                            verified.contains(k)
                        } else {
                            external(k)
                        }
                    })
                {
                    verified.insert(p.id.clone());
                }
            }
            if prev == verified.len() {
                break;
            }
        }
        let mut rows = Vec::new();
        for p in &board.packages {
            let snapshot = board.context(p);
            let link = linked.get(&p.id).cloned();
            let changed = link.as_ref().is_some_and(|l| l.snapshot != snapshot);
            let mut reasons = Vec::new();
            let mut completion = Vec::new();
            if p.paused {
                reasons.push("已暂停".into())
            }
            if p.id.chars().count() + p.title.chars().count() + 3 > 200 {
                reasons.push("编号与标题合计超长".into())
            }
            for point in &p.points {
                if !p.requirements.iter().any(|k| {
                    items
                        .get(k)
                        .is_some_and(|r| r.points.iter().any(|v| point == &format!("{k}#{v}")))
                }) {
                    reasons.push(format!("未找到负责的验收点 {point}"))
                }
            }
            if let Some(other) = board
                .packages
                .iter()
                .find(|q| q.replaces && q.parent == p.id && linked.contains_key(&q.id) && !q.paused)
            {
                reasons.push(format!("已被 {} 替代，请核对范围", other.id))
            }
            if p.replaces
                && packages
                    .get(&p.parent)
                    .is_some_and(|parent| !parent.paused && !merged(parent))
            {
                reasons.push(format!("请先暂停原包 {}", p.parent))
            }
            if p.title.trim().is_empty() || p.requirements.is_empty() {
                reasons.push("缺少标题或负责的需求".into())
            }
            if !p.hold.trim().is_empty() {
                reasons.push(p.hold.clone())
            }
            if p.title.chars().count() > 180 || snapshot.chars().count() > 12000 {
                reasons.push("包上下文过长，请拆包或精简引用，未截断".into())
            }
            if !p.parent.is_empty() {
                if let Some(parent) = packages.get(&p.parent) {
                    if parent.status.is_empty() && !linked.contains_key(&parent.id) {
                        reasons.push("未发布的候选应直接修改或拆分".into())
                    }
                }
                if !packages.contains_key(&p.parent) {
                    reasons.push(format!("原包 {} 不存在", p.parent))
                }
                if p.detail.trim().is_empty() || p.boundary.trim().is_empty() {
                    reasons.push("请明确增量改动和原包边界".into())
                }
                if board.packages.iter().any(|q| {
                    q.id != p.id
                        && q.parent == p.parent
                        && q.boundary == p.boundary
                        && q.requirements.iter().any(|k| p.requirements.contains(k))
                }) {
                    reasons.push("同一原包已有相同责任的增量".into())
                }
            }
            for k in p.requirements.iter().chain(p.joint.iter()) {
                match items.get(k) {
                    None => reasons.push(format!("未知需求 {k}")),
                    Some(r) => {
                        if matches!(
                            r.disposition.as_str(),
                            "待验证" | "准备事项" | "已有覆盖" | "已有包" | "学习版" | "冲突"
                        ) {
                            reasons.push(format!("{k} {}，请先核对缺口", r.disposition))
                        }
                        if !r.excluded.is_empty() {
                            reasons.push(format!("{k} 已排除"))
                        }
                        if r.source.trim().is_empty()
                            || r.text.trim().is_empty()
                            || r.ac.trim().is_empty()
                        {
                            reasons.push(format!("{k} 缺来源、内容或验收"))
                        }
                        if !r.question.is_empty() {
                            reasons.push(format!("{k} 待答复：{}", r.question))
                        }
                        let points = |pkg: &Package| {
                            r.points
                                .iter()
                                .filter(|v| pkg.points.contains(&format!("{k}#{v}")))
                                .cloned()
                                .collect::<Vec<_>>()
                        };
                        let mine = points(p);
                        if p.requirements.contains(k)
                            && p.status.is_empty()
                            && p.parent.is_empty()
                            && board.packages.iter().any(|other| {
                                if other.id == p.id
                                    || !other.requirements.contains(k)
                                    || !other.parent.is_empty()
                                {
                                    return false;
                                }
                                if !r.points.is_empty() {
                                    let theirs = points(other);
                                    return mine.is_empty()
                                        || theirs.is_empty()
                                        || mine.iter().any(|pt| theirs.contains(pt));
                                }
                                p.boundary.trim().is_empty()
                                    || other.boundary.trim() == p.boundary.trim()
                            })
                        {
                            reasons.push(format!("{k} 多包负责，请明确不同的责任边界"));
                        }
                    }
                }
            }
            for s in board.sources.iter().filter(|s| {
                s.kind == "冲突"
                    && s.resolution.trim().is_empty()
                    && s.refs
                        .iter()
                        .any(|k| p.requirements.contains(k) || p.joint.contains(k) || k == &p.id)
            }) {
                reasons.push(format!("待核对 {}", s.position));
            }
            for (deps, requires_pass, finish) in [
                (&p.depends, false, false),
                (&p.verified, true, false),
                (&p.completion_depends, true, true),
            ] {
                for k in deps {
                    let reason = match packages.get(k) {
                        None if external(k) => continue,
                        None => format!("外部前置待核 {k}"),
                        Some(_) if requires_pass && verified.contains(k) => continue,
                        Some(q) if !requires_pass && merged(q) => continue,
                        _ => format!("等待 {k} {}", if requires_pass { "验收" } else { "合并" }),
                    };
                    if finish {
                        completion.push(reason)
                    } else {
                        reasons.push(reason)
                    }
                }
            }
            if let Some(path) = cycle(&graph, format!("{}·开工", p.id)) {
                reasons.push(format!("循环：{path}"))
            }
            if let Some(path) = cycle(&graph, format!("{}·验收", p.id)) {
                completion.push(format!("循环：{path}"))
            }
            if let Some(l) = &link {
                if l.status.is_none()
                    || l.snapshot.is_empty()
                    || l.review_cr.is_some() && l.cr_status.is_none()
                {
                    reasons.push("原单或变更关联丢失，请核对".into())
                }
            } else if !p.status.is_empty() {
                reasons.push(format!("存量 {}，如需改动请建增量", p.status))
            }
            rows.push(Verdict {
                id: p.id.clone(),
                reasons,
                completion,
                link,
                changed,
                stamp: hash(&snapshot),
            });
        }
        Self {
            board,
            revision,
            rows,
            checks,
            stamps,
            site_checks,
        }
    }
}
