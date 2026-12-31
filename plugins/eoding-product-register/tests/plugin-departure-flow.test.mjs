import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { ScheduleSessionBrowser } from '../src/schedule-session.mjs';
import { startProductOnlyLauncher, validateProductOnlyLaunchPlan } from '../src/product-only-launcher.mjs';
import { ProductImportPlugin } from '../src/plugin-runtime.mjs';
import { installProductOnlyFixture, productId, scheduleId, contentControls, addUrl, png, pngHash, tenant } from './fixtures/product-only-page.mjs';
import { installPluginDepartureFixture } from './fixtures/plugin-departure-page.mjs';
import { registration } from './fixtures/plugin-plan.mjs';
const sample = JSON.parse(await readFile(new URL('../examples/product.json', import.meta.url)));
const identity = { accountName: 'Fixture Operator', accountKey: 'fixture-account', sessionKey: 'fixture-session' };
async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'plugin-event-')), imagePath = path.join(root, 'fixture.png');
  await writeFile(imagePath, png);
  const product = structuredClone(sample);
  product.departures[0].prices[0] = { ...product.departures[0].prices[0], adult: { currency: 'KRW', amount: 120000 }, child: { currency: 'KRW', amount: 100000 }, infant: { currency: 'KRW', amount: 10000 } };
  product.itinerary[0].meals.dinner = '기내식';
  const mapping = registration({ id: 'image-1', name: 'fixture.png' });
  const plan = { ...mapping, target: { mode: 'NEW' }, product, identity, companyId: tenant.companyId, seasonMode: 'included', departure: { create: true, status: '3' }, source: { rows: product.itinerary.map(day => ({ id: `r${day.day}` })), images: [{ id: 'image-1', name: 'fixture.png', path: imagePath, mimeType: 'image/png', sha256: pngHash, alt: 'test image' }] }, itinerary: product.itinerary.map(day => ({ ...day, sourceRowId: `r${day.day}` })), season: {
    fields: { title: 'Test season', currency_code: 'KRW', adult_base_price: '100000', child_base_price: '80000', infant_base_price: '10000', adult_fuel_price: '20000', child_fuel_price: '20000', infant_fuel_price: '0', min_pax_count: '2', max_pax_count: '10', 'depart-0-depart_date': product.departures[0].startDate, 'depart-0-flight_no': 'WE0531', 'depart-0-depart_time': '10:05', 'depart-0-arrive_time': '12:45', 'depart-0-moving_time': '160', 'arrive-0-depart_date': product.departures[0].endDate, 'arrive-0-flight_no': 'WE0532', 'arrive-0-depart_time': '14:05', 'arrive-0-arrive_time': '17:30', 'arrive-0-moving_time': '205' },
    selectQueries: { 'depart-0-airline': 'A', 'depart-0-depart_cd': 'B', 'depart-0-arrive_cd': 'C', 'arrive-0-airline': 'A', 'arrive-0-depart_cd': 'C', 'arrive-0-arrive_cd': 'B' },
    selects: { departport: '1', 'depart-0-airline': '2', 'depart-0-depart_cd': '3', 'depart-0-arrive_cd': '4', 'arrive-0-airline': '2', 'arrive-0-depart_cd': '4', 'arrive-0-arrive_cd': '3' }, selectLabels: { departport: 'Fixture departure', 'depart-0-airline': 'Fixture Air', 'depart-0-depart_cd': 'ICN', 'depart-0-arrive_cd': 'TPE', 'arrive-0-airline': 'Fixture Air', 'arrive-0-depart_cd': 'TPE', 'arrive-0-arrive_cd': 'ICN' }, selectedDates: [product.departures[0].startDate]
  } };
  if (options.departure === false) delete plan.departure;
  let server, departureServer, review, launcher; const cleanup = [];
  const browser = new ScheduleSessionBrowser({ dataDir: path.join(root, 'erp'), launcher: { async launchPersistentContext(profile, options) {
    const context = await chromium.launchPersistentContext(profile, { ...options, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
    server = await installProductOnlyFixture(context, { product });
    server.state.omitSeasonDuration = fixtureOptions.omitSeasonDuration === true;
    await context.route('https://basecamp.team/tour/master_product/', route => route.fulfill({ contentType: 'text/html', body: '<p>Fixture master list</p>' }));
    departureServer = await installPluginDepartureFixture(context, server.state, fixtureOptions);
    return context;
  } } });
  const fixtureOptions = options;
  t.after(async () => { for (const fn of cleanup) await fn(); await launcher?.close(); await review?.close(); await browser.close(); assert.ok(root.startsWith(path.resolve(os.tmpdir()) + path.sep)); await rm(root, { recursive: true, force: true }); });
  launcher = await startProductOnlyLauncher({ plan, dataDir: path.join(root, 'run'), controls: contentControls, identityReader: async () => identity, budgetMode: 'report', browser: { async open() { const page = await browser.ensurePage(); await page.goto(addUrl); return { page, async close() {} }; } }, preflight: async () => ({ identity, baseline: { recordsTotal: 0, rows: [] }, basic: { status: 'fixture', businessWrites: 0 }, schedule: { status: 'fixture' } }), recheckBaseline: async () => ({ recordsTotal: 0, rows: [] }), verifyUploadedImage: async ({ receipt, source }) => ({ tenantId: tenant.companyId, src: receipt.src, sha256: source.sha256 }) });
  const outcome = launcher.completed.then(result => ({ result }), error => ({ error }));
  review = await chromium.launch({ headless: true }); const page = await review.newPage();
  await page.goto(launcher.url); if (plan.departure) assert.match(await page.textContent('body'), /행사 1건/);
  assert.equal(await page.locator('input[name="scope"]').inputValue(), `basic,display,content,shell,days,season${plan.departure ? ',departure' : ''}`);
  await page.locator('input[name="company"]').fill(product.company.tenant); await page.locator('input[name="account"]').fill(identity.accountName); await page.locator('button[type="submit"]').click({ noWaitAfter: true });
  const result = await outcome;
  return { ...result, server, departureServer, launcher, root, plan, browser, cleanup };
}
test('one approval saves product, season and a single event with full independent price/flight/schedule reads', { timeout: 90000 }, async t => {
  const run = await fixture(t);
  assert.equal(run.error, undefined, run.error?.cause?.cause?.stack ?? run.error?.cause?.stack ?? run.error?.stack);
  assert.equal(run.result.finalCheck.status, 'verified'); assert.equal(run.result.finalCheck.result.departure.eventId, '60001');
  assert.equal(run.departureServer.createPosts, 1); assert.equal(run.server.state.seasons.length, 1);
  assert.equal(run.result.phases.at(-1).name, 'departure');
  await assert.rejects(() => run.launcher.executeApproved(), /consumed|already/);
});
test('event readback rejects changed fuel and never replays creation', { timeout: 90000 }, async t => {
  const run = await fixture(t, { corruptFuel: true });
  assert.ok(run.error); assert.equal(run.departureServer.createPosts, 1);
  assert.equal(run.server.state.seasons.length, 1);
});
test('an already connected event blocks duplicate creation before POST', { timeout: 90000 }, async t => {
  const run = await fixture(t, { duplicate: true });
  assert.ok(run.error); assert.equal(run.departureServer.createPosts, 0);
});

test('resume independently verifies saved content then creates only the missing season and event', { timeout: 120000 }, async t => {
  const first = await fixture(t, { omitSeasonDuration: true });
  assert.ok(first.error); assert.equal(first.server.state.seasons.length, 0);
  const before = first.server.writes.map(item => item.kind);
  assert.deepEqual(before, ['basic-simulated-ui', 'detail', 'upload', 'reference', 'display', 'schedule-shell', 'schedule-day', 'schedule-day']);
  first.server.state.omitSeasonDuration = false;
  const runtime = new ProductImportPlugin({ dataDir: path.join(first.root, 'resume-state'), browser: first.browser, identityReader: async () => ({ companyId: tenant.companyId, identity }), launchOptions: { identityReader: async () => identity, controls: contentControls, verifyUploadedImage: async ({ receipt, source }) => ({ tenantId: tenant.companyId, src: receipt.src, sha256: source.sha256 }) } });
  first.cleanup.push(() => runtime.close());
  const original = await runtime.source({ text: 'Fixture original product source', seasonMode: 'included' });
  const parent = await runtime.load(original.id), bound = validateProductOnlyLaunchPlan(first.plan);
  parent.draft = { product: structuredClone(first.plan.product), registration: Object.fromEntries(['basic', 'display', 'content', 'shell', 'season', 'departure'].map(key => [key, structuredClone(first.plan[key])])) };
  parent.images = bound.source.images; parent.status = 'needs-reconciliation'; await runtime.save(parent);
  await writeFile(path.join(runtime.directory(parent.id), 'approved-plan.json'), JSON.stringify(bound));
  await cp(path.join(first.root, 'run'), path.join(runtime.directory(parent.id), 'run'), { recursive: true });
  const resumed = await runtime.resume({ id: parent.id });
  assert.equal(resumed.status, 'ready-for-review', JSON.stringify(resumed.validation));
  await assert.rejects(() => runtime.resume({ id: parent.id }), /EEXIST/);
  const client = await chromium.launch({ headless: true });
  // A continuation that stops while re-reading wrote nothing, so the same job may be reviewed again.
  first.server.state.seasons.push({ id: '999' });
  const stopped = await runtime.review({ id: resumed.id }), stoppedDone = runtime.active.done, stoppedPage = await client.newPage();
  await stoppedPage.goto(stopped.reviewUrl); await stoppedPage.locator('input[name="company"]').fill(first.plan.product.company.tenant); await stoppedPage.locator('input[name="account"]').fill(identity.accountName); await stoppedPage.locator('button[type="submit"]').click({ noWaitAfter: true });
  await stoppedDone; first.server.state.seasons.pop();
  assert.equal((await runtime.get({ id: resumed.id })).status, 'needs-reconciliation'); assert.deepEqual(first.server.writes.map(item => item.kind), before);
  const evidence = await readFile(path.join(runtime.directory(resumed.id), 'run', 'journal.jsonl'), 'utf8');
  const reopened = await runtime.resume({ id: resumed.id }); assert.equal(reopened.id, resumed.id); assert.equal(reopened.status, 'ready-for-review');
  assert.equal(await readFile(path.join(runtime.directory(resumed.id), 'attempt-1', 'run', 'journal.jsonl'), 'utf8'), evidence);
  const review = await runtime.review({ id: resumed.id }); assert.deepEqual(review.scope, ['season', 'departure']);
  const done = runtime.active.done;
  try {
    const page = await client.newPage(); await page.goto(review.reviewUrl);
    await page.locator('input[name="company"]').fill(first.plan.product.company.tenant); await page.locator('input[name="account"]').fill(identity.accountName); await page.locator('button[type="submit"]').click({ noWaitAfter: true });
    await done;
    const result = await runtime.get({ id: resumed.id });
    assert.equal(result.result?.finalCheck, 'verified', JSON.stringify(result.failure));
    assert.deepEqual(first.server.writes.map(item => item.kind), [...before, 'season', 'departure']);
    assert.equal(first.departureServer.createPosts, 1);
    await assert.rejects(() => runtime.resume({ id: resumed.id }));
    // Once a stage has begun, a stopped continuation is never reopened.
    const finished = await runtime.load(resumed.id); finished.status = 'needs-reconciliation'; await runtime.save(finished);
    await assert.rejects(() => runtime.resume({ id: resumed.id }), /독립 대사/);
  } finally { await client.close(); }
});

test('an event can be added after the season itself was finished by a continuation', { timeout: 120000 }, async t => {
  const first = await fixture(t, { omitSeasonDuration: true, departure: false });
  assert.ok(first.error); first.server.state.omitSeasonDuration = false; const before = first.server.writes.length;
  const runtime = new ProductImportPlugin({ dataDir: path.join(first.root, 'chain-state'), browser: first.browser, identityReader: async () => ({ companyId: tenant.companyId, identity }), launchOptions: { identityReader: async () => identity, controls: contentControls, verifyUploadedImage: async ({ receipt, source }) => ({ tenantId: tenant.companyId, src: receipt.src, sha256: source.sha256 }) } });
  first.cleanup.push(() => runtime.close());
  const { id } = await runtime.source({ text: 'Fixture original product source', seasonMode: 'included' }), parent = await runtime.load(id), bound = validateProductOnlyLaunchPlan(first.plan);
  parent.draft = { product: structuredClone(first.plan.product), registration: Object.fromEntries(['basic', 'display', 'content', 'shell', 'season'].map(key => [key, structuredClone(first.plan[key])])) };
  parent.images = bound.source.images; parent.status = 'needs-reconciliation'; await runtime.save(parent);
  await writeFile(path.join(runtime.directory(id), 'approved-plan.json'), JSON.stringify(bound));
  await cp(path.join(first.root, 'run'), path.join(runtime.directory(id), 'run'), { recursive: true });
  const client = await chromium.launch({ headless: true }); first.cleanup.push(() => client.close());
  const finish = async (job, scope) => {
    const review = await runtime.review({ id: job.id }), done = runtime.active.done, page = await client.newPage(); assert.deepEqual(review.scope, scope);
    await page.goto(review.reviewUrl); await page.locator('input[name="company"]').fill(first.plan.product.company.tenant); await page.locator('input[name="account"]').fill(identity.accountName); await page.locator('button[type="submit"]').click({ noWaitAfter: true });
    await done; const result = await runtime.get({ id: job.id }); assert.equal(result.result?.finalCheck, 'verified', JSON.stringify(result.failure));
  };
  const season = await runtime.resume({ id }); await finish(season, ['season']);
  const departure = { create: true, status: '3' };
  // The earlier run is still pinned: a changed journal blocks the event before any reservation.
  const journal = path.join(runtime.directory(id), 'run', 'journal.jsonl'), kept = await readFile(journal, 'utf8');
  await writeFile(journal, kept.replace('"kind"', '"kind" ')); await assert.rejects(() => runtime.resume({ id: season.id, departure }), /변경됐습니다/); await writeFile(journal, kept);
  const event = await runtime.resume({ id: season.id, departure });
  // The window dies while the event form is opening: nothing was authorized, so the same job reopens once more.
  const target = await runtime.browser.ensurePage(), dead = route => route.abort(); await target.route('**/create_product/**', dead);
  await assert.rejects(() => finish(event, ['departure'])); await target.unroute('**/create_product/**', dead);
  assert.equal(first.departureServer.createPosts, 0); assert.equal((await runtime.resume({ id: event.id })).id, event.id);
  await finish(event, ['departure']);
  assert.deepEqual(first.server.writes.slice(before).map(item => item.kind), ['season', 'departure']); assert.equal(first.departureServer.createPosts, 1);
  await assert.rejects(() => runtime.resume({ id: event.id, departure }), /원래 작업에만/); await assert.rejects(() => runtime.resume({ id: season.id, departure }), /EEXIST/);
});

/** Finishes product+season without an event and hands the run to a runtime as a completed job. */
async function completedJob(t, options = {}) {
  const first = await fixture(t, { ...options, departure: false });
  assert.equal(first.error, undefined, first.error?.stack);
  const runtime = new ProductImportPlugin({ dataDir: path.join(first.root, 'cards-state'), browser: first.browser, identityReader: async () => ({ companyId: tenant.companyId, identity }), launchOptions: { identityReader: async () => identity, controls: contentControls, verifyUploadedImage: async ({ receipt, source }) => ({ tenantId: tenant.companyId, src: receipt.src, sha256: source.sha256 }) } });
  first.cleanup.push(() => runtime.close());
  const { id } = await runtime.source({ text: 'Fixture original product source', seasonMode: 'included' });
  const job = await runtime.load(id), bound = validateProductOnlyLaunchPlan(first.plan);
  job.draft = { product: structuredClone(first.plan.product), registration: Object.fromEntries(['basic', 'display', 'content', 'shell', 'season'].map(key => [key, structuredClone(first.plan[key])])) };
  job.images = bound.source.images; job.status = 'completed';
  job.result = { finalCheck: 'verified', target: { productId: Number(productId), scheduleId: Number(scheduleId) } };
  await runtime.save(job);
  await writeFile(path.join(runtime.directory(id), 'approved-plan.json'), JSON.stringify(bound));
  await cp(path.join(first.root, 'run'), path.join(runtime.directory(id), 'run'), { recursive: true });
  const linkCards = async planned => {
    await runtime.dayContentsPrepare({ id, dayContents: planned ?? { days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '134980' }, { contentId: '134981' }] }] }, { day: 2, cards: [{ type: 'place', title: '시내 관광', contents: [{ contentId: '134982' }] }] }] } });
    const review = await runtime.dayContentsReview({ id });
    await runtime.dayContentsRegister({ id, companyId: review.companyId, accountName: review.accountName, planDigest: review.planDigest, delegation: { explicitUserRequest: true, userInstruction: '일정에 관광지 붙이고 행사도 만들어줘' } });
    await runtime.dayContentsActive?.done;
    const { dayContents } = await runtime.load(id);
    assert.equal(dayContents.status, 'completed', JSON.stringify(dayContents.failure));
  };
  const addEvent = async () => {
    const child = await runtime.resume({ id, departure: { create: true, status: '3' } });
    const review = await runtime.review({ id: child.id }), done = runtime.active.done, client = await chromium.launch({ headless: true });
    try {
      const page = await client.newPage(); await page.goto(review.reviewUrl);
      await page.locator('input[name="company"]').fill(first.plan.product.company.tenant); await page.locator('input[name="account"]').fill(identity.accountName); await page.locator('button[type="submit"]').click({ noWaitAfter: true });
      await done;
    } finally { await client.close(); }
    return { review, job: await runtime.get({ id: child.id }) };
  };
  return { first, runtime, id, linkCards, addEvent };
}
const kinds = first => first.server.writes.map(item => item.kind);

test('content cards linked before the event are copied into it, and only the event is created', { timeout: 120000 }, async t => {
  const { first, runtime, id, linkCards, addEvent } = await completedJob(t);
  await assert.rejects(() => runtime.resume({ id }), /departure만 지정하세요/);
  await linkCards();
  const before = kinds(first); assert.deepEqual(before.slice(-3), ['season', 'day-cards', 'day-cards']);
  const event = await addEvent();
  assert.deepEqual(event.review.scope, ['departure']);
  assert.equal(event.job.result?.finalCheck, 'verified', JSON.stringify(event.job.failure));
  assert.deepEqual(kinds(first), [...before, 'departure']);
  assert.equal(first.departureServer.createPosts, 1);
  const copied = first.departureServer.backend.records.get(event.job.result.departure.eventId).copied;
  assert.deepEqual(copied.contents.map(item => item.contents_id), [134980, 134981, 134982]);
  await assert.rejects(() => runtime.resume({ id, departure: { create: true, status: '3' } }), /EEXIST/);
});
test('an event can be added to a completed product without content cards', { timeout: 120000 }, async t => {
  const { first, addEvent } = await completedJob(t);
  const event = await addEvent();
  assert.equal(event.job.result?.finalCheck, 'verified', JSON.stringify(event.job.failure));
  assert.equal(first.departureServer.createPosts, 1);
});
test('an event whose copied card differs from the product is never reported as verified', { timeout: 120000 }, async t => {
  const { first, linkCards, addEvent } = await completedJob(t, { copyCards: cards => { if (cards.length) cards[0].contents[1].contentsId = 999; return cards; } });
  await linkCards();
  const event = await addEvent();
  assert.equal(first.departureServer.createPosts, 1);
  assert.notEqual(event.job.result?.finalCheck, 'verified'); assert.doesNotMatch(event.job.status, /^completed/);
});
test('a card changed in ERP after linking blocks the event before any write', { timeout: 120000 }, async t => {
  const { first, linkCards, addEvent } = await completedJob(t);
  await linkCards();
  first.server.state.cards[0].contents[0].contentsId = 999;
  const event = await addEvent();
  assert.equal(first.departureServer.createPosts, 0);
  assert.doesNotMatch(event.job.status, /^completed/);
});
test('an unrecorded extra card blocks the event before any write', { timeout: 120000 }, async t => {
  const { first, linkCards, addEvent } = await completedJob(t);
  await linkCards();
  first.server.state.cards.push({ ...structuredClone(first.server.state.cards[0]), id: 5000, step: 9 });
  const event = await addEvent();
  assert.equal(first.departureServer.createPosts, 0);
  assert.doesNotMatch(event.job.status, /^completed/);
});
test('unfinished cards block the event without consuming its single continuation', { timeout: 120000 }, async t => {
  const { runtime, id } = await completedJob(t), departure = { create: true, status: '3' };
  await runtime.dayContentsPrepare({ id, dayContents: { days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }] }] } });
  await assert.rejects(() => runtime.resume({ id, departure }), /카드를 먼저 완료/);
  await assert.rejects(() => runtime.resume({ id, departure: { create: true, status: '9' } }), /카드를 먼저 완료/);
  const job = await runtime.load(id); delete job.dayContents; await runtime.save(job);
  await assert.rejects(() => runtime.resume({ id, departure: { create: true, status: '9' } }));
  assert.equal((await runtime.resume({ id, departure })).status, 'ready-for-review');
});

const withHotels = () => ({ contents: [{ type: 'hotel', key: 'new-hotel', name: '가상 A&B 호텔', nameEn: 'A&B Hotel', cityLabel: '가상도시(TST)', description: '소개\n가상 호텔입니다.\n\n객실\nTV, 금고', star: 4.5, address: '1 Fixture St', tel: '61-2-000', homepage: 'https://hotel.example/', checkIn: '14:00', checkOut: '11:00', facilities: ['와이파이', '세탁소'], roomItems: ['TV', '금고'], images: ['image-1'] }, { type: 'hotel', key: 'other-hotel', name: '다른 가상 호텔', cityLabel: '가상도시(TST)', description: '소개', star: 4 }], days: [{ day: 1, cards: [{ type: 'place', contents: [{ contentId: '134980' }] }], hotels: ['new-hotel', 'other-hotel'] }] });

test('planned hotels are created, linked before the event and proven in its copied itinerary', { timeout: 120000 }, async t => {
  const { first, runtime, id, linkCards, addEvent } = await completedJob(t);
  await linkCards(withHotels());
  const before = kinds(first); assert.deepEqual(before.slice(-6), ['season', 'upload', 'hotel', 'hotel', 'day-cards', 'day-hotels']);
  assert.deepEqual((await runtime.load(id)).dayContents.result.days[0].hotels.contentIds, ['50001', '50002']);
  const event = await addEvent();
  assert.equal(event.job.result?.finalCheck, 'verified', JSON.stringify(event.job.failure));
  assert.deepEqual(kinds(first), [...before, 'departure']);
  const { copied } = first.departureServer.backend.records.get(event.job.result.departure.eventId);
  assert.deepEqual(copied.contents.map(item => [item.contents_id, item.confirm]), [[134980, 0], [50001, 0], [50002, 0]]);
});
test('an event that did not receive the planned hotels is reported clearly and never as verified', { timeout: 120000 }, async t => {
  const { first, linkCards, addEvent } = await completedJob(t, { copyCards: cards => cards.filter(card => card.typeId !== 2) });
  await linkCards(withHotels());
  const event = await addEvent();
  assert.equal(first.departureServer.createPosts, 1);
  assert.notEqual(event.job.result?.finalCheck, 'verified'); assert.doesNotMatch(event.job.status, /^completed/);
  assert.match(event.job.failure.message, /호텔이 상품 일정과 다릅니다\(행사 일정의 호텔: 없음\)/);
});
test('a hotel confirmed or added in ERP after linking blocks the event before any write', { timeout: 120000 }, async t => {
  const { first, linkCards, addEvent } = await completedJob(t);
  await linkCards(withHotels());
  first.server.state.cards.find(card => card.typeId === 2).contents[0].confirm = 1;
  const event = await addEvent();
  assert.equal(first.departureServer.createPosts, 0); assert.doesNotMatch(event.job.status, /^completed/);
});
