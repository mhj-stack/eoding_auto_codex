import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { hideFeatureCoach } from '../src/schedule-session.mjs';

test('the ERP feature bubble no longer blocks clicks in the registration window', async t => {
  const browser = await chromium.launch(); t.after(() => browser.close());
  const html = '<button onclick="document.title=1">상품 생성</button><div id="quickmenu_coach" style="position:fixed;inset:0">새 기능</div>';
  const clicks = async hide => {
    const context = await browser.newContext(); if (hide) await context.addInitScript(hideFeatureCoach);
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    const page = await context.newPage(); await page.goto('http://erp.test/');
    return page.getByRole('button', { name: '상품 생성' }).click({ timeout: 1500 }).then(() => true, () => false);
  };
  assert.equal(await clicks(false), false); assert.equal(await clicks(true), true);
});
