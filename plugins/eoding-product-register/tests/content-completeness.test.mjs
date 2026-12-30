import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { photoCandidates, packageCompleteness, contentPhotoQuestions, contentTextQuestions, fitCompleteness, validateOmissions } from '../src/content-completeness.mjs';
import { shrinkImage, imageMime } from '../src/plugin-image.mjs';
import { readSource } from '../src/source.mjs';
import { ProductImportPlugin } from '../src/plugin-runtime.mjs';
import { png } from './fixtures/product-only-page.mjs';

const photo = (n, more = {}) => ({ url: `https://img.example.com/${n}.jpg`, alt: '사진 ' + n, width: 640, height: 480, ...more });
const source = (images, text = '짧은 원문') => ({ kind: 'url', evidence: { text, images } });
const registration = (more = {}) => ({ display: { fields: { short_description: '한 문장 소개', product_description: '다'.repeat(150) }, images: [{}, {}, {}] }, content: { elements: [{ type: '1', text: '가'.repeat(500) }] }, ...more });
const collected = count => Array.from({ length: count }, (_, n) => ({ sourceUrl: `https://img.example.com/${n}.jpg` }));

test('photo candidates ignore icons, logos, reviews, linked products and duplicates', () => {
  const images = [photo(1), photo(1), photo(2, { width: 0, height: 0 }), photo(3, { width: 120 }), photo(4, { linked: true }), photo(5, { section: '4.2 · 후기 48개' }), photo(6, { url: 'https://x.example.com/logo/air/AK.png' })];
  assert.deepEqual(photoCandidates(source(images)).map(image => image.alt), ['사진 1', '사진 2']);
  assert.equal(photoCandidates({ kind: 'text', evidence: { text: 'x' } }).length, 0);
  assert.equal(photoCandidates({ evidence: {}, supplements: [{ text: 'x', images: [{ url: 'https://a.example.com/a.jpg', alt: 'a' }] }] }).length, 1);
});

test('package stops when photos, gallery, one-line or detail text are dropped', () => {
  const full = source(Array.from({ length: 24 }, (_, n) => photo(n)), '나'.repeat(4000));
  assert.deepEqual(packageCompleteness({ source: full, images: collected(10), registration: registration(), omissions: validateOmissions([{ item: 'sections', reason: '나눌 섹션이 없는 원문' }]) }), []);
  const bad = packageCompleteness({ source: full, images: collected(1), registration: { display: { fields: { badge1: 'x' }, images: [] }, content: { elements: [{ type: '1', text: '짧음' }] } } });
  assert.deepEqual(bad.map(item => item.field), ['images', 'registration.display.fields.short_description', 'registration.display.fields.product_description', 'registration.display.images', 'registration.content.elements', 'sourceSections']);
  assert.match(bad[0].message, /24장 있는데 1장만/); assert.ok(!bad[0].message.includes('사진 0 ')); assert.match(bad[0].message, /사진 1 /);
  const omissions = validateOmissions(['photos', 'gallery', 'detail', 'sections', 'intro'].map(item => ({ item, reason: '원문 사진이 모두 광고입니다' })));
  assert.deepEqual(packageCompleteness({ source: full, images: collected(1), registration: { display: { fields: { short_description: 'x' }, images: [] } }, omissions }), []);
  // Every photo was tried; duplicates or unreadable ones must not block forever.
  const few = source([photo(0), photo(1), photo(2)]), one = registration({ display: { fields: { short_description: 'x' }, images: [{}] } });
  assert.equal(packageCompleteness({ source: few, images: collected(1), registration: one }).length, 1);
  assert.deepEqual(packageCompleteness({ source: few, images: collected(1), registration: one, requested: [0, 1, 2].map(n => photo(n).url) }), []);
  assert.deepEqual(packageCompleteness({ source: source([photo(0)]), images: collected(1), registration: registration({ display: { fields: { short_description: 'x' }, images: [{}] } }) }), []);
});

test('new cards must carry the source photo with the same name', () => {
  const src = source([photo(1, { alt: '아일랜드 호핑투어' }), photo(2, { alt: '플로팅선셋 반딧불투어' }), photo(3, { alt: '', section: '사바 주청사' })]);
  const item = (key, name, images = []) => ({ key, name, images });
  assert.deepEqual(contentPhotoQuestions({ source: src, items: [item('hop', '아일랜드 호핑투어'), item('fly', '플로팅선셋 반딧불투어(선택)'), item('saba', '사바주청사'), item('none', '이마고 쇼핑몰'), item('ok', '아일랜드 호핑투어', ['image-1'])] }).map(q => q.field), ['contents.hop.images', 'contents.fly.images', 'contents.saba.images']);
  const omissions = validateOmissions([{ item: 'photo:hop', reason: '업체 광고 이미지입니다' }]);
  assert.deepEqual(contentPhotoQuestions({ source: src, items: [item('hop', '아일랜드 호핑투어')], omissions }), []);
  assert.equal(fitCompleteness({ source: src, images: [], places: [item('hop', '아일랜드 호핑투어')] }).length, 2);
});

test('a thin product description stops only a real product page', () => {
  const ask = (product_description, text, omissions) => packageCompleteness({ source: source([], text), registration: registration({ display: { fields: { short_description: '소개', product_description }, images: [] } }), omissions: [{ item: 'sections', reason: 'x' }, ...(omissions ?? [])] }).map(item => item.field);
  const field = ['registration.display.fields.product_description'];
  for (const thin of [undefined, '  ', '가'.repeat(149)]) assert.deepEqual(ask(thin, '나'.repeat(2000)), field);
  assert.deepEqual(ask('가'.repeat(150), '나'.repeat(2000)), []); assert.deepEqual(ask('짧음', '나'.repeat(1999)), []);
  assert.deepEqual(ask('짧음', '나'.repeat(2000), validateOmissions([{ item: 'intro', reason: '원문에 소개가 없습니다' }])), []);
});

test('shopping visits need their shopping centers', () => {
  const ask = (detail, omissions) => packageCompleteness({ source: source([]), registration: registration({ display: { fields: { short_description: '소개' }, images: [] }, content: { elements: [], detail } }), omissions }).map(item => item.field);
  assert.deepEqual(ask({ shoppingCount: '3' }), ['registration.content.detail.shopping']); assert.deepEqual(ask({ shoppingCount: '3', shopping: [] }), ['registration.content.detail.shopping']);
  for (const detail of [{ shoppingCount: '0' }, {}, { shoppingCount: '3', shopping: [{ name: '면세점' }] }]) assert.deepEqual(ask(detail), []);
  assert.deepEqual(ask({ shoppingCount: '3' }, validateOmissions([{ item: 'shopping', reason: '원문 탭을 모두 열었지만 이름이 없음' }])), []);
});

test('a card text must keep what the source says under the same name', () => {
  const long = '산 중턱에 있는 전망대로 세 봉우리와 넓은 계곡을 볼 수 있습니다. '.repeat(3).trim();
  const text = ['둘째 날', '전망대, 폭포, 마을 ...', '전망대', '상세보기', 'View Point', long, '폭포', '상세보기', '짧은 글', '마을', '상세보기', long.repeat(4), '중식 (현지식)', long].join('\n\n');
  const item = (key, name, description) => ({ key, name, description }), ask = (items, more = {}) => contentTextQuestions({ source: { evidence: { text } }, items, ...more });
  const thin = ask([item('view', '전망대', '전망대입니다.'), item('fall', '폭포', '폭포입니다.'), item('none', '없는 곳', '짧음'), item('town', '마을', '가'.repeat(200))]);
  assert.deepEqual(thin.map(q => q.field), ['contents.view.description']); assert.ok(thin[0].message.includes(`원문에는 ${long.length}자`));
  assert.deepEqual(ask([item('view', '전망대', '가'.repeat(Math.round(long.length * 0.7)))]), []);
  assert.equal(ask([item('town', '마을', '가'.repeat(199))]).length, 1);
  assert.deepEqual(ask([item('view', '전망대', '짧음')], { omissions: validateOmissions([{ item: 'text:view', reason: '광고 문구뿐입니다' }]) }), []);
  const sheet = { evidence: { worksheets: [{ pages: [{ rows: [{ cells: [{ value: '전망대' }, { value: long }] }] }] }] } };
  assert.equal(contentTextQuestions({ source: sheet, items: [item('view', '전망대', '짧음')] }).length, 1);
  assert.deepEqual(fitCompleteness({ source: { evidence: { text } }, places: [{ ...item('view', '전망대', '짧음'), images: [] }] }).map(q => q.field), ['contents.view.description']);
});

test('omissions need a known item and a real reason', () => {
  assert.deepEqual(validateOmissions(undefined), []);
  for (const bad of [{}, [{ item: 'short_description', reason: '이유가 있습니다' }], [{ item: 'photos', reason: '없음' }], [{ item: 'photos', reason: '충분한 이유입니다', extra: 1 }], [1, 2].map(() => ({ item: 'photos', reason: '충분한 이유입니다' }))]) assert.throws(() => validateOmissions(bad), /omissions/);
});

test('an over-limit photo is shrunk below 2MB and photos can be added for cards after the product is saved', async t => {
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await browser.newPage();
  const big = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1500; c.height = 1000; const x = c.getContext('2d'), d = x.createImageData(1500, 1000); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, Math.min(i + 65536, d.data.length))); x.putImageData(d, 0, 0); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  assert.ok(big.length > 2_000_000);
  const small = await shrinkImage(big, 'image/png');
  assert.ok(small.bytes.length <= 2_000_000); assert.equal(imageMime(small.bytes), 'image/jpeg');

  const root = await mkdtemp(path.join(os.tmpdir(), 'eoding-photos-'));
  const runtime = new ProductImportPlugin({ dataDir: root, browser: { close: async () => {} }, readers: { readImage: async url => url.endsWith('big') ? { bytes: big, mimeType: 'image/png', sourceUrl: url } : { bytes: png, mimeType: 'image/png', sourceUrl: url } } });
  t.after(async () => { await runtime.close?.().catch(() => {}); await rm(root, { recursive: true, force: true }); });
  const { id } = await runtime.source({ text: '원문', seasonMode: 'excluded' });
  assert.equal((await runtime.images({ id, images: [{ url: 'https://example.com/big', alt: '큰 사진' }] })).images[0].mimeType, 'image/jpeg');
  const job = await runtime.load(id); job.status = 'completed'; job.result = { finalCheck: 'verified', target: { productId: 1, scheduleId: 2 } }; await runtime.save(job);
  const added = await runtime.images({ id, images: [{ url: 'https://example.com/card', alt: '호핑투어' }] });
  assert.equal(added.totalImages, 2);
  const after = await runtime.load(id);
  assert.equal(after.status, 'completed'); assert.equal(after.images.length, 1); assert.equal(after.contentImages.length, 1);
  const prepared = await runtime.dayContentsPrepare({ id, dayContents: { contents: [{ type: 'place', key: 'hop', name: '호핑투어', cityLabel: '코타키나발루(BKI)', description: '섬 투어', images: [added.images[0].id] }], days: [{ day: 2, cards: [{ type: 'place', contents: ['hop'] }] }] } });
  assert.deepEqual(prepared.withoutPhotos, []);
});

test('the reader scrolls to lazy photos and records their heading and outgoing links', async t => {
  const launch = chromium.launch.bind(chromium);
  const html = `<meta charset="utf-8"><title>x</title><main><h2>일정표</h2><p>${'본문 '.repeat(50)}</p><div style="height:6000px"></div><section><h3>아일랜드 호핑투어</h3><div><img id="lazy" alt="" width="640" height="480"></div></section><section><h3>추천</h3><a href="https://93.184.216.34/other"><img src="https://93.184.216.34/ad.png" alt="다른 상품" width="640" height="480"></a></section><img data-src="https://93.184.216.34/attr.png" alt="속성" width="640" height="480"></main><script>new IntersectionObserver((entries,o)=>{if(entries[0].isIntersecting){lazy.src='https://93.184.216.34/lazy.png';o.disconnect();}}).observe(lazy)</script>`;
  t.mock.method(chromium, 'launch', async options => {
    const browser = await launch(options), newContext = browser.newContext.bind(browser);
    browser.newContext = async contextOptions => {
      const context = await newContext(contextOptions), route = context.route.bind(context);
      context.route = (pattern, handler) => route(pattern, real => handler({ request: () => real.request(), abort: reason => real.abort(reason),
        fetch: async () => ({ image: real.request().url().endsWith('.png'), status: () => 200, headers: () => ({ 'content-type': real.request().url().endsWith('.png') ? 'image/svg+xml' : 'text/html' }) }),
        fulfill: options => options.response ? real.fulfill({ status: 200, headers: options.headers, body: options.response.image ? '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"/>' : html }) : real.fulfill(options) }));
      return context;
    };
    return browser;
  });
  const { images } = await readSource('https://93.184.216.34/', { timeoutMs: 20000 });
  const by = name => images.find(image => image.url.endsWith(name));
  assert.equal(by('lazy.png')?.section, '아일랜드 호핑투어');
  assert.equal(by('ad.png')?.linked, true); assert.ok(by('attr.png'));
});

test('a page the collector cannot open keeps a URL job and asks for its photos', async t => {
  const inputDir = await mkdtemp(path.join(os.tmpdir(), 'unreadable-')); t.after(() => rm(inputDir, { recursive: true, force: true }));
  const make = message => new ProductImportPlugin({ dataDir: path.join(inputDir, 'data-' + message.length), inputDir, readers: { readSource: async () => { throw new Error(message); } } });
  const blocked = make('page.goto: Timeout 30000ms exceeded.\nCall log'), url = 'https://example.com/p/1';
  const job = await blocked.source({ url, seasonMode: 'excluded' });
  assert.equal(job.source.evidence.status, 'unreadable'); assert.equal(job.sourceQuality.needsBrowserRead, true);
  const registration = { display: { fields: { short_description: '한줄' }, images: [] } };
  assert.match(packageCompleteness({ source: job.source, registration })[0].message, /source_supplement/);
  assert.deepEqual(packageCompleteness({ source: job.source, registration, omissions: [{ item: 'photos', reason: '원문에 사진 없음' }] }), []);
  const filled = await blocked.supplement({ id: job.id, url, text: '1일차 일정', sections: ['1일차'], images: [{ url: 'https://example.com/a.jpg', alt: '호핑투어' }] });
  assert.match(packageCompleteness({ source: filled.source, registration })[0].message, /1장 있는데 0장/);
  await assert.rejects(() => make('Source host is private').source({ url, seasonMode: 'excluded' }), /private/);
  await assert.rejects(() => make('Source returned HTTP 404').source({ url, seasonMode: 'excluded' }), /404/);
});
