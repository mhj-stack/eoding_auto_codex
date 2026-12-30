import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { packageCompleteness, packageNotices, validateOmissions, validateSourceSections } from '../src/content-completeness.mjs';
import { expectedDetail, expectedReference } from '../src/product-content-native.mjs';
import { createProductOnlyMediaAdapter } from '../src/product-only-media.mjs';
import { readNativeProductContent } from '../src/product-content-final-read.mjs';
import { renderProductOnlyReview, scopeFor } from '../src/product-only-review.mjs';
import { ProductImportPlugin } from '../src/plugin-runtime.mjs';
import { png } from './fixtures/product-only-page.mjs';
import { normalized, registration as draftRegistration } from './fixtures/plugin-plan.mjs';

const blankReference = [{ type: '15', etc2: '[]', image_group: [], image_append_yn: 'N', sort: 0 }];
const shas = ['a', 'b', 'c', 'd'].map(value => value.repeat(64));
const uploads = shas.map((_, n) => ({ id: String(90 + n), src: 'x' }));
const row = (detail, font_color = '0', bold_flag = '0') => ({ detail, font_color, bold_flag });
const group = (group_id, ...ids) => ({ group_id, image_list: ids.map(image_id => ({ image_id, image_url: '' })) });

test('old rows still produce one trailing photo group, byte for byte', () => {
  const [out] = expectedReference(blankReference, { elements: [{ type: '3', text: '제목' }, { type: '1', text: '본문\n둘째 줄' }], images: shas.map(sha256 => ({ sha256 })) }, uploads);
  assert.equal(out.etc2, JSON.stringify([{ type: 3, contents: '제목' }, { type: 1, contents: [row('본문\n둘째 줄')] }, { type: 4, contents: 1 }]));
  assert.deepEqual(out.image_group, [group(1, '90', '91', '92', '93')]); assert.equal(out.image_append_yn, 'Y');
  assert.deepEqual(expectedReference(blankReference, { elements: [], images: [] }), blankReference);
});

test('headings, colored rows, lists and photo groups keep their positions; unplaced photos trail', () => {
  const elements = [{ images: [shas[2]] }, { heading: '상품 POINT' }, { text: [{ text: '휴양', bold: true, color: 'blue' }, '설명'] }, { list: ['4성급', { text: '주의', color: 'red' }, { text: '강조', color: 'yellow' }] }, { images: [shas[0], shas[1]] }];
  const [out] = expectedReference(blankReference, { elements, images: shas.map(sha256 => ({ sha256 })) }, uploads);
  assert.deepEqual(JSON.parse(out.etc2), [{ type: 4, contents: 1 }, { type: 3, contents: '상품 POINT' }, { type: 1, contents: [row('휴양', '2', '1'), row('설명')] }, { type: 2, contents: [row('4성급'), row('주의', '1'), row('강조', '3')] }, { type: 4, contents: 2 }, { type: 4, contents: 3 }]);
  assert.deepEqual(out.image_group, [group(1, '92'), group(2, '90', '91'), group(3, '93')]);
  for (const bad of [{ images: ['nope'] }, { images: [shas[0], shas[0]] }, { list: [] }, { list: ['두\n줄'] }, { text: [{ text: 'x', color: 'green' }] }, { heading: 'x', list: ['y'] }, { type: '2', text: 'x' }]) assert.throws(() => expectedReference(blankReference, { elements: [bad], images: shas.map(sha256 => ({ sha256 })) }, uploads));
});

test('local guide changes only section 10 etc2', () => {
  const before = { ...Object.fromEntries([1, 2, 3, 4, 8].map(n => [n, { etc: '[]', etc2: '', etc5: '0' }])), 10: { etc_flag: 1, etc: '', etc2: '', etc3: '' } };
  const detail = { include: [], exclude: [], information: [], mainPoints: [], shoppingCount: '0' };
  assert.deepEqual(expectedDetail(before, detail), before); assert.deepEqual(expectedDetail(before, { ...detail, localGuide: false }), before);
  assert.deepEqual(expectedDetail(before, { ...detail, localGuide: true }), { ...before, 10: { ...before[10], etc2: '0' } });
  assert.throws(() => expectedDetail({ ...before, 10: { etc2: '1' } }, { ...detail, localGuide: true }), /guide/);
});

const photo = n => ({ url: `https://img.example.com/${n}.jpg`, alt: '사진 ' + n, width: 640, height: 480 });
const images = count => Array.from({ length: count }, (_, n) => ({ id: 'image-' + n, sourceUrl: photo(n).url }));
const check = ({ text = '짧은 원문', count = 0, elements = [], detail = {}, ...more }) => packageCompleteness({ source: { evidence: { text, images: Array.from({ length: count }, (_, n) => photo(n)) } }, images: images(count), registration: { display: { fields: { short_description: '소개' }, images: [{}, {}, {}] }, content: { elements, detail } }, ...more });
const omit = item => validateOmissions([{ item, reason: '원문에서 확인한 이유' }]);

test('a product-point section must reach the detail blocks', () => {
  for (const title of ['상품 POINT', '★상품 핵심 포인트★', '핵심포인트', '특장점', '상품특징', '여행 특징', 'TOUR POINT', '상품 포인트 01', '1. 상품 POINT', '[상품 POINT] 노쇼핑']) assert.match(check({ text: `소개\n${title}\n내용` })[0].message, /상세설명에 내용이 없습니다/, title);
  for (const text of ['상품 포인트 적립 안내\n내용', '이 상품의 핵심 포인트는 휴양입니다', '포인트']) assert.deepEqual(check({ text }), [], text);
  const text = '상품 POINT\n내용';
  assert.deepEqual(check({ text, elements: [{ heading: '상품 POINT' }, { list: ['노쇼핑'] }] }), []);
  assert.deepEqual(check({ text, elements: [{ type: '3', text: '상품 포인트' }, { type: '1', text: '노쇼핑' }] }), []);
  for (const rest of [[], [{ images: ['image-0'] }], [{ heading: '예약 방법' }, { list: ['전화'] }], [{ images: ['image-0'] }, { heading: '호텔' }, { list: ['4성급'] }]]) assert.equal(check({ text, count: 1, elements: [{ heading: '상품 POINT' }, ...rest] }).length, 1);
  const nested = [{ heading: '상품 POINT' }, { heading: '노쇼핑' }, { list: ['쇼핑 없음'] }];
  assert.deepEqual(check({ text, elements: nested }), []);
  assert.equal(check({ text, elements: nested, sourceSections: [{ title: '상품 POINT', target: '상세설명' }, { title: '노쇼핑', target: '혜택' }] }).length, 1);
  assert.deepEqual(check({ text, count: 1, elements: [{ heading: '상품 POINT' }, { images: ['image-0'] }, { list: ['노쇼핑'] }] }), []);
  assert.deepEqual(check({ text, omissions: omit('point') }), []);
  assert.match(check({ sourceSections: [{ title: '상품 POINT', target: '혜택' }], elements: [{ heading: '상품 POINT' }, { list: ['노쇼핑'] }] })[0].message, /상세설명이어야/);
});

test('recognised source sections must be classified and exclusions need a reason', () => {
  const text = '예약 방법\n전화\n예약 시 유의사항\n취소\n골프 전용 이벤트\n쿠폰';
  assert.match(check({ text })[0].message, /예약 방법 \/ 예약 시 유의사항 \/ 골프 전용 이벤트/);
  const sourceSections = validateSourceSections([{ title: '예약 방법', target: '참고사항' }, { title: '[예약 시 유의사항]', target: '참고사항' }, { title: '골프 전용 이벤트', target: '제외', reason: '원문 회사 전용 쿠폰' }]);
  assert.deepEqual(check({ text, sourceSections }), []);
  assert.match(check({ text, sourceSections: sourceSections.slice(0, 2) })[0].message, /섹션: 골프 전용 이벤트\./);
  assert.deepEqual(check({ text, omissions: omit('sections') }), []);
  // Titles must match exactly: neither 포함 사항 nor another event covers these.
  assert.match(check({ text: '포함 사항\n불포함 사항', sourceSections: [{ title: '포함 사항', target: '포함/불포함' }] })[0].message, /빠진 섹션: 불포함 사항\./);
  assert.match(check({ text: '골프 이벤트\n봄 이벤트', sourceSections: [{ title: '1. 골프 이벤트', target: '혜택' }, { title: '이벤트', target: '혜택' }] })[0].message, /빠진 섹션: 봄 이벤트\./);
  // A substantial source always needs a classification, even without a known title.
  assert.deepEqual(check({ text: '가'.repeat(999) }), []);
  assert.equal(check({ text: '가'.repeat(1000) })[0].field, 'sourceSections');
  assert.deepEqual(check({ text: '가'.repeat(1000), sourceSections: [{ title: '소개', target: '상세설명' }] }), []);
  for (const bad of [{}, [{ title: 'x', target: '기타' }], [{ title: 'x', target: '제외' }], [{ title: '', target: '옵션' }], [{ title: 'x', target: '옵션', extra: 1 }]]) assert.throws(() => validateSourceSections(bad), /sourceSections/);
});

test('photos dumped at the end or more than three in a row are questioned', () => {
  const headed = [{ type: '3', text: '호텔' }, { type: '1', text: '설명' }, { type: '3', text: '관광' }, { type: '1', text: '설명' }];
  assert.match(check({ count: 5, elements: headed })[0].message, /한꺼번에/);
  assert.deepEqual(check({ count: 5, elements: headed, omissions: omit('layout') }), []);
  assert.deepEqual(check({ count: 5, elements: headed.slice(0, 2) }), []);
  // Pasted text and Excel sources list no photo candidates; the pile-up is the same.
  assert.match(packageCompleteness({ source: { evidence: { text: 'x' } }, images: images(5), registration: { display: { fields: { short_description: 'x' }, images: [{}] }, content: { elements: headed } } })[0].message, /한꺼번에/);
  const excludeImages = [1, 2, 3, 4].map(n => ({ id: 'image-' + n, reason: '앞 사진과 거의 같음' }));
  assert.deepEqual(check({ count: 5, elements: headed, excludeImages }), []);
  const ids = images(5).map(image => image.id), placed = (...groups) => groups.flatMap((list, n) => [{ heading: '구간 ' + n }, { images: list }]);
  assert.deepEqual(check({ count: 5, elements: placed(ids.slice(0, 3), ids.slice(3)) }), []);
  assert.match(check({ count: 5, elements: placed(ids.slice(0, 4), ids.slice(4)) })[0].message, /4장 연달아/);
  assert.match(check({ count: 5, elements: placed(ids.slice(0, 2)) })[0].message, /5장 연달아.*image-2, image-3, image-4/);
});

test('a guide statement must match the guide field, and a tour leader is a manual notice', () => {
  assert.match(check({ text: '현지가이드 있음' })[0].message, /비어 있습니다/);
  assert.match(check({ text: '가이드: 없음', detail: { localGuide: true } })[0].message, /다릅니다/);
  assert.match(check({ text: '가이드 동행 없음', detail: { localGuide: true } })[0].message, /다릅니다/);
  for (const [text, localGuide] of [['현지가이드 있음', true], ['가이드 미동행', false]]) assert.deepEqual(check({ text, detail: { localGuide } }), []);
  for (const text of ['가이드 경비 $50 불포함', '오디오 가이드 있음', '전문 가이드\n불포함 사항', '가이드 동행 시 추가 요금', '가이드 경비 없음', '가이드 팁 없음', '가이드가 동행하지 않는 자유일정입니다']) assert.deepEqual(check({ text }), [], text);
  for (const text of ['가이드&기사 경비 없음', '가이드/기사 경비 있음', '가이드 동행 비용 별도', '* 8명 미만 시, 가이드가 동행하지 않습니다.', '가이드 미동행(8명 미만 시)', '8명 미만일 경우,\n가이드 없음', '3일차 자유일정, 가이드 미동행', '현지 투어매니저 경비 없음', '미선택 시 현지 투어매니저 동행 : 미동행', '선택관광 미참여 시 가이드 미동행', '인솔 투어매니저가 동행합니다']) assert.deepEqual(check({ text }), [], text);
  for (const text of ['전 일정 가이드 동행, 3일차 자유시간', '노팁 노옵션 가이드 동행', '노팁 가이드 동행', '가이드 동행, 가이드 팁 없음', '가이드 동행\n8명 미만 시, 가이드가 동행하지 않습니다', '현지 투어매니저\n도착 시 투어매니저와 미팅합니다', '공항에서 가이드 미팅 후 이동']) { assert.deepEqual(check({ text, detail: { localGuide: true } }), [], text); assert.match(check({ text })[0]?.message ?? '', /비어 있습니다/, text); }
  for (const text of ['현지 투어매니저 동행 : 미동행', '투어매니저가 동행하지 않습니다']) assert.deepEqual([check({ text, detail: { localGuide: false } }), check({ text }).length], [[], 1], text);
  const both = '현지가이드 있음\n일부 구간 가이드 없음';
  assert.match(check({ text: both })[0].message, /모두 있습니다.*omissions에 guide/);
  for (const localGuide of [true, false]) assert.deepEqual(check({ text: both, detail: { localGuide } }), []);
  assert.deepEqual(check({ text: '현지가이드 있음', omissions: omit('guide') }), []);
  const notice = (text, tourLeader) => packageNotices({ source: { evidence: { text } }, registration: { content: { detail: { tourLeader } } } });
  assert.match(notice('x', true)[0], /직접 체크/); assert.equal(notice('인솔자 있음').length, 1); assert.deepEqual(notice('인솔자 없음'), []);
  assert.equal(notice('전 일정 인솔자 동행, 자유시간 보장').length, 1); assert.equal(notice('인솔 투어매니저 동행').length, 1);
  for (const text of ['인솔 투어매니저\n인솔 투어매니저가 동행하지 않습니다', '현지 투어매니저 있음', '15명 이상 시 인솔자 동행']) assert.deepEqual(notice(text), [], text);
  assert.deepEqual(notice('인솔자 있음', false), []);
});

test('workbook cells are checked like page text', () => {
  const sheet = rows => ({ evidence: { worksheets: [{ pages: [{ rows: rows.map(cells => ({ cells: cells.map(value => ({ value })) })) }] }] } });
  const ask = (rows, detail = {}) => packageCompleteness({ source: sheet(rows), registration: { display: { fields: { short_description: 'x' } }, content: { elements: [], detail } } }).map(item => item.field);
  assert.deepEqual(ask([['상품 POINT', '노쇼핑'], ['포함 사항', '항공']]), ['sourceSections', 'registration.content.elements']);
  assert.deepEqual(ask([['현지가이드', '있음'], ['성인 요금', 500000]]), ['registration.content.detail.localGuide']);
  assert.deepEqual(ask([['현지가이드', '있음']], { localGuide: true }), []);
  assert.deepEqual(ask([['가'.repeat(2000)]]), ['registration.display.fields.product_description', 'registration.content.elements', 'sourceSections']);
  const cached = { evidence: { worksheets: [{ pages: [{ rows: [{ cells: [{ value: null, cachedValue: '상품 특징' }] }] }] }] } };
  assert.equal(packageCompleteness({ source: cached, registration: { display: { fields: { short_description: 'x' } } } }).length, 1);
});

test('excluded photos leave the plan, need a reason, cannot be used elsewhere and are shown with every decision', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'eoding-exclude-'));
  const runtime = new ProductImportPlugin({ dataDir: root, browser: { close: async () => {} } });
  t.after(async () => { await runtime.close?.().catch(() => {}); await rm(root, { recursive: true, force: true }); });
  let n = 0;
  runtime.captureImage = async ({ alt }) => { const bytes = Buffer.concat([png, Buffer.alloc(n++)]); return { bytes, mimeType: 'image/png', sha256: createHash('sha256').update(bytes).digest('hex'), alt }; };
  const job = await runtime.source({ text: '짧은 원문', seasonMode: 'excluded' }), photos = [];
  for (const alt of ['대표', '중복 <사진>', '세번째']) photos.push(await runtime.image({ id: job.id, url: `https://example.com/${n}.png`, alt }));
  const [main, twin, third] = photos, product = normalized(job), registration = { ...draftRegistration(main) }, reason = '앞 사진과 거의 같음';
  registration.display.sourceMode = 'reference-subset';
  const prepare = (more, change = value => value) => runtime.prepare({ id: job.id, product, registration: change(structuredClone(registration)), ...more });

  const plain = await prepare({}); assert.equal(plain.status, 'ready-for-review', JSON.stringify(plain.validation));
  const before = runtime.assemble(await runtime.load(job.id));
  assert.equal(Object.hasOwn(before, 'analysis'), false); assert.equal(before.source.images.length, 3);
  // A job saved before 0.6.4 has none of these fields and still assembles to the same digest.
  const { sourceSections, excludeImages, omissions, ...old } = await runtime.load(job.id);
  assert.equal(runtime.assemble(old).approvalBinding.planDigest, before.approvalBinding.planDigest);

  const ready = await prepare({ excludeImages: [{ id: twin.id, reason }], sourceSections: [{ title: '적립 <쿠폰>', target: '제외', reason: '원문 회사 전용' }, { title: '소개', target: '상세설명' }], omissions: [{ item: 'layout', reason: '사진이 적습니다' }] });
  assert.equal(ready.status, 'ready-for-review', JSON.stringify(ready.validation));
  assert.deepEqual([plain.validation.imageCount, plain.validation.collectedImageCount, ready.validation.imageCount, ready.validation.collectedImageCount], [3, undefined, 2, 3]);
  const saved = await runtime.load(job.id), plan = runtime.assemble(saved);
  assert.deepEqual(plan.source.images.map(image => image.id), [main.id, third.id]);
  assert.notEqual(plan.approvalBinding.planDigest, before.approvalBinding.planDigest);
  assert.notEqual(runtime.assemble({ ...saved, excludeImages: [{ id: twin.id, reason: '다른 이유입니다' }] }).approvalBinding.planDigest, plan.approvalBinding.planDigest);
  const html = renderProductOnlyReview({ approvalContext: { executionInput: plan }, requestedScope: scopeFor(plan), version: 1 }, 'csrf');
  assert.match(html, /제외한 원문 섹션<\/h3><ul><li>적립 &lt;쿠폰&gt; · 원문 회사 전용/); assert.match(html, /제외한 사진<\/h3><ul><li>중복 &lt;사진&gt; · 앞 사진과 거의 같음/);
  assert.match(html, /<li>layout · 사진이 적습니다/); assert.match(html, /<li>소개 · 상세설명/);
  assert.doesNotMatch(renderProductOnlyReview({ approvalContext: { executionInput: before }, requestedScope: scopeFor(before), version: 1 }, 'csrf'), /원문 분석과 제외 내역/);

  await assert.rejects(prepare({ excludeImages: [{ id: main.id, reason }] }), /display\.images/);
  await assert.rejects(prepare({ excludeImages: [{ id: twin.id, reason }] }, value => { value.content.elements.push({ images: [twin.id] }); return value; }), /content\.elements/);
  for (const bad of [[{ id: 'image-none', reason }], [{ id: twin.id }], [{ id: twin.id, reason: '중복' }], [{ id: twin.id, reason }, { id: twin.id, reason }]]) await assert.rejects(prepare({ excludeImages: bad }), /excludeImages/);
  const contents = [{ key: 'hop', type: 'place', name: '호핑', cityLabel: '코타키나발루(BKI)', description: '섬 투어', images: [twin.id] }];
  await assert.rejects(runtime.contentPrepare({ id: job.id, contents }), /excludeImages로 뺀 사진/);
  assert.match(JSON.stringify((await prepare({}, value => { value.content.galleryOnly = [third.id]; return value; })).validation.questions), /display\.images에도/);
  assert.equal((await prepare({}, value => { value.display.images.push({ sourceImageId: third.id }); value.content.galleryOnly = [third.id]; return value; })).status, 'ready-for-review');
});

test('prepare stores the classification, passes notices and accepts rich blocks', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'eoding-layout-'));
  const runtime = new ProductImportPlugin({ dataDir: root, browser: { close: async () => {} } });
  t.after(async () => { await runtime.close?.().catch(() => {}); await rm(root, { recursive: true, force: true }); });
  runtime.captureImage = async ({ alt }) => ({ bytes: png, mimeType: 'image/png', sha256: createHash('sha256').update(png).digest('hex'), alt });
  const job = await runtime.source({ text: '상품 POINT\n노쇼핑\n현지가이드 있음', seasonMode: 'excluded' });
  const image = await runtime.image({ id: job.id, url: 'https://example.com/a.png', alt: '대표' }), registration = draftRegistration(image), product = normalized(job);
  const blocked = await runtime.prepare({ id: job.id, product, registration });
  assert.deepEqual(blocked.validation.questions.map(item => item.field), ['registration.content.elements', 'registration.content.detail.localGuide']);
  registration.content.elements = [{ images: [image.id] }, { heading: '상품 POINT' }, { list: ['노쇼핑'] }];
  Object.assign(registration.content.detail, { localGuide: true, tourLeader: true });
  const ready = await runtime.prepare({ id: job.id, product, registration, sourceSections: [{ title: '상품 POINT', target: '상세설명' }] });
  assert.equal(ready.status, 'ready-for-review', JSON.stringify(ready.validation)); assert.equal(ready.validation.notices.length, 1);
  assert.equal((await runtime.load(job.id)).sourceSections.length, 1);
  registration.content.elements = [{ images: ['image-other'] }];
  assert.match(JSON.stringify((await runtime.prepare({ id: job.id, product, registration })).validation.questions), /수집한 이미지 ID가 아닙니다/);

  const plan = runtime.assemble({ ...job, ...await runtime.load(job.id), draft: { product, registration: { ...registration, content: { ...registration.content, elements: [{ images: [image.id] }, { heading: '<상품>' }, { text: [{ text: '파랑', bold: true, color: 'blue' }] }, { list: ['노쇼핑'] }] } } } });
  const html = renderProductOnlyReview({ approvalContext: { executionInput: plan }, requestedScope: scopeFor(plan), version: 1 }, 'csrf');
  assert.match(html, /\[사진 1장\] 대표<\/p><h4>&lt;상품&gt;<\/h4><p><strong><span style="color:#2563eb">파랑<\/span><\/strong><\/p><ul><li>노쇼핑<\/li><\/ul>/);
  assert.match(html, /현지가이드: <strong>있음/); assert.match(html, /인솔자 있음은 자동 저장되지 않습니다/);
});

// Synthetic native page: like the ERP, the open tab's own save button serializes what is on the page.
const origin = 'https://layout-fixture.invalid', pageUrl = origin + '/tour/master_product/42/change/', cdn = 'https://media.eoding.com/media/travelagent/7/imagecontent/';
const blankDetail = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), { etc: i < 4 || i === 7 ? '[]' : '', etc2: '', etc5: i === 7 ? '0' : '' }]));
const pageHtml = ({ detail = blankDetail, reference = blankReference, display }, { corrupt }) => `<!doctype html><meta charset="utf-8">
<div id="base"><form id="homepage_post"><input name="short_description" value="${display?.short_description ?? ''}"><input name="image_sort" value='{"images":[]}'><button type="button" id="save-display">d</button></form><button type="button" id="image_popup">pick</button><div id="image_homepage_area">${JSON.parse(display?.image_sort ?? '{"images":[]}').images.map(id => `<div class="image_list" data-id="${id}"><img src="${cdn}${id}.png"></div>`).join('')}</div></div>
${['include', 'exclude', 'information', 'main-point'].map(id => `<table id="${id}"><tbody></tbody><tfoot><tr><td><textarea></textarea></td></tr></tfoot></table>`).join('')}<input id="id_real_shopping_count" value="${detail[8].etc5}"><input type="checkbox" name="tour-guide-info" value="0" ${detail[10].etc2 === '0' ? 'checked' : ''}><input type="checkbox" name="tour-guide-info" value="1"><button type="button" id="save-detail">e</button>
<form id="reference_form"><div id="reference_body"><div class="cont_box reference_element"><select><option value="1">body</option><option value="2">list</option><option value="3">title</option><option value="4">image</option></select></div></div><button type="button" id="add_reference_element">Add</button><button type="button" id="save-reference">r</button></form>
<script>
const detail=${JSON.stringify(detail)},reference=${JSON.stringify(reference)},$=s=>document.querySelector(s);
const post=(kind,url,body)=>fetch('${origin}'+url,{method:'POST',headers:{'X-CSRFToken':'A'.repeat(64),...(kind==='json'?{'Content-Type':'application/json'}:{})},body:kind==='json'?JSON.stringify(body):body}).catch(()=>{});
$('#save-display').onclick=()=>{const f=new FormData(homepage_post);f.set('image_sort',JSON.stringify({images:[...document.querySelectorAll('#image_homepage_area .image_list')].map(x=>x.dataset.id)}));f.append('badge_list','[]');post('form','/tour/master_product/homepage/42/',f)};
$('#save-detail').onclick=()=>{const d=structuredClone(detail);d[8].etc5=id_real_shopping_count.value;d[10].etc2=[...document.querySelectorAll('[name="tour-guide-info"]:checked')].map(x=>x.value).join();post('json','/tour/master_product_detail/42/change/',d)};
$('#save-reference').onclick=()=>{const r=structuredClone(reference),added=[...document.querySelectorAll('.control')];if(added.length){r[0].etc2=JSON.stringify(added.map(()=>({type:4,contents:1})));r[0].image_append_yn='Y';r[0].image_group=[{group_id:1,image_list:[...document.querySelectorAll('.tr_image_list')].map(x=>({image_id:${corrupt ? "'999'" : 'x.dataset.id'},image_url:''}))}]}post('json','/tour/master_product_reference/42/change/',r)};
add_reference_element.onclick=()=>{const c=document.createElement('div');c.className='control';c.dataset.type=$('.reference_element select').value;c.innerHTML='<button type="button" class="add_image_popup">Upload</button>';reference_body.append(c);c.firstChild.onclick=()=>{$('#content-modal')?.remove();document.body.insertAdjacentHTML('beforeend','<div id="content-modal"><input id="id_alt"><div class="image_upload_container" data-type="pc"><input type="file"></div><button id="save-image">Upload</button></div>');const m=$('#content-modal');m.querySelector('#save-image').onclick=async()=>{const f=new FormData();f.append('alt',m.querySelector('#id_alt').value);f.append('pc-image',m.querySelector('input[type=file]').files[0]);const im=await(await fetch('${origin}/contents/image/create_modal/?managed_flag=false',{method:'POST',headers:{'X-CSRFToken':'A'.repeat(64)},body:f})).json();c.insertAdjacentHTML('beforeend','<div class="tr_image_list" data-id="'+im.id+'"><img src="'+im.src+'"></div>');m.hidden=true}}};
let handlers=[];const emit=()=>{const h=handlers;handlers=[];queueMicrotask(()=>h.forEach(f=>f()))},api={settings:()=>[{_bInitComplete:true}],page:{info:()=>({recordsDisplay:1}),len:()=>({draw:emit})}};window.jQuery=()=>({DataTable:()=>api,one:(e,f)=>handlers.push(f)});window.jQuery.fn={dataTable:{isDataTable:()=>true}};
image_popup.onclick=()=>{$('#content-modal')?.remove();document.body.insertAdjacentHTML('beforeend','<div id="content-modal"><input id="id_title"><button class="search">s</button><div id="modal_table"><table><tbody><tr><td><button class="select-row" data-id="90" data-src="${cdn}90.png">Select</button></td></tr></tbody></table></div><div id="selected_image_area"></div><button id="import-image-btn">i</button></div>');const m=$('#content-modal');m.querySelector('.search').onclick=emit;m.querySelector('.select-row').onclick=()=>m.querySelector('#selected_image_area').innerHTML='<img class="import-image" data-id="90" src="${cdn}90.png">';m.querySelector('#import-image-btn').onclick=()=>{image_homepage_area.innerHTML='<div class="image_list" data-id="90"><img src="${cdn}90.png"></div>';m.hidden=true}};
</script>`;

async function save(t, { corrupt = false, alter = value => value, content } = {}) {
  const browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }), saved = {}, writes = [], permits = [], events = [];
  let uploaded = 0;
  await context.route('**/*', async route => {
    const request = route.request(), url = request.url();
    if (request.method() === 'GET') return url === pageUrl ? route.fulfill({ contentType: 'text/html', body: pageHtml(saved, { corrupt }) }) : url.startsWith(cdn) ? route.fulfill({ contentType: 'image/png', body: png }) : route.abort();
    writes.push(url);
    if (url.includes('create_modal')) { const id = String(90 + uploaded++); return route.fulfill({ json: { id, src: cdn + id + '.png' } }); }
    if (url.includes('homepage')) saved.display = Object.fromEntries(await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData());
    else if (url.includes('reference')) saved.reference = alter(JSON.parse(request.postData()));
    else saved.detail = JSON.parse(request.postData());
    return route.fulfill({ status: 201, json: {} });
  });
  const page = await context.newPage(); page.setDefaultTimeout(4000); await page.goto(pageUrl);
  const bytes = [0, 1, 2].map(n => Buffer.concat([png, Buffer.alloc(n)])), sources = bytes.map((value, n) => ({ id: 'image-' + n, name: n + '.png', mimeType: 'image/png', sha256: createHash('sha256').update(value).digest('hex'), alt: '사진 ' + n }));
  const digests = { planDigest: 'a'.repeat(64), scopeDigest: 'b'.repeat(64) }, target = { mode: 'NEW', productId: 42, masterCode: 'TEST42' };
  const plan = { target, companyId: '7', source: { images: sources }, display: { fields: { short_description: '소개' }, imageQuery: 'image', sourceMode: 'reference-subset', images: [{ sourceImageId: 'image-0' }] }, content: { detail: { include: [], exclude: [], information: [], mainPoints: [], shoppingCount: '0', localGuide: true }, elements: [{ images: ['image-0'] }, { heading: '상품 POINT' }, { text: [{ text: '휴양', bold: true, color: 'blue' }] }, { list: ['노쇼핑', '4성급'] }, { type: '3', text: '호핑투어' }, { images: ['image-2', 'image-1'] }] }, approvalBinding: digests };
  Object.assign(plan.content, content);
  const adapter = createProductOnlyMediaAdapter({ origin, assertIdentity: async () => {}, authorizeWrite: async event => { permits.push(event); return { durable: true }; }, record: async event => { events.push(event); }, loadImage: async source => bytes[Number(source.id.slice(-1))], verifyUploadedImage: async ({ receipt, source }) => ({ tenantId: '7', src: receipt.src, sha256: source.sha256 }), controls: { displaySave: '#save-display', detailSave: '#save-detail', referenceSave: '#save-reference' }, timeoutMs: 3000 });
  const run = adapter.save(page, plan, { targets: target, approvalBinding: digests, approvalClaim: { ...digests, target: { mode: 'NEW' } }, verifiedPreviousPhases: [{ name: 'basic', receipt: { productId: 42, masterCode: 'TEST42' } }] });
  return { run, page, saved, writes, permits, message: () => events.find(event => event.phase === 'result')?.message };
}
const approved = [{ type: 4, contents: 1 }, { type: 3, contents: '상품 POINT' }, { type: 1, contents: [row('휴양', '2', '1')] }, { type: 2, contents: [row('노쇼핑'), row('4성급')] }, { type: 3, contents: '호핑투어' }, { type: 4, contents: 2 }];

test('the page save stores the approved layout and guide, authorizes the real body, and rereads it', async t => {
  const f = await save(t), result = await f.run.catch(error => assert.fail(error.message + ': ' + f.message()));
  assert.equal(result.status, 'content-verified');
  assert.deepEqual(JSON.parse(f.saved.reference[0].etc2), approved);
  assert.deepEqual(f.saved.reference[0].image_group, [group(1, '90'), group(2, '92', '91')]); assert.equal(f.saved.reference[0].image_append_yn, 'Y');
  assert.deepEqual(f.saved.detail, { ...blankDetail, 10: { ...blankDetail[10], etc2: '0' } });
  assert.deepEqual(f.permits.find(event => event.key === 'reference').payload, f.saved.reference);
  const writes = f.writes.length, reread = await readNativeProductContent(f.page, { receipt: result, identity: async () => {}, timeoutMs: 3000 });
  assert.deepEqual(reread.persisted.payloads.reference, f.saved.reference); assert.equal(f.writes.length, writes);
});

test('a gallery-only photo is uploaded and shown in the gallery but not in the detail', async t => {
  const f = await save(t, { content: { galleryOnly: ['image-0'], elements: [{ type: '3', text: '제목' }, { type: '1', text: '본문' }] } });
  await f.run.catch(error => assert.fail(error.message + ': ' + f.message()));
  assert.deepEqual(JSON.parse(f.saved.display.image_sort).images, ['90']); assert.equal(f.writes.filter(url => url.includes('create_modal')).length, 3);
  assert.deepEqual(f.saved.reference[0].image_group, [group(1, '91', '92')]);
  assert.deepEqual(JSON.parse(f.saved.reference[0].etc2), [{ type: 3, contents: '제목' }, { type: 1, contents: [row('본문')] }, { type: 4, contents: 1 }]);
});

test('an unexpected native body is never replaced, and a differing readback is never accepted', async t => {
  const wrong = await save(t, { corrupt: true });
  await assert.rejects(wrong.run, /needs-reconciliation/); assert.match(wrong.message(), /payload differs from approved delta/); assert.equal(wrong.saved.reference, undefined);
  const changed = await save(t, { alter: value => { value[0].image_group.pop(); return value; } });
  await assert.rejects(changed.run, /needs-reconciliation/); assert.match(changed.message(), /reference readback mismatch/);
});
