import test from 'node:test';
import assert from 'node:assert/strict';
import { pack, requirement, source } from '../src/services/incubation.ts';
import { catalog, lessons, readState, delivery, studyRoute } from '../src/components/incubation/guide.ts';

function sample() {
  return {
    board: {
      items: ['A', 'B', 'C', 'D'].map((id, i) => ({
        ...requirement,
        id,
        text: id,
        ac: '正确',
        domain: '门诊',
        excluded: i === 3 ? '排除' : '',
        scene: i === 1 || i === 2 ? '办理' : '',
      })),
      sources: [
        {
          ...source,
          id: 'S',
          kind: '页面',
          refs: ['A'],
          text: '候选 | PG01 | 登记 | 接待、登记员 | A | P1 | 身份核对',
        },
      ],
      packages: [
        { ...pack, id: 'P2', requirements: ['B'], joint: ['A'], depends: ['P1'] },
        { ...pack, id: 'P1', requirements: ['A'], status: 'DONE' },
        { ...pack, id: 'P3', requirements: ['C'], verified: ['P2'], completion_depends: ['P1'] },
      ],
      evidence: [],
    },
    stamps: { A: '1', B: '2', C: '3', D: '4' },
    rows: [{ id: 'P1', stamp: 's' }],
    checks: { A: 'pending', C: 'fail' },
    site_checks: {},
  };
}
test('真实页面引用关联岗位与入口，不把联验当作责任，不按重复的页面号串域', () => {
  const v = sample();
  v.board.items[1].entry = 'PG01';
  const [a, b, c] = catalog(v);
  assert.deepEqual(a.roles, ['接待', '登记员']);
  assert.ok(a.entry.includes('登记'));
  assert.equal(a.owners[0].id, 'P1');
  assert.equal(a.related.length, 2);
  assert.equal(b.roles.length, 0);
  assert.deepEqual(c.issues, ['软件验收未通过']);
  assert.equal(delivery(a.owners[0]), '清单标为完成');
  assert.equal(delivery(a.owners[0], { link: { status: 'merged', cr_status: 'reverted' } }), '已回退');
});
test('同场景合并，按前置关系学习，列出完成条件和下游，不遗漏未分配功能', () => {
  const v = sample();
  v.board.items.push({ ...requirement, id: 'E' });
  const chapters = lessons(catalog(v), v.board.packages);
  assert.deepEqual(
    chapters.map((c) => c.items.map((f) => f.id)),
    [['A'], ['B', 'C'], ['E']],
  );
  assert.deepEqual(chapters[0].after, ['P2']);
  assert.deepEqual(chapters[1].before, ['P1']);
  assert.deepEqual(chapters[1].completion, ['P1']);
  assert.equal(chapters[2].kind, '业务域');
});
test('缺失、循环依赖都有提示，无法排序时仍可查看内容', () => {
  const v = sample();
  v.board.packages[1].depends = ['P2'];
  let chapters = lessons(catalog(v), v.board.packages);
  assert.equal(chapters.length, 2);
  assert.ok(chapters.every((c) => c.uncertain));
  v.board.packages[1].depends = ['missing'];
  chapters = lessons(catalog(v), v.board.packages);
  assert.equal(chapters[0].uncertain, true);
  assert.deepEqual(chapters[0].before, ['missing']);
});
test('个人进度不改变验收，需求、包、验收变化仅提醒关联功能', () => {
  const v = sample();
  const [a, b] = catalog(v);
  const seen = { A: { stamp: a.stamp, flag: true }, B: { stamp: b.stamp, flag: false } };
  assert.equal(readState(a, {}), '未读');
  assert.equal(readState(a, seen), '已读');
  assert.equal(v.checks.A, 'pending');
  for (const edit of [
    (x) => (x.stamps.A = 'new'),
    (x) => (x.rows[0].stamp = 'new'),
    (x) => (x.checks.A = 'pass'),
  ]) {
    const copy = structuredClone(v);
    edit(copy);
    const [aa, bb] = catalog(copy);
    assert.equal(readState(aa, seen), '有更新');
    assert.equal(readState(bb, seen), '已读');
  }
});

test('导读只经过当前章节的上下游，不跳到无关系统或缺失的功能', () => {
  const v = sample();
  v.board.items.forEach((r) => (r.scene = ''));
  v.board.items.push({ ...requirement, id: 'X' });
  v.board.packages.push({ ...pack, id: 'PX', requirements: ['X'] });
  const all = lessons(catalog(v), v.board.packages);
  const at = (id) => all.find((c) => c.items.some((f) => f.id === id));
  assert.deepEqual(
    studyRoute(all, at('B')).map((c) => c.items[0].id),
    ['A', 'B', 'C'],
  );
  assert.deepEqual(studyRoute(all, at('X')), []);
  assert.deepEqual(studyRoute([at('A'), at('C')], at('A')), []);
});
