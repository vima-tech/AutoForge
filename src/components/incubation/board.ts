import type {
  Board,
  Group,
  RecordItem,
  Pack,
  View,
  Requirement,
  Proposal,
  Verdict,
} from '../../services/incubation';

export const groups: Group[] = ['items', 'packages', 'sources'];
export const names = { items: '需求', packages: '开发包', sources: '资料' };
export const outcomes: Record<string, string> = { pass: '通过', fail: '未通过', pending: '待核', na: '不适用' };
export const kinds: Record<string, string> = { software: '软件', site: '现场', external: '外部前置' };
export const uid = (prefix: string) => prefix + '-' + crypto.randomUUID().slice(0, 8);
export const ids = (text: string) => [...new Set(text.split(/[,，、\s;；]+/).filter(Boolean))];
export function label(row: RecordItem) {
  return 'title' in row ? row.title : 'position' in row ? row.position + ' · ' + row.text : row.text;
}
export function apply(board: Board, group: Group, item: RecordItem): Board {
  const list: RecordItem[] = board[group];
  return {
    ...board,
    [group]: list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item],
  };
}
export function downstream(packages: Pack[], id: string) {
  return packages.filter((p) => [...p.depends, ...p.verified, ...p.completion_depends, p.parent].includes(id));
}
export function propose(board: Board, data: Proposal): Board {
  const sources = board.sources
    .map((s) => {
      const ids = data.items.filter((r) => r.source === s.id).map((r) => r.id);
      return ids.length ? { ...s, refs: [...new Set([...s.refs, ...ids])] } : s;
    })
    .filter((s) => data.items.some((r) => r.source === s.id));
  const items = [
    ...data.items,
    ...board.items.filter((r) => Object.hasOwnProperty.call(data.questions, r.id)),
  ].map((r) => ({ ...r, question: data.questions[r.id] || r.question }));
  return { items, packages: data.packages, sources, evidence: [] };
}

export type Diff = {
  group: Group;
  item: RecordItem;
  before?: RecordItem;
  state: string;
  key: string;
  blocked: boolean;
};
export function compare(view: View, incoming: Board, all: boolean) {
  const rows: Diff[] = [];
  for (const group of groups) {
    const old = new Map<string, RecordItem>(view.board[group].map((r) => [r.id, r]));
    const seen = new Map<string, RecordItem>();
    for (const original of incoming[group]) {
      let item = original;
      let before = old.get(item.id);
      if (all && 'position' in item) {
        if (
          before &&
          'position' in before &&
          ['已发接口', '用户决定'].includes(before.kind) &&
          item.text !== before.text
        ) {
          const prior = before;
          const text = item.text;
          const revision = view.board.sources.find((s) => s.supersedes === prior.id && s.text === text);
          item = revision || { ...item, id: uid('S'), kind: '冲突', supersedes: prior.id, refs: prior.refs };
          before = revision || prior;
        }
        if (!item.refs.length && !['原行', '待核原行', '页面', '行对照'].includes(item.kind)) {
          const tokens = new Set(item.text.split(/[^a-zA-Z0-9_-]+/));
          item = {
            ...item,
            refs: [...view.board.items, ...view.board.packages, ...incoming.items, ...incoming.packages]
              .map((x) => x.id)
              .filter((id, i, a) => tokens.has(id) && a.indexOf(id) === i),
          };
        }
      }
      const key = group + '/' + item.id;
      const duplicate = seen.get(item.id);
      if (duplicate) {
        if (JSON.stringify(duplicate) !== JSON.stringify(item)) {
          const prior = rows.find((d) => d.key === key)!;
          prior.blocked = true;
          prior.state = '同号冲突';
          rows.push({
            group,
            item,
            before: duplicate,
            state: '同号冲突',
            key: key + '/' + rows.length,
            blocked: true,
          });
        }
        continue;
      }
      seen.set(item.id, item);
      const same =
        JSON.stringify(before) === JSON.stringify(item) ||
        !!(
          before &&
          'kind' in before &&
          'kind' in item &&
          item.kind === 'Agent 建议' &&
          item.text === before.text
        );
      const published = group === 'packages' && view.rows.some((r) => r.id === item.id && r.link);
      const locked = before && 'locked' in before && before.locked;
      const retired = group === 'packages' && view.board.retired?.includes(item.id);
      const state =
        'kind' in item && item.kind === '冲突' && !same
          ? '冲突'
          : retired
            ? '已移除'
            : same
              ? '相同'
              : published
                ? '已发冲突'
                : locked
                  ? '已锁定'
                  : before
                    ? '变化'
                    : '新增';
      rows.push({ group, item, before, state, key, blocked: !!(retired || same || published || locked) });
    }
    if (all)
      for (const item of old.values())
        if (!seen.has(item.id))
          rows.push({ item, group, state: '未提供', key: group + '/' + item.id, blocked: true });
  }
  return rows;
}
export function merge(board: Board, rows: Diff[], picked: Set<string>): Board {
  let out = board;
  for (const group of groups) {
    const values = new Map<string, RecordItem>(board[group].map((x) => [x.id, x]));
    for (const d of rows) if (d.group === group && !d.blocked && picked.has(d.key)) values.set(d.item.id, d.item);
    out = { ...out, [group]: [...values.values()] };
  }
  return out;
}
export const ready = (v?: Verdict) => !!v && !v.link && !v.reasons.length;
export function stats(view: View) {
  const { board, checks } = view;
  const owners = new Map<string, Pack[]>();
  for (const p of board.packages) for (const k of p.requirements) owners.set(k, [...(owners.get(k) || []), p]);
  const included = board.items.filter((r) => !r.excluded);
  const confirmed = included.filter((r) => !r.question && !['待验证', '冲突'].includes(r.disposition));
  const scenes = new Map<string, Requirement[]>();
  for (const r of confirmed) {
    if (checks[r.id] === 'na') continue;
    const key = r.scene || r.id;
    scenes.set(key, [...(scenes.get(key) || []), r]);
  }
  const results = [...scenes.values()].map((rs) => {
    if (rs.some((r) => checks[r.id] === 'fail')) return 'fail';
    if (rs.some((r) => checks[r.id] !== 'pass')) return 'pending';
    const envs = new Set(
      rs.map((r) => {
        const e = [...board.evidence].reverse().find((e) => e.kind === 'software' && e.target === r.id);
        return JSON.stringify([e?.environment, e?.version]);
      }),
    );
    return envs.size === 1 ? 'pass' : 'pending';
  });
  const covered = confirmed.filter(
    (r) =>
      (owners.has(r.id) &&
        !!r.ac.trim() &&
        r.declared.every((id) => owners.get(r.id)?.some((p) => p.id === id) || board.retired?.includes(id)) &&
        r.points.every((point) =>
          owners
            .get(r.id)
            ?.some(
              (p) => !p.points.some((pt) => pt.startsWith(r.id + '#')) || p.points.includes(r.id + '#' + point),
            ),
        )) ||
      checks[r.id] === 'pass',
  ).length;
  const finished = board.packages.filter((p) => p.status === 'DONE');
  const scope = (ps: Pack[]) => new Set(ps.flatMap((p) => p.requirements)).size;
  return {
    owners,
    confirmed,
    covered,
    excluded: board.items.length - included.length,
    waiting: included.length - confirmed.length,
    scenes: scenes.size,
    pass: results.filter((v) => v === 'pass').length,
    failed: results.filter((v) => v === 'fail').length,
    done: finished.length,
    doneCount: scope(finished),
    ongoing: scope(board.packages.filter((p) => !!p.status && p.status !== 'DONE')),
  };
}

/** A split replaces the original id. Keep every downstream obligation attached
 * to both new owners until the user explicitly narrows it. */
export function splitPack(board: Board, p: Pack, moved: string[], left: string, right: string): Board {
  if (!moved.length || moved.length >= p.requirements.length || moved.some((k) => !p.requirements.includes(k)))
    throw Error('请从本包选取部分负责的需求，两个新包都须有验收对象');
  if (
    !left ||
    !right ||
    left === right ||
    [left, right].some((k) => board.packages.some((q) => q.id === k) || board.retired?.includes(k))
  )
    throw Error('请指定两个未使用的包编号');
  if (p.status || p.locked || board.packages.some((q) => q.parent === p.id))
    throw Error('存量包、锁定包或已有增量的原包不可拆分');
  const rewrite = (keys: string[]) => keys.flatMap((k) => (k === p.id ? [left, right] : [k]));
  const packages = board.packages.flatMap((q) =>
    q.id === p.id
      ? [
          {
            ...p,
            id: left,
            title: p.title + ' · 1',
            requirements: p.requirements.filter((k) => !moved.includes(k)),
            points: p.points.filter((pt) => !moved.some((k) => pt.startsWith(k + '#'))),
          },
          {
            ...p,
            id: right,
            title: p.title + ' · 2',
            requirements: moved,
            points: p.points.filter((pt) => moved.some((k) => pt.startsWith(k + '#'))),
          },
        ]
      : [
          {
            ...q,
            depends: rewrite(q.depends),
            verified: rewrite(q.verified),
            completion_depends: rewrite(q.completion_depends),
          },
        ],
  );
  return { ...board, packages, sources: board.sources.map((s) => ({ ...s, refs: rewrite(s.refs) })) };
}
