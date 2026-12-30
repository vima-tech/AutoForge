import test from 'node:test';
import assert from 'node:assert/strict';
import { pack, requirement, source } from '../src/services/incubation.ts';
import { compare, merge, splitPack, stats, propose } from '../src/components/incubation/board.ts';

const base = () => ({
  items: ['A', 'B', 'C', 'D'].map((id) => ({
    ...requirement,
    id,
    ac: '可见',
    excluded: id === 'D' ? '不在范围' : '',
  })),
  packages: ['P', 'Q', 'R'].map((id) => ({ ...pack, id, requirements: id === 'P' ? ['A', 'B'] : ['A'] })),
  sources: [{ ...source, id: 'S', refs: ['P'] }],
  evidence: [],
});

test('分母按需求和场景去重，排除、联验、失败分开', () => {
  const board = base();
  board.items[1].scene = 'B+C';
  board.items[2].scene = 'B+C';
  board.packages[2].joint = ['C'];
  const v = stats({ board, checks: { A: 'pass', B: 'fail', C: 'pending' } });
  assert.deepEqual([v.covered, v.confirmed.length, v.pass, v.scenes, v.failed, v.excluded], [2, 3, 1, 2, 1, 1]);
  const empty = stats({ board: { ...board, items: [] }, checks: {} });
  assert.deepEqual([empty.scenes, empty.pass], [0, 0]);
});

test('拆包保留原文、验收与下游依赖，旧包重导不能复活', () => {
  const board = base();
  board.packages[1].depends = ['P'];
  board.packages[2].completion_depends = ['P'];
  const next = splitPack(board, board.packages[0], ['A'], 'L', 'M');
  assert.deepEqual(next.items, board.items);
  assert.deepEqual(
    next.packages
      .slice(0, 2)
      .flatMap((p) => p.requirements)
      .sort(),
    ['A', 'B'],
  );
  assert.deepEqual(next.packages[2].depends, ['L', 'M']);
  assert.deepEqual(next.packages[3].completion_depends, ['L', 'M']);
  assert.deepEqual(next.sources[0].refs, ['L', 'M']);
  const rows = compare({ rows: [], board: { ...next, retired: ['P'] } }, board, true);
  assert.ok(rows.find((d) => d.item.id === 'P').blocked);
});

test('重导、遗漏、同号冲突和人工锁定都不会覆盖现有资料', () => {
  const board = base();
  board.items[0].locked = true;
  const view = { rows: [{ id: 'P', link: { issue_id: 'original' } }], board };
  assert.ok(compare(view, board, true).every((d) => d.state === '相同'));
  const input = base();
  input.items.pop();
  input.items[0].ac = '新';
  input.items[1].ac = '新';
  input.items.push({ ...input.items[2], text: '重复' });
  input.packages[0].title = '新';
  const rows = compare(view, input, true);
  assert.deepEqual(
    rows.filter((d) => !d.blocked).map((d) => d.item.id),
    ['B'],
  );
  const b = merge(board, rows, new Set(rows.map((d) => d.key)));
  assert.equal(b.items[1].ac, '新');
  assert.equal(b.items.length, 4);
  assert.equal(b.packages[0].title, '');
});

test('选段拟包只增加对应来源引用和待答问题', () => {
  const b = base();
  const data = propose(b, {
    items: [{ ...requirement, id: 'E', source: 'S' }],
    packages: [],
    questions: { E: '请核对例外', B: '版本？' },
  });
  assert.deepEqual(data.sources[0].refs, ['P', 'E']);
  assert.deepEqual(
    data.items.map((r) => r.question),
    ['请核对例外', '版本？'],
  );
  assert.equal(b.items[1].question, '');
});

test('已发接口有新版本时，保留原件并将变更列为冲突', () => {
  const board = base();
  const old = { ...source, id: 'PAY', kind: '已发接口', position: '接口.md · 1-4', text: '旧定义', refs: ['A'] };
  board.sources = [old];
  const incoming = { ...board, sources: [{ ...old, text: '新定义' }] };
  const rows = compare({ board, rows: [] }, incoming, true);
  const change = rows.find((d) => d.state === '冲突');
  assert.ok(change);
  const next = merge(board, rows, new Set([change.key]));
  assert.equal(next.sources.length, 2);
  assert.equal(next.sources[0].text, '旧定义');
  assert.equal(next.sources[1].supersedes, 'PAY');
  assert.deepEqual(next.sources[1].refs, ['A']);
  assert.ok(compare({ board: next, rows: [] }, incoming, true).every((d) => d.blocked));
});

test('不同包分担验收点时，未分配的点不计入完整覆盖', () => {
  const board = base();
  board.items[0].points = ['正常', '停用留痕'];
  for (const p of board.packages) p.points = ['A#正常'];
  assert.equal(stats({ board, checks: {} }).covered, 1);
  board.packages[1].points = ['A#停用留痕'];
  assert.equal(stats({ board, checks: {} }).covered, 2);
});
