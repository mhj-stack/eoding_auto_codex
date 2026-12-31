import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalScheduleContents, readScheduleDetail } from '../src/schedule-detail-read.mjs';

// Shapes observed in the live ERP: the event copy gets new row, detail_id and origin_id values.
const tree = [{ id: '11', day: 2, step: 1, typeId: 4 }, { id: '12', day: 2, step: 999, typeId: 2 }];
const copyTree = [{ id: '92', day: 2, step: 999, typeId: 2 }, { id: '91', day: 2, step: 1, typeId: 4 }];
const content = (detail, origin, id, extra = {}) => ({ remark: '', origin_id: origin, code: `TS${id}`, contents_id: id, detail_id: detail, name_ko: `가상 ${id}`, confirm: 0, detail_sort: 0, ...extra });
const source = [content(12, 501, 70, { confirm: 1, remark: null }), content(11, 502, 80), content(11, 503, 81, { detail_sort: 1 })];
const copied = [content(91, 902, 80), content(91, 903, 81, { detail_sort: 1 }), content(92, 901, 70, { confirm: 1, remark: null })];
const read = rows => canonicalScheduleContents(rows, copyTree);

test('an event copy with new row IDs equals its source, and an empty schedule keeps the empty baseline', () => {
  assert.equal(read(copied), canonicalScheduleContents(source, tree));
  assert.equal(canonicalScheduleContents([], tree), '[]');
});
test('missing, extra, reordered, moved or edited contents are not equal', () => {
  const expected = canonicalScheduleContents(source, tree), edit = (index, patch) => copied.map((row, i) => i === index ? { ...row, ...patch } : row);
  for (const changed of [copied.slice(1), [...copied, content(91, 904, 82, { detail_sort: 2 })], edit(0, { detail_sort: 1 }), edit(0, { detail_id: 92 }), edit(0, { contents_id: 99 }), edit(2, { confirm: 0 }), edit(1, { remark: '변경' })]) assert.notEqual(read(changed), expected);
  assert.throws(() => read(edit(0, { detail_id: 12345 })), /not linked to a schedule row/);
});
test('excluded cards must match their receipts exactly', async () => {
  const row = (id, step, type, etc1 = '') => ({ id, day: 1, step, type_id: type, etc1, etc2: '', etc3: '', etc4: '', etc5: '', etc6: '', day_title: '', breakfast_type: 16, breakfast_text: '', lunch_type: 16, lunch_text: '', dinner_type: 16, dinner_text: '', description: null });
  const payload = { schedule: { id: 7, product: 5, title: '가상', day: 1, night: 0, code: 'C', visit_route: null, schedule_meeting: null, meeting_remark: '', use_flag: true, sort: 0 }, schedule_tree: [row(12, 999, 2), row(11, 2, 4, '카드')], contents: [content(11, 502, 80), content(11, 503, 81, { detail_sort: 1 })], images: [] };
  const page = { url: () => 'https://basecamp.team/tour/master_product/5/change/', evaluate: async () => ({ payload: structuredClone(payload) }) };
  const card = { day: 1, typeId: 4, detailId: '11', contentIds: ['80', '81'] }, snapshot = excludeCards => readScheduleDetail(page, { productId: '5', scheduleId: '7', excludeCards });
  const all = await snapshot([]), bare = await snapshot([card]);
  assert.deepEqual([all.tree.length, bare.tree.map(item => item.id)], [2, ['12']]);
  assert.notEqual(all.contentsFingerprint, bare.contentsFingerprint);
  for (const wrong of [{ day: 2 }, { typeId: 8 }, { detailId: '13' }, { contentIds: ['81', '80'] }, { contentIds: ['80'] }]) await assert.rejects(snapshot([{ ...card, ...wrong }]), /changed/);
  await assert.rejects(snapshot([card, card]), /changed/);
  // Planned hotels sit in the day's own slot: their links are left out but the row stays.
  payload.contents.push(content(12, 504, 70), content(12, 505, 71));
  const hotels = { day: 1, typeId: 2, detailId: '12', contentIds: ['71', '70'] }, without = await snapshot([card, hotels]);
  assert.deepEqual([without.tree, without.contentsFingerprint], [bare.tree, bare.contentsFingerprint]);
  for (const wrong of [{ contentIds: ['70', '72'] }, { contentIds: ['70', '71', '72'] }, { day: 2 }, { detailId: '11' }]) await assert.rejects(snapshot([card, { ...hotels, ...wrong }]), /changed/);
  assert.notEqual((await snapshot([card, { ...hotels, contentIds: ['70'] }])).contentsFingerprint, bare.contentsFingerprint);
  payload.contents.at(-1).confirm = 1; await assert.rejects(snapshot([card, hotels]), /changed/);
});
