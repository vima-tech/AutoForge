import type { Pack, Requirement, Source, Verdict, View } from '../../services/incubation';

export type ReadingMode = 'features' | 'learn';
export type Progress = Record<string, { stamp: string; flag: boolean }>;
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
export const title = (item: Requirement) => item.text.split(/[｜|\n]/)[0].trim() || item.id;

export function delivery(pack: Pack, row?: Verdict) {
  if (pack.paused) return '已暂停';
  if (row?.link) {
    const { cr_status: cr, status } = row.link;
    if (cr === 'merged' && status === 'merged') return '已合并';
    if (cr === 'reverted' || status === 'reverted') return '已回退';
    if (!status || (row.link.review_cr && !cr)) return '关联异常';
    return '已关联，未合并';
  }
  return pack.status === 'DONE' ? '清单标为完成' : pack.status || '待发布';
}

// pages.csv is retained as source text. Only infer fields for the known seven-column
// layout, using explicit requirement references, never a project-wide PG number.
function parsePage(s: Source, id: string) {
  const cells = s.text.split(' | ').map((v) => v.trim());
  if (s.kind !== '页面' || cells.length !== 7 || !cells[4].split(/[、,，;；\s]+/).includes(id)) return [];
  return [{ entry: [cells[1], cells[2]].filter(Boolean).join(' · '), role: cells[3], scope: cells[6] }];
}

export function catalog(view: View) {
  const rows = new Map(view.rows.map((r) => [r.id, r]));
  const docs = new Map<string, Source[]>();
  const links = new Map<string, Pack[]>();
  for (const s of view.board.sources)
    for (const key of unique([...s.refs, s.id])) docs.set(key, [...(docs.get(key) || []), s]);
  for (const p of view.board.packages)
    for (const key of unique([...p.requirements, ...p.joint])) links.set(key, [...(links.get(key) || []), p]);
  return view.board.items.map((item) => {
    const id = item.id;
    const related = links.get(id) || [];
    const owners = related.filter((p) => p.requirements.includes(id));
    const sources = uniqueSources([
      ...(docs.get(id) || []),
      ...(docs.get(item.source) || []).filter((s) => s.id === item.source),
    ]);
    const pages = sources.flatMap((s) => parsePage(s, id));
    const roles = unique(
      [item.role, ...pages.map((p) => p.role)].flatMap((r) => r.split(/[、，,；;]+/).map((v) => v.trim())),
    );
    const entry = unique([
      ...item.entry
        .split(/[、，,;；]+/)
        .map((s) => s.trim())
        .filter((s) => !pages.some((p) => p.entry.startsWith(s + ' · '))),
      ...pages.map((p) => p.entry),
    ]).join(' / ');
    const file = sources.find((s) => s.kind === '原行')?.position.split(' · ')[0] || '';
    const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
    const domain = item.domain.trim() || '未分域';
    const issues = unique([
      item.question,
      ['待验证', '冲突'].includes(item.disposition) ? item.disposition : '',
      !item.ac.trim() ? '缺验收条件' : '',
      !owners.length ? '未分配责任包' : '',
      item.declared.some((k) => !owners.some((p) => p.id === k) && !view.board.retired?.includes(k))
        ? '声明与责任包不一致'
        : '',
      view.checks[id] === 'fail' ? '软件验收未通过' : '',
      view.site_checks[id] === 'fail' ? '现场未通过' : '',
      ...related.flatMap((p) => [
        p.hold,
        rows.get(p.id)?.changed ? p.id + ' 发布后有变化' : '',
        ['已回退', '已暂停', '关联异常'].includes(delivery(p, rows.get(p.id)))
          ? p.id + ' ' + delivery(p, rows.get(p.id))
          : '',
      ]),
    ]);
    // Do not persist requirement text or evidence on this device.
    const stamp = JSON.stringify([
      view.stamps[id],
      view.checks[id],
      view.site_checks[id],
      ...related.map((p) => {
        const r = rows.get(p.id);
        return [p.id, r?.stamp, p.paused, r?.link?.status, r?.link?.cr_status, r?.changed];
      }),
    ]);
    const search = [
      id,
      domain,
      item.text,
      folder,
      item.scene,
      item.ac,
      item.source,
      item.note,
      item.question,
      ...roles,
      entry,
      ...related.flatMap((p) => [p.id, p.title]),
    ]
      .join(' ')
      .toLowerCase();
    return { id, item, roles, domain, folder, entry, pages, related, owners, sources, issues, stamp, search };
  });
}
function uniqueSources(list: Source[]) {
  return [...new Set(list)];
}
export type Feature = ReturnType<typeof catalog>[number];

export function readState(feature: Feature, progress: Progress) {
  const last = progress[feature.id];
  if (!last?.stamp) return '未读';
  return last.stamp === feature.stamp ? '已读' : '有更新';
}

export function lessons(features: Feature[], packages: Pack[]) {
  // Order prerequisites first, keeping source order among peers. A cycle or an
  // unresolved reference is explicit; it must never hide an affected chapter.
  const remaining = new Set(packages.map((p) => p.id));
  const known = new Set(remaining);
  const rank = new Map<string, number>();
  const unresolved = new Set<string>();
  for (let turn = 0; remaining.size && turn < packages.length; turn++) {
    const available = packages.filter(
      (p) => remaining.has(p.id) && ![...p.depends, ...p.verified].some((d) => remaining.has(d)),
    );
    if (!available.length) break;
    for (const p of available) {
      if ([...p.depends, ...p.verified].some((d) => !known.has(d))) unresolved.add(p.id);
      remaining.delete(p.id);
      rank.set(p.id, turn);
    }
  }
  const chapters = new Map<
    string,
    { key: string; name: string; kind: string; items: Feature[]; level: number }
  >();
  for (const f of features) {
    if (f.item.excluded) continue;
    const owner = f.owners[0];
    const scene = f.item.scene.trim();
    const kind = scene ? '业务场景' : owner ? '开发包' : '业务域';
    const key = JSON.stringify([kind, scene || owner?.id || f.domain, !scene && !owner ? f.folder : '']);
    const name = scene || owner?.title || owner?.id || f.domain;
    const chapter = chapters.get(key) || { key, name, kind, items: [] as Feature[], level: Infinity };
    chapter.items.push(f);
    for (const p of f.owners) chapter.level = Math.min(chapter.level, rank.get(p.id) ?? Infinity);
    chapters.set(key, chapter);
  }
  return [...chapters.values()]
    .sort((a, b) => a.level - b.level)
    .map((chapter) => {
      const owners = [...new Set(chapter.items.flatMap((f) => f.owners))];
      const ids = new Set(owners.map((p) => p.id));
      const before = unique(owners.flatMap((p) => [...p.depends, ...p.verified])).filter((k) => !ids.has(k));
      const after = packages
        .filter((p) => !ids.has(p.id) && [...p.depends, ...p.verified].some((k) => ids.has(k)))
        .map((p) => p.id);
      const completion = unique(owners.flatMap((p) => p.completion_depends)).filter((k) => !ids.has(k));
      return {
        ...chapter,
        owners,
        before,
        after,
        completion,
        uncertain: owners.some((p) => remaining.has(p.id) || unresolved.has(p.id)),
      };
    });
}

// Follow a single continuous set of declared prerequisites. Never bridge a missing
// chapter, combine unrelated systems or turn a completion gate into a process step.
export function studyRoute(
  chapters: ReturnType<typeof lessons>,
  current: ReturnType<typeof lessons>[number] | undefined,
) {
  type Chapter = (typeof chapters)[number];
  if (!current || current.uncertain || !Number.isFinite(current.level)) return [];
  const prefix = new Map<string, Chapter[]>();
  const suffix = new Map<string, Chapter[]>();
  const extend = (path: Chapter[], map: Map<string, Chapter[]>) => {
    for (const owner of path[0].owners) {
      if ((map.get(owner.id)?.length ?? 0) < path.length) map.set(owner.id, path);
    }
  };
  const longest = (map: Map<string, Chapter[]>, ids: string[]) =>
    ids.reduce<Chapter[]>((result, id) => {
      const path = map.get(id);
      return path && path.length > result.length ? path : result;
    }, []);
  const ordered = chapters.filter((c) => !c.uncertain && Number.isFinite(c.level));
  for (const c of ordered) extend([c, ...longest(prefix, c.before)], prefix);
  for (const c of ordered.reverse()) extend([c, ...longest(suffix, c.after)], suffix);
  const path = [
    ...longest(prefix, current.before).slice().reverse(),
    current,
    ...longest(suffix, current.after),
  ];
  // Shared ownership can connect two scenes in both directions. Do not present
  // a repeated chapter as a valid path.
  return path.length > 1 && new Set(path).size === path.length ? path : [];
}
