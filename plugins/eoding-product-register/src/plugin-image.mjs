import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { chromium } from 'playwright';
import { validatePublicUrl } from './source.mjs';

/** ERP upload limit per image, and the largest original accepted for shrinking. */
export const LIMIT = 2_000_000, SOURCE_LIMIT = 15_000_000;
export function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new Error('PNG/JPEG/WebP 원본 이미지만 지원합니다.');
}

/** Credential-free bounded download. Pin the validated DNS answer for this request. */
export async function readPublicImage(input, { resolver = lookup, redirects = 0, get, limit = LIMIT } = {}) {
  let answers;
  const url = await validatePublicUrl(input, { resolver: async (host, options) => {
    answers = await resolver(host, options); return answers;
  } });
  if (redirects > 3) throw new Error('이미지 리디렉션이 너무 많습니다.');
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = (get ?? transport.get.bind(transport))(url, {
      agent: false,
      headers: { Accept: 'image/png,image/jpeg,image/webp' },
      lookup: (_host, options, callback) => {
        const entry = answers?.[0];
        if (!entry) return callback(new Error('Validated DNS answer missing'));
        callback(null, ...(options.all ? [[entry]] : [entry.address, entry.family]));
      }
    }, response => {
      if ([301,302,303,307,308].includes(response.statusCode)) {
        response.resume();
        if (!response.headers.location) return reject(new Error('이미지 이동 주소가 없습니다.'));
        let next;
        try { next = new URL(response.headers.location, url).href; } catch (error) { reject(error); return; }
        resolve(readPublicImage(next, { resolver, redirects: redirects + 1, get, limit })); return;
      }
      if (response.statusCode !== 200) { response.resume(); reject(new Error('이미지 다운로드 실패: HTTP ' + response.statusCode)); return; }
      if (Number(response.headers['content-length']) > limit) { response.destroy(); reject(new Error(`이미지는 ${limit / 1_000_000}MB 이하여야 합니다.`)); return; }
      let size = 0; const chunks = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > limit) { response.destroy(); reject(new Error(`이미지는 ${limit / 1_000_000}MB 이하여야 합니다.`)); }
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try { const bytes = Buffer.concat(chunks); resolve({ bytes, mimeType: imageMime(bytes), sourceUrl: url.href }); }
        catch (error) { reject(error); }
      });
    });
    const deadline = setTimeout(() => request.destroy(new Error('이미지 다운로드 시간 초과')), 20000);
    request.on('close', () => clearTimeout(deadline));
    request.on('error', reject);
  });
}

let shrinking = Promise.resolve();
/** Re-encodes an over-limit photo as JPEG (long side up to 2000px). One at a time, in an offline throwaway browser. */
export function shrinkImage(bytes, mimeType) {
  const work = async () => {
    const browser = await chromium.launch({ headless: true, timeout: 20000 });
    let timer;
    try {
      const run = (async () => {
        const page = await (await browser.newContext({ offline: true })).newPage();
        return page.evaluate(async ({ data, type, limit }) => {
          const raw = Uint8Array.from(atob(data), char => char.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([raw], { type }));
          for (const [side, quality] of [[2000, .88], [1600, .8], [1200, .7]]) {
            const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (blob && blob.size <= limit) return (await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); })).split(',')[1];
          }
          return null;
        }, { data: bytes.toString('base64'), type: mimeType, limit: LIMIT });
      })();
      const output = await Promise.race([run, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('큰 이미지 줄이기 시간 초과')), 30000); })]);
      if (!output) throw new Error('이미지를 2MB 이하로 줄이지 못했습니다.');
      return { bytes: Buffer.from(output, 'base64'), mimeType: 'image/jpeg' };
    } finally { clearTimeout(timer); await browser.close().catch(() => {}); }
  };
  const result = shrinking.then(work);
  shrinking = result.catch(() => {});
  return result;
}
