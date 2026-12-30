import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDayContentPlan, resolveDayContents, runDayContents, appendPayload, dayContentSummary, hotelPayload, readPackageSchedule, verifyHotelLinks } from '../src/day-contents.mjs';

const ORIGIN = 'https://basecamp.team';
const row = (id, day, step, type, etc1 = '', description = null) => ({ id, day, step, type_id: type, etc1, etc2: '', etc3: '', etc4: '', etc5: '', etc6: '', description, day_title: '가상 일차', breakfast_type: 16, breakfast_text: '', lunch_type: 16, lunch_text: '', dinner_type: 16, dinner_text: '' });

/** Fixture ERP: one 3-day schedule (custom step 1 + hotel sentinel per day), searchable contents, guarded save. */
function fakeErp(t, { saveStatus = 201, loseResponse = false, mutateOther = false, confirm = 0, wrongSlot = false, corruptHotel = null } = {}) {
  const schedule = { id: 98, product: 65, title: '가상 일정표', day: 3, night: 2, code: 'S1', visit_route: null };
  const tree = [1, 2, 3].flatMap(day => [row(100 + day, day, 1, 7, `${day}일차 가상 일정`, '설명'), row(200 + day, day, 999, 2)]);
  const contents = [], places = new Map([['가상 공원', '134980']]), byId = new Map([['place:134980', '가상 공원'], ['optionaltour:14617', '가상 투어'], ['hotel:5001', '기존 호텔']]), descriptions = new Map();
  let nextRow = 500, nextOrigin = 900, posts = [], created = [];
  const hotels = new Map([['기존 호텔', { id: '5001' }]]);
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const parsed = new URL(url, ORIGIN);
    if (options.method === 'POST') {
      if (parsed.pathname === '/contents/place/add/') { const name = options.body.get('name_ko'); const id = String(135000 + created.length); created.push(name); places.set(name, id); byId.set(`place:${id}`, name); descriptions.set(`place:${id}`, options.body.get('description')); return new Response(JSON.stringify({ id }), { status: 201 }); }
      if (parsed.pathname === '/contents/hotel/add/') { const fields = Object.fromEntries(options.body), id = String(5100 + created.length); created.push(fields.name_ko); hotels.set(fields.name_ko, { id, fields }); byId.set(`hotel:${id}`, fields.name_ko); return Response.json({ url: '/contents/hotel/' }, { status: 201 }); }
      assert.equal(parsed.pathname, '/tour/master_product_schedule/98/change/');
      const body = JSON.parse(options.body); posts.push(body);
      if (saveStatus >= 300) return Response.json({ message: '가상 거절' }, { status: saveStatus });
      for (const item of body.created_list) {
        const id = nextRow++;
        tree.push({ ...row(id, item.day, item.step, item.type_id, item.etc1, item.description) });
        for (const content of item.contents) contents.push({ remark: content.remark, origin_id: nextOrigin++, code: 'C' + content.contents_id, contents_id: content.contents_id, detail_id: id, name_ko: 'x', confirm: 0, detail_sort: content.sort });
      }
      for (const hotel of body.hotel_dict?.hotel_list ?? []) contents.push({ remark: null, origin_id: nextOrigin++, code: 'H' + hotel.contents_id, contents_id: hotel.contents_id, detail_id: wrongSlot ? 201 : 200 + body.day, name_ko: 'x', confirm, detail_sort: 0 });
      if (mutateOther) tree[0].etc1 = '바뀜';
      if (loseResponse) throw Error('fixture lost save response');
      return Response.json({ success: true });
    }
    if (parsed.pathname === '/tour/master_product_schedule/98/detail/') return Response.json(structuredClone({ schedule, schedule_tree: tree, contents, images: [] }));
    if (parsed.pathname.includes('city_in_country')) return Response.json({ results: [{ id: '7', parent_id: '8', text: '가상도시(TST)' }] });
    if (parsed.pathname.includes('country_in_continent')) return Response.json({ results: [{ id: '8', parent_id: '9', text: '가상국가' }] });
    const change = /^\/contents\/(\w+)\/(\d+)\/change\/$/.exec(parsed.pathname);
    if (change) return byId.has(`${change[1]}:${change[2]}`) ? new Response(`<input name="name_ko" value="${byId.get(`${change[1]}:${change[2]}`)}"><select name="use_flag"><option value="True" selected>Y</option></select>`) : new Response('', { status: 404 });
    if (parsed.pathname === '/contents/hotel/') { const name = parsed.searchParams.get('name_ko'), hotel = hotels.get(name); return Response.json({ data: hotel ? [{ id: Number(hotel.id), list_name_ko: `<a href="/contents/hotel/${hotel.id}/change/">${name.replaceAll('&', '&amp;')}</a>`, list_city: '가상도시', list_use_flag: 'Y' }] : [] }); }
    if (/^\/contents\/(place|optionaltour|meal)\/$/.test(parsed.pathname)) {
      const name = parsed.searchParams.get('name_ko'), id = parsed.pathname === '/contents/place/' ? places.get(name) : undefined;
      return Response.json({ data: id ? [{ id, list_name_ko: name, list_city: '가상도시', list_use_flag: 'Y' }] : [] });
    }
    throw Error('unexpected fixture request ' + parsed.pathname);
  });
  globalThis.document = { cookie: 'csrftoken=fixture' };
  globalThis.DOMParser = class { parseFromString(html) { return { querySelectorAll: selector => { const name = /name="(\w+)"/.exec(selector)[1]; const m = new RegExp(`name="${name}"[^>]*?(?:value="([^"]*)")?>(?:<option value="([^"]*)" selected)?`).exec(html); return m ? [{ value: m[1] ?? m[2] }] : []; } }; } };
  t.after(() => { delete globalThis.document; delete globalThis.DOMParser; });
  const page = { url: () => `${ORIGIN}/tour/master_product/65/change/`, goto: async () => {}, evaluate: async (fn, args) => {
    if (args?.contentReadback) { const [, type, id] = /\/contents\/(\w+)\/(\d+)\/change\/$/.exec(args.url); return { names: [byId.get(`${type}:${id}`)], descriptions: [descriptions.get(`${type}:${id}`)], use: ['True'] }; }
    if (args?.hotelReadback) {
      const { fields } = [...hotels.values()].find(hotel => args.url === `/contents/hotel/${hotel.id}/change/`), on = kind => JSON.parse(fields[`fixed_${kind}`]).map(row => row.operating).join('');
      return { fields: { ...fields, ...corruptHotel }, facility: on('facility'), room: on('room'), images: [] };
    }
    return fn(args);
  } };
  return { page, tree, contents, posts: () => posts, created, hotels };
}

const input = () => ({
  productId: '65', scheduleId: '98',
  contents: [{ type: 'place', key: 'new-falls', name: '가상 폭포', cityLabel: '가상도시(TST)', description: '가상 설명' }],
  days: [
    { day: 2, cards: [{ type: 'place', title: '시내 관광', contents: [{ contentId: '134980' }, 'new-falls'] }, { type: 'optionaltour', contents: [{ contentId: '14617' }] }] },
    { day: 3, cards: [{ type: 'place', contents: [{ name: '가상 공원', cityLabel: '가상도시(TST)' }] }] }
  ]
});
const journal = () => { const rows = []; return { rows, append: async entry => { rows.push(entry); } }; };
const run = async (f, plan, resolved, j) => runDayContents({ page: f.page, plan, resolved, images: [], journal: j, assertIdentity: async () => {}, companyId: '7' });

test('day contents validation accepts the three reference forms and rejects non-card types and unused contents', () => {
  const plan = validateDayContentPlan(input());
  assert.deepEqual(plan.target, { productId: '65', scheduleId: '98' });
  assert.deepEqual(plan.days[0].cards[0].refs, [{ contentId: '134980' }, { key: 'new-falls' }]);
  const broken = edit => () => { const value = input(); edit(value); validateDayContentPlan(value); };
  assert.throws(broken(v => { v.days[0].cards[0].type = 'shopping'; }), /place\(관광지\)\/meal\(식당\)\/optionaltour/);
  assert.throws(broken(v => { v.contents[0].type = 'meal'; }), /식당라서 관광지 카드/);
  assert.throws(broken(v => { v.days[0].cards[0].contents.pop(); }), /연결하지 않는 contents/);
  assert.throws(broken(v => { delete v.scheduleId; }), /함께/);
  assert.throws(broken(v => { v.days[1].day = 2; }), /중복 없는/);
  assert.throws(broken(v => { v.days[0].cards[0].title = '<b>x</b>'; }), /HTML/);
});

test('appendPayload is the native package save shape for new content steps after the last step', () => {
  const plan = validateDayContentPlan(input());
  assert.deepEqual(appendPayload(plan.target, 2, plan.days[0].cards, [['134980', '135000'], ['14617']], 1), {
    day: 2, product_id: '65', updated_list: [], deleted_list: [],
    created_list: [
      { type_id: 4, step: 2, etc1: '시내 관광', description: '', contents: [{ contents_id: 134980, remark: '', is_new: true, sort: 0 }, { contents_id: 135000, remark: '', is_new: true, sort: 1 }], day: 2 },
      { type_id: 8, step: 3, etc1: '', description: '', contents: [{ contents_id: 14617, remark: '', is_new: true, sort: 0 }], day: 2 }
    ]
  });
});

test('review is read-only, run creates the missing content, appends cards per day and re-run reuses them', async t => {
  const f = fakeErp(t), plan = validateDayContentPlan(input());
  const resolved = await resolveDayContents(f.page, plan);
  assert.equal(f.posts().length, 0); assert.equal(f.created.length, 0);
  assert.deepEqual(resolved.existing, { 'new-falls': null });
  assert.match(dayContentSummary(plan, resolved)[0], /가상 공원\(번호 134980\), 가상 폭포\(신규 생성\)/);
  const j = journal(), result = await run(f, plan, resolved, j);
  assert.deepEqual(f.created, ['가상 폭포']);
  assert.equal(f.posts().length, 2);
  assert.deepEqual(result.days.map(day => [day.day, day.cards.map(card => [card.type, card.contentIds])]), [[2, [['place', ['134980', '135000']], ['optionaltour', ['14617']]]], [3, [['place', ['134980']]]]]);
  const day2 = f.tree.filter(r => r.day === 2).sort((a, b) => a.step - b.step).map(r => [r.step, r.type_id]);
  assert.deepEqual(day2, [[1, 7], [2, 4], [3, 8], [999, 2]]);
  // A second run sees every card saved and writes nothing.
  const again = await run(f, plan, resolved, j);
  assert.equal(f.posts().length, 2); assert.equal(f.created.length, 1);
  assert.deepEqual(again.days.map(day => day.cards.map(card => card.detailId)), result.days.map(day => day.cards.map(card => card.detailId)));
});

test('an unanswered save is never retried; a rejected unchanged save may be retried', async t => {
  const lost = fakeErp(t, { loseResponse: true }), plan = validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 1, cards: [{ type: 'optionaltour', contents: [{ contentId: '14617' }] }] }] });
  const resolved = await resolveDayContents(lost.page, plan), j = journal();
  await assert.rejects(run(lost, plan, resolved, j), /lost save response/);
  // Lost response but the save persisted: the re-run reconciles it instead of posting again.
  const reconciled = await run(lost, plan, resolved, j);
  assert.equal(lost.posts().length, 1); assert.equal(reconciled.days[0].cards.length, 1);
  t.mock.restoreAll();
  const rejected = fakeErp(t, { saveStatus: 400 }), r = await resolveDayContents(rejected.page, plan), jr = journal();
  await assert.rejects(run(rejected, plan, r, jr), /응답이 400입니다. 가상 거절/);
  assert.equal(jr.rows.at(-1).phase, 'day-rejected');
  await assert.rejects(run(rejected, plan, r, jr), /응답이 400/);
  assert.equal(rejected.posts().length, 2);
  // Unanswered attempt with nothing persisted: blocked.
  const blocked = journal(); blocked.rows.push({ phase: 'day-attempt', day: 1, lastStep: 1 });
  await assert.rejects(run(rejected, plan, r, blocked), /자동 재시도하지 않습니다/);
  assert.equal(rejected.posts().length, 2);
});

test('readback fails when the save changed another row', async t => {
  const f = fakeErp(t, { mutateOther: true }), plan = validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 2, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }] });
  await assert.rejects(run(f, plan, await resolveDayContents(f.page, plan), journal()), /기존 일정 행\(1일차 1단계\)이 바뀌었습니다/);
});

test('review rejects an unknown named content, a missing content ID and a day outside the schedule', async t => {
  const f = fakeErp(t);
  await assert.rejects(resolveDayContents(f.page, validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 1, cards: [{ type: 'place', contents: [{ name: '없는 곳', cityLabel: '가상도시(TST)' }] }] }] })), /ERP에 없습니다/);
  await assert.rejects(resolveDayContents(f.page, validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '1' }] }] }] })), /404/);
  await assert.rejects(resolveDayContents(f.page, validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 4, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }] })), /3일 일정표에 없습니다/);
  await assert.rejects(resolveDayContents(f.page, validateDayContentPlan({ productId: '66', scheduleId: '98', days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }] })), /상품 66의 일정표가 아닙니다/);
  assert.equal(f.posts().length, 0);
});

test('runtime: prepare derives only a verified package target, review binds, register runs in background and reports days', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { ProductImportPlugin } = await import('../src/plugin-runtime.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'day-contents-'));
  const f = fakeErp(t), identity = { companyId: '7', identity: { accountName: '가상 담당자', accountKey: 'fixture-account', sessionKey: 'fixture-session' } };
  const runtime = new ProductImportPlugin({ dataDir: root, browser: { ensurePage: async () => f.page, close: async () => {}, open: async () => ({}) }, identityReader: async () => structuredClone(identity) });
  t.after(async () => { await runtime.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const job = await runtime.source({ text: '가상 패키지 자료', seasonMode: 'excluded' });
  const cards = { days: [{ day: 2, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }] };
  await assert.rejects(runtime.dayContentsPrepare({ id: job.id, dayContents: cards }), /독립 재조회까지 완료된 패키지 상품이 없습니다/);
  const stored = await runtime.load(job.id);
  stored.status = 'completed'; stored.result = { finalCheck: 'verified', target: { productId: 65, masterCode: 'M', scheduleId: 98 } }; await runtime.save(stored);
  assert.deepEqual((await runtime.dayContentsPrepare({ id: job.id, dayContents: cards })).target, { productId: '65', scheduleId: '98' });
  const binding = await runtime.dayContentsReview({ id: job.id });
  assert.equal(binding.schedule.title, '가상 일정표');
  assert.match(binding.summary[0], /^2일차: 관광지 카드 — 가상 공원\(번호 134980\)$/);
  const args = { id: job.id, companyId: binding.companyId, accountName: binding.accountName, planDigest: binding.planDigest, delegation: { explicitUserRequest: true, userInstruction: '일정에 관광지 붙여줘' } };
  await assert.rejects(runtime.dayContentsRegister({ ...args, planDigest: 'b'.repeat(64) }), /다시 검토하세요/);
  assert.equal((await runtime.dayContentsRegister(args)).status, 'running');
  await runtime.dayContentsActive.done;
  const done = await runtime.get({ id: job.id, compact: true });
  assert.equal(done.dayContents.status, 'completed');
  assert.equal(done.dayContents.completedDays, 1);
  assert.deepEqual(done.dayContents.result.days[0].cards.map(card => card.contentIds), [['134980']]);
  assert.equal(f.posts().length, 1);
  await assert.rejects(runtime.dayContentsPrepare({ id: job.id, dayContents: cards }), /바꿀 수 없습니다/);
});

// ---------- planned hotels ----------
const newHotel = { type: 'hotel', key: 'hotel-a', name: '가상 A&B 호텔', cityLabel: '가상도시(TST)', description: '가상 소개', star: 4.5 };
const hotelInput = () => ({ productId: '65', scheduleId: '98', contents: [structuredClone(newHotel)], days: [{ day: 1, hotels: ['hotel-a', { name: '기존 호텔', cityLabel: '가상도시(TST)' }] }, { day: 2, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }], hotels: [{ contentId: '5001' }, 'hotel-a'] }] });
const oneHotel = () => validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 1, hotels: [{ contentId: '5001' }] }] });

test('hotels are validated as planned links only and plans without hotels keep their exact shape', () => {
  assert.deepEqual(validateDayContentPlan({ days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '1' }] }] }] }), { target: null, contents: [], days: [{ day: 1, cards: [{ type: 'place', title: '', description: '', refs: [{ contentId: '1' }] }] }] });
  assert.deepEqual(validateDayContentPlan(hotelInput()).days[0], { day: 1, cards: [], hotels: [{ key: 'hotel-a' }, { name: '기존 호텔', cityLabel: '가상도시(TST)' }] });
  const broken = edit => () => { const value = hotelInput(); edit(value); validateDayContentPlan(value); };
  for (const confirm of [true, false]) assert.throws(broken(v => { v.days[0].hotels[1] = { contentId: '5001', confirm }; }), /항상 예정으로만/);
  assert.throws(broken(v => { v.days[0].confirm = true; }), /cards\?, hotels\?/);
  assert.throws(broken(v => { v.days[0] = { day: 1 }; }), /하나는 필요/);
  assert.throws(broken(v => { v.days[0].hotels = []; }), /1~30개/);
  assert.throws(broken(v => { v.days[0].hotels.push('hotel-a'); }), /중복/);
  assert.throws(broken(v => { v.days[1].cards[0].contents = ['hotel-a']; }), /호텔라서 관광지 카드/);
  assert.throws(broken(v => { v.contents.push({ type: 'place', key: 'park', name: '공원', cityLabel: '가상도시(TST)', description: 'x' }); v.days[0].hotels.push('park'); }), /관광지라서 hotels에/);
  assert.throws(broken(v => { v.days[0].hotels.shift(); v.days[1].hotels.pop(); }), /연결하지 않는 contents/);
});

test('hotels are created once, linked per day after the cards as planned, and a re-run writes nothing', async t => {
  const f = fakeErp(t), plan = validateDayContentPlan(hotelInput()), resolved = await resolveDayContents(f.page, plan), j = journal();
  assert.equal(f.posts().length, 0); assert.equal(f.created.length, 0);
  assert.match(dayContentSummary(plan, resolved)[0], /^1일차: 예정 호텔 2곳 — 가상 A&B 호텔\(신규 생성\), 기존 호텔\(기존 5001\)$/);
  const result = await run(f, plan, resolved, j), id = f.hotels.get('가상 A&B 호텔').id, saved = f.hotels.get('가상 A&B 호텔').fields;
  assert.deepEqual([saved.star, saved.star_name, saved.city], ['0.0', '4.5성', '7']);
  const link = (day, ids) => ({ day, product_id: '65', updated_list: [], deleted_list: [], created_list: [], hotel_dict: { hotel_list: ids.map(contents_id => ({ contents_id, confirm: false })), deleted_list: [] } });
  assert.deepEqual(hotelPayload(plan.target, 1, ['5001']), link(1, [5001]));
  assert.equal(f.posts().length, 3);
  assert.deepEqual(f.posts()[0], link(1, [Number(id), 5001])); assert.equal(Object.hasOwn(f.posts()[1], 'hotel_dict'), false); assert.deepEqual(f.posts()[2], link(2, [5001, Number(id)]));
  assert.deepEqual(result.days.map(day => [day.day, day.cards.length, day.hotels]), [[1, 0, { detailId: '201', contentIds: [id, '5001'] }], [2, 1, { detailId: '202', contentIds: ['5001', id] }]]);
  assert.deepEqual(j.rows.map(row => row.phase), ['content-attempt', 'content', 'hotel-attempt', 'hotel', 'day-attempt', 'day', 'hotel-attempt', 'hotel']);
  assert.deepEqual((await run(f, plan, resolved, j)).days.map(day => day.created), [false, false]);
  assert.equal(f.posts().length, 3); assert.equal(f.created.length, 1);
  // A link that later vanished is reported, never restored silently.
  f.contents.splice(0, 1); await assert.rejects(run(f, plan, resolved, j), /재조회되지 않습니다/); assert.equal(f.posts().length, 3);
});

test('only missing hotels are sent, existing links stay, and a confirmed hotel is never touched', async t => {
  const f = fakeErp(t), link = (contents_id, confirm) => ({ remark: null, origin_id: contents_id, code: 'H', contents_id, detail_id: 201, name_ko: 'x', confirm, detail_sort: 0 });
  f.contents.push(link(5001, 0), link(7777, 1));
  const input = hotelInput(); input.days.pop();
  const plan = validateDayContentPlan(input), resolved = await resolveDayContents(f.page, plan);
  assert.deepEqual(resolved.days[0].linkedHotels, ['5001']); assert.match(dayContentSummary(plan, resolved)[0], /1곳은 이미 연결됨/);
  await run(f, plan, resolved, journal());
  assert.deepEqual(f.posts()[0].hotel_dict.hotel_list.map(hotel => hotel.contents_id), [Number(f.hotels.get('가상 A&B 호텔').id)]);
  f.contents[0].confirm = 1;
  await assert.rejects(resolveDayContents(f.page, plan), /확정/);
});

test('a hotel save that landed as confirmed, in another slot, or changed a neighbour is never verified, also on re-run', async t => {
  for (const [options, message] of [[{ confirm: 1 }, /예정이 아닌/], [{ wrongSlot: true }, /호텔 칸이 아닌/], [{ mutateOther: true }, /일정 행이 바뀌었습니다/]]) {
    const f = fakeErp(t, options), plan = validateDayContentPlan({ productId: '65', scheduleId: '98', days: [{ day: 2, hotels: [{ contentId: '5001' }] }] }), resolved = await resolveDayContents(f.page, plan), j = journal();
    await assert.rejects(run(f, plan, resolved, j), message);
    await assert.rejects(run(f, plan, resolved, j)); assert.equal(f.posts().length, 1); assert.deepEqual(j.rows.map(row => row.phase), ['hotel-attempt']);
    t.mock.restoreAll();
  }
  const f = fakeErp(t), before = await readPackageSchedule(f.page, { productId: '65', scheduleId: '98' }), after = structuredClone(before), expected = { day: 1, detailId: '201', contentIds: ['5001'] };
  after.contents.push({ detailId: '201', contentId: '5001', originId: '1', sort: 0, name: 'x', remark: null, confirm: 0 });
  verifyHotelLinks(before, after, expected);
  const reject = (edit, message) => { const changed = structuredClone(after); edit(changed); assert.throws(() => verifyHotelLinks(before, changed, expected), message); };
  reject(v => { v.contents[0].confirm = null; }, /예정이 아닌/); reject(v => { v.contents.push(v.contents[0]); }, /계획/); reject(v => { v.contents = []; }, /없음/);
  reject(v => { v.tree.pop(); }, /일정 행/); reject(v => { v.images = '[1]'; }, /이미지/); reject(v => { v.schedule.title = 'x'; }, /일정표/);
});

test('an unanswered hotel save is reconciled when it landed and blocked when it did not; a rejection may be retried', async t => {
  const lost = fakeErp(t, { loseResponse: true }), plan = oneHotel(), resolved = await resolveDayContents(lost.page, plan), j = journal();
  await assert.rejects(run(lost, plan, resolved, j), /lost save response/);
  assert.deepEqual((await run(lost, plan, resolved, j)).days[0].hotels.contentIds, ['5001']);
  assert.equal(lost.posts().length, 1); assert.equal(j.rows.at(-1).reconciled, true);
  const absent = journal(); absent.rows.push({ phase: 'hotel-attempt', day: 1, contentIds: ['5001'] }); lost.contents.length = 0;
  await assert.rejects(run(lost, plan, resolved, absent), /자동 재시도하지 않습니다/); assert.equal(lost.posts().length, 1);
  t.mock.restoreAll();
  const rejected = fakeErp(t, { saveStatus: 400 }), jr = journal();
  await assert.rejects(run(rejected, plan, resolved, jr), /호텔 저장 응답이 400입니다. 가상 거절/); assert.equal(jr.rows.at(-1).phase, 'hotel-rejected');
  await assert.rejects(run(rejected, plan, resolved, jr), /400/); assert.equal(rejected.posts().length, 2);
});

test('a created hotel must read back every sent field and is never created twice', async t => {
  const f = fakeErp(t, { corruptHotel: { star_name: '4성', check_in: '15:00' } }), plan = validateDayContentPlan(hotelInput()), resolved = await resolveDayContents(f.page, plan), j = journal();
  await assert.rejects(run(f, plan, resolved, j), /star_name, check_in/); await assert.rejects(run(f, plan, resolved, j), /star_name, check_in/);
  assert.equal(f.created.length, 1); assert.equal(f.posts().length, 0);
});

test('review refuses the last day, names empty nights and rejects two references to one hotel', async t => {
  const f = fakeErp(t), review = days => resolveDayContents(f.page, validateDayContentPlan({ productId: '65', scheduleId: '98', days }));
  await assert.rejects(review([{ day: 3, hotels: [{ contentId: '5001' }] }]), /마지막 날/);
  await assert.rejects(review([{ day: 1, hotels: [{ contentId: '5001' }, { name: '기존 호텔', cityLabel: '가상도시(TST)' }] }]), /같은 ERP 호텔/);
  await assert.rejects(review([{ day: 1, hotels: [{ contentId: '1' }] }]), /404/);
  assert.deepEqual((await review([{ day: 1, hotels: [{ contentId: '5001' }] }])).hotelNotes, ['호텔이 비어 있는 숙박일 후보: 2일차. 기내 숙박이 아니면 원문 호텔을 연결하세요.']);
  assert.equal(Object.hasOwn(await review([{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }]), 'hotelNotes'), false);
});

test('the JSON examples in the instructions pass the validators they describe', async () => {
  const { readFile } = await import('node:fs/promises'), { validateContentPlan } = await import('../src/content-plan.mjs');
  const examples = async name => [...(await readFile(new URL(`../skills/eoding-product-register/references/${name}`, import.meta.url), 'utf8')).matchAll(/```json\r?\n([\s\S]*?)```/g)].map(match => JSON.parse(match[1]));
  const [plan] = await examples('day-contents.md'), contents = await examples('contents.md');
  assert.equal(validateDayContentPlan(plan).days[1].hotels.length, 1);
  assert.deepEqual(contents.map(items => validateContentPlan(items)[0].type), ['place', 'hotel']);
});
test('prepare reports hotels the draft names but the plan leaves out, and facts missing from a new hotel', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { ProductImportPlugin } = await import('../src/plugin-runtime.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'day-hotels-')), runtime = new ProductImportPlugin({ dataDir: root, browser: { close: async () => {} } });
  t.after(async () => { await runtime.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const job = await runtime.source({ text: '가상 패키지 자료', seasonMode: 'excluded' }), stored = await runtime.load(job.id);
  stored.draft = { product: { hotels: [{ name: '가상 A&B 호텔', status: 'planned' }] } }; await runtime.save(stored);
  const cards = await runtime.dayContentsPrepare({ id: job.id, dayContents: { productId: '65', scheduleId: '98', days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '1' }] }] }] } });
  assert.match(cards.hotelNotice, /가상 A&B 호텔.*hotels에 넣으세요/);
  const hotels = await runtime.dayContentsPrepare({ id: job.id, dayContents: hotelInput() });
  assert.equal(hotels.hotelNotice, undefined); assert.ok(hotels.hotelMissing[0].missing.includes('주소'));
});
