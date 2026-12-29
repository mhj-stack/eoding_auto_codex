/** Package 상세설명 blocks: the legacy {type,text} rows plus the FIT-style heading/text/list/images blocks. Pure functions only. */
import { referencePayload } from './fit-plan.mjs';

const fail = message => { throw new Error(message); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const COLORS = Object.freeze({ black: '0', red: '1', blue: '2', yellow: '3' });
const KINDS = ['heading', 'text', 'list', 'images'];

function sentence(value, where, max) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || /[\r\n]/.test(value) || value.length > max) fail(`${where}는 앞뒤 공백과 줄바꿈이 없는 1~${max}자 문자열이어야 합니다.`);
  return value;
}
function line(value, where) {
  if (typeof value === 'string') return { text: sentence(value, where, 1000), bold: false, color: '0' };
  if (!plain(value) || Object.keys(value).some(key => !['text', 'bold', 'color'].includes(key))) fail(`${where}는 문장 또는 {text, bold?, color?}입니다.`);
  if (value.bold !== undefined && typeof value.bold !== 'boolean') fail(`${where}.bold는 true/false입니다.`);
  if (value.color !== undefined && !Object.hasOwn(COLORS, value.color)) fail(`${where}.color는 ${Object.keys(COLORS).join('/')} 중 하나입니다.`);
  return { text: sentence(value.text, where + '.text', 1000), bold: value.bold === true, color: COLORS[value.color ?? 'black'] };
}
const list = (value, where) => Array.isArray(value) && value.length && value.length <= 30 ? value : fail(`${where}는 1~30개 배열이어야 합니다.`);

/** `rich` is false only when every row still uses the legacy {type:'1'|'3', text} shape. `galleryOnly` photos are uploaded but kept out of the detail. */
export function referenceBlocks(elements, imageIds = new Set(), galleryOnly = []) {
  if (!Array.isArray(elements)) fail('Missing native reference elements');
  if (!Array.isArray(galleryOnly) || new Set(galleryOnly).size !== galleryOnly.length) fail('content.galleryOnly는 중복 없는 이미지 ID 배열이어야 합니다.');
  let rich = galleryOnly.length > 0;
  const placed = new Set();
  const blocks = elements.map((element, index) => {
    const where = `content.elements[${index}]`;
    if (!plain(element)) fail('Missing native reference elements');
    if (Object.hasOwn(element, 'type')) {
      if (!['1', '3'].includes(String(element.type)) || typeof element.text !== 'string') fail(`${where}: Missing native reference elements. type은 '1'(본문)/'3'(제목)만 쓰고, 목록·강조·사진은 {list}/{text}/{images}로 적으세요.`);
      return String(element.type) === '3' ? { heading: element.text } : { text: [{ text: element.text }] };
    }
    rich = true;
    const keys = Object.keys(element);
    if (keys.length !== 1 || !KINDS.includes(keys[0])) fail(`${where}는 ${KINDS.join('/')} 중 하나만 가집니다.`);
    if (keys[0] === 'heading') return { heading: sentence(element.heading, where + '.heading', 100) };
    if (keys[0] !== 'images') return { [keys[0]]: list(element[keys[0]], `${where}.${keys[0]}`).map((item, n) => line(item, `${where}.${keys[0]}[${n}]`)) };
    for (const id of list(element.images, where + '.images')) {
      if (!imageIds.has(id)) fail(`${where}.images의 ${id}는 이 작업에서 수집한 이미지 ID가 아닙니다.`);
      if (placed.has(id)) fail(`${where}.images의 ${id}가 두 번 배치됐습니다.`);
      placed.add(id);
    }
    return { images: [...element.images] };
  });
  for (const id of galleryOnly) {
    if (!imageIds.has(id)) fail(`content.galleryOnly의 ${id}는 등록할 이미지 ID가 아닙니다.`);
    if (placed.has(id)) fail(`content.galleryOnly의 ${id}가 상세설명에도 배치됐습니다.`);
  }
  return { blocks, rich, placed, galleryOnly };
}

/** Photos without a position keep the original behaviour: one trailing group. */
export function withTrailingImages({ blocks, placed, galleryOnly }, imageIds) {
  const rest = imageIds.filter(id => !placed.has(id) && !galleryOnly.includes(id));
  return rest.length ? [...blocks, { images: rest }] : blocks;
}

export function nativeReference(blocks, erpImage) {
  const [{ etc2, image_group }] = referencePayload([{ elements: blocks }], erpImage);
  return { etc2, image_group };
}
