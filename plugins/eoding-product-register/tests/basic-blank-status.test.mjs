import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { fillNewBasic, clickSaveAndVerify } from '../src/basic-form.mjs';
import { basicFixture } from './fixtures/basic-page.mjs';

const sample = JSON.parse(await readFile(new URL('../examples/product.json', import.meta.url)));
const options = { cityLabel: '제주(CJU)', managerLabel: '가상담당자 (테스트팀)', priority: 7, cutoffDays: 3 };
const blank = basicFixture
  .replace('<option value="1">등록중</option>', '<option value="" selected>선택해주세요</option><option value="1">등록중</option>')
  .replace('readonly value="등록중"', 'readonly value="선택해주세요"');

async function open(t, html) {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('https://basecamp.team/tour/master_product/add/');
  return page;
}

test('an add form whose status starts on the blank placeholder is filled and saved as private', async t => {
  const page = await open(t, blank);
  assert.equal(await page.locator('#id_2-status').inputValue(), '');
  const filled = await fillNewBasic(page, sample, options);
  assert.equal(filled.status, '2');
  const saved = await clickSaveAndVerify(page, filled);
  assert.equal(saved.status, '2');
  assert.equal(await page.evaluate(() => window.saved), 1);
});

test('an unsaved blank status can never be submitted, and on-sale defaults stay rejected', async t => {
  const page = await open(t, blank);
  const filled = await fillNewBasic(page, sample, options);
  await assert.rejects(clickSaveAndVerify(page, { ...filled, status: '' }), /Invalid expected unsaved private form/);
  assert.equal(await page.evaluate(() => window.saved), 0);
  const selling = await open(t, basicFixture.replace('<option value="3">', '<option value="3" selected>'));
  await assert.rejects(fillNewBasic(selling, sample, options), /Unexpected public\/sales status/);
});

test('values are filled only after the late page setup that resets the form has finished', async t => {
  const page = await open(t, blank.replace('</html>', `<script>
    window.jQuery = { active: 0 };
    window.addEventListener('load', () => { window.jQuery.active = 1; setTimeout(() => { document.querySelector('#id_2-reservation_available_date').value = '1'; window.jQuery.active = 0; }, 700); });
  </script></html>`));
  const filled = await fillNewBasic(page, sample, options);
  assert.equal(filled.cutoffDays, '3');
});

test('a rejected value is named in the error', async t => {
  const page = await open(t, blank.replace('</html>', `<script>document.querySelector('#id_2-reservation_available_date').addEventListener('input', event => { event.target.value = '1'; });</script></html>`));
  await assert.rejects(fillNewBasic(page, sample, options), /Filled values were not accepted: cutoffDays$/);
});
