/** Pure checks that source photos and descriptions are not silently dropped. No browser or ERP access. */
import { referenceBlocks, withTrailingImages } from './reference-blocks.mjs';

const fail = message => { throw new Error(message); };
const OMITTABLE = /^(?:photos|gallery|detail|sections|point|layout|guide|intro|shopping|(?:photo|text):[a-z0-9-]{1,40})$/;
const UNRELATED = /후기|리뷰|추천\s*상품|함께\s*본|다른\s*고객|연관\s*상품/;
const squash = value => String(value ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();

export function validateOmissions(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 60) fail('omissions는 60개 이하의 배열이어야 합니다.');
  const items = input.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).sort().join(',') !== 'item,reason') fail(`omissions[${index}]는 {item, reason}만 받습니다.`);
    if (typeof entry.item !== 'string' || !OMITTABLE.test(entry.item)) fail(`omissions[${index}].item은 photos/gallery/detail/sections/point/layout/guide/intro/shopping/photo:<콘텐츠 key>/text:<콘텐츠 key> 중 하나입니다.`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 5 || entry.reason.length > 300) fail(`omissions[${index}].reason에 원문에서 확인한 이유를 5~300자로 적으세요.`);
    return { item: entry.item, reason: entry.reason.trim() };
  });
  if (new Set(items.map(entry => entry.item)).size !== items.length) fail('omissions.item이 중복됩니다.');
  return items;
}

/** Photos that belong to the product page itself: not icons, reviews, or thumbnails linking to other pages. */
export function photoCandidates(source) {
  const all = [...(Array.isArray(source?.evidence?.images) ? source.evidence.images : []), ...(source?.supplements ?? []).flatMap(item => item.images ?? [])];
  const seen = new Set();
  return all.filter(image => {
    if (typeof image?.url !== 'string' || seen.has(image.url) || image.linked) return false;
    if (image.width && image.height && (image.width < 300 || image.height < 200)) return false;
    if (/\/(?:logos?|icons?)\//i.test(image.url) || UNRELATED.test(image.section ?? '')) return false;
    seen.add(image.url); return true;
  });
}

const label = image => (image.alt || image.section || image.url).slice(0, 60);
/** `requested` holds every photo address already tried, so duplicates and unreadable photos never block forever. */
function photoQuestion(source, images, omitted, requested) {
  const candidates = photoCandidates(source), needed = Math.min(candidates.length, 10);
  if (omitted.has('photos')) return [];
  if (source?.evidence?.status === 'unreadable' && !candidates.length && images.length < 3) return [{ field: 'images', message: '자동 수집이 안 된 페이지인데 원문 사진 목록이 없습니다. 브라우저로 연 상품 화면을 끝까지 내리고 사진 슬라이드를 넘겨(빈 data:image는 아직 안 뜬 사진) 실제 사진 주소를 product_import_source_supplement의 images에 넣으세요. 정말 사진이 없으면 omissions에 photos와 이유를 적으세요.' }];
  if (images.length >= needed) return [];
  const tried = new Set([...requested, ...images.map(image => image.sourceUrl)]), remaining = candidates.filter(image => !tried.has(image.url));
  if (images.length && !remaining.length) return [];
  const missing = [...new Set(remaining.map(label))].slice(0, 12);
  return [{ field: 'images', message: `원문에 사진이 ${candidates.length}장 있는데 ${images.length}장만 모았습니다. product_import_images로 ${needed}장 이상 모으세요(대표·호텔·관광지·선택관광을 고르게). 아직 모으지 않은 사진: ${missing.join(' / ')}` }];
}

export const SECTION_TARGETS = Object.freeze(['상세설명', '혜택', '관광/식사 콘텐츠', '포함/불포함', '참고사항', '가이드', '옵션', '제외']);
export function validateSourceSections(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 60) fail('sourceSections는 60개 이하의 배열이어야 합니다.');
  return input.map((entry, index) => {
    const where = `sourceSections[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(key => !['title', 'target', 'reason'].includes(key))) fail(`${where}는 {title, target, reason?}만 받습니다.`);
    if (typeof entry.title !== 'string' || !entry.title.trim() || entry.title.length > 200) fail(`${where}.title에 원문 섹션 제목을 1~200자로 적으세요.`);
    if (!SECTION_TARGETS.includes(entry.target)) fail(`${where}.target은 ${SECTION_TARGETS.join(', ')} 중 하나입니다.`);
    if (entry.reason !== undefined && typeof entry.reason !== 'string') fail(`${where}.reason은 문자열입니다.`);
    if (entry.target === '제외' && (entry.reason ?? '').trim().length < 5) fail(`${where}(${entry.title.trim()})을 제외하는 이유를 5자 이상 적으세요(예: 원문 회사 전용 쿠폰).`);
    return { title: entry.title.trim(), target: entry.target, ...(entry.reason?.trim() ? { reason: entry.reason.trim() } : {}) };
  });
}

/** Photos the author decided not to register: neither uploaded nor added to the detail. */
export function validateExcludeImages(input, imageIds) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 20) fail('excludeImages는 20개 이하의 배열이어야 합니다.');
  const items = input.map((entry, index) => {
    const where = `excludeImages[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).sort().join(',') !== 'id,reason') fail(`${where}는 {id, reason}만 받습니다.`);
    if (!imageIds.has(entry.id)) fail(`${where}.id ${entry.id}는 이 작업에서 수집한 이미지 ID가 아닙니다.`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 5 || entry.reason.length > 300) fail(`${where}.reason에 빼는 이유를 5~300자로 적으세요(예: 앞 사진과 거의 같음).`);
    return { id: entry.id, reason: entry.reason.trim() };
  });
  if (new Set(items.map(entry => entry.id)).size !== items.length) fail('excludeImages.id가 중복됩니다.');
  return items;
}

/** A source at least this long is a real product page: its sections must be classified even when no known title is recognised. */
export const SECTION_SOURCE_LENGTH = 1000;
const POINT_KEY = /^(?:(?:상품|여행|투어|tour|travel|골프)(?:핵심)?|핵심)(?:points?|포인트|특징|특장점)$|^특장점$/;
const POINT_IN_DETAIL = /(?:상품|여행|투어|tour|travel|골프|핵심)(?:points?|포인트|특징)|특장점/;
const KNOWN_KEYS = [POINT_KEY, /^.{1,20}(?:혜택|이벤트|프로모션)$/, /^(?:불?포함|포함불포함)(?:사항|내역)$/, /^(?:예약시)?(?:유의|참고|주의)사항$/, /^예약방법$/, /^선택관광$/];
const compact = value => value.replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();
/** Exact comparison form: no emoji, punctuation, spaces, or numbering ("1. 상품 POINT", "상품 포인트 01"). */
const key = value => compact(value.replace(/^[^0-9A-Za-z가-힣]*\d{1,2}(?=[\s.)\]:-])/, '').replace(/([\s#-])\d{1,2}[^0-9A-Za-z가-힣]*$/, '$1'));
/** A line is a title as a whole, or by its leading bracket: "[상품 POINT] 노쇼핑". */
const titleKeys = value => [value, value.match(/^\s*[[【<〈《「(]\s*([^\]】>〉》」)]+)[\]】>〉》」)]/)?.[1]].filter(Boolean).map(key).filter(Boolean);

const cellText = cell => cell?.value ?? cell?.cachedValue;
/** Workbook rows as string cells. Numbers are prices or dates, not section text. */
const workbookRows = source => (source?.evidence?.worksheets ?? []).flatMap(sheet => sheet?.pages ?? []).flatMap(page => page?.rows ?? []).map(row => (row?.cells ?? []).map(cellText).filter(value => typeof value === 'string' && value.trim())).filter(row => row.length);
const sourceTexts = source => [source?.evidence?.text, ...(source?.supplements ?? []).map(item => item.text), ...workbookRows(source).flat()].filter(value => typeof value === 'string');
const sourceLength = source => sourceTexts(source).reduce((sum, value) => sum + value.trim().length, 0);
/** Only short lines that are nothing but a known section title count; prose mentioning the words does not. */
function sectionTitles(source) {
  const lines = [...sourceTexts(source), ...(source?.supplements ?? []).flatMap(item => item.sections ?? [])].flatMap(text => text.split(/\r?\n/)).map(line => line.trim()).filter(line => line.length <= 60);
  const titles = lines.flatMap(line => titleKeys(line).filter(value => KNOWN_KEYS.some(pattern => pattern.test(value))).slice(0, 1).map(value => [value, line]));
  return new Map(titles);
}

const pointText = value => value.length <= 60 && POINT_IN_DETAIL.test(compact(value));
/** The point title needs words under it, directly or under its own sub-headings; a photo alone is not content. */
function pointWritten(blocks, sections) {
  const otherSection = block => titleKeys(block.heading).some(value => !POINT_KEY.test(value) && (sections.has(value) || KNOWN_KEYS.some(pattern => pattern.test(value))));
  return blocks.some((block, index) => {
    const inText = (block.text ?? []).findIndex(row => pointText(row.text));
    if (block.heading === undefined ? inText < 0 : !pointText(block.heading)) return false;
    if (inText >= 0 && block.text.length > inText + 1) return true;
    const rest = blocks.slice(index + 1), nested = rest[0]?.heading !== undefined;
    const end = rest.findIndex(next => next.heading !== undefined && (!nested || otherSection(next)));
    return (end < 0 ? rest : rest.slice(0, end)).some(next => next.text || next.list);
  });
}

function sectionQuestions(source, sourceSections, blocks, omitted) {
  const titles = sectionTitles(source), questions = [], classified = new Set(sourceSections.flatMap(entry => titleKeys(entry.title)));
  const missing = [...titles].filter(([value]) => !classified.has(value)).map(([, line]) => line);
  if (!omitted.has('sections') && (sourceSections.length ? missing.length : titles.size >= 2 || sourceLength(source) >= SECTION_SOURCE_LENGTH)) questions.push({ field: 'sourceSections', message: `원문 섹션을 먼저 분류하세요. sourceSections:[{title,target,reason?}]에 원문 제목 그대로 모든 섹션을 적습니다.${missing.length ? ` 빠진 섹션: ${missing.slice(0, 30).join(' / ')}.` : ''} target은 ${SECTION_TARGETS.join(', ')} 중 하나이고, 제외는 이유가 필요합니다. 원문에 나눌 섹션이 없으면 omissions에 sections와 이유를 적으세요.` });
  if (omitted.has('point')) return questions;
  const points = sourceSections.filter(entry => titleKeys(entry.title).some(value => POINT_KEY.test(value))), misplaced = points.find(entry => entry.target !== '상세설명');
  if (misplaced) questions.push({ field: 'sourceSections', message: `"${misplaced.title}"의 target은 상세설명이어야 합니다. 상품 포인트는 상세설명에 넣습니다. 실제 상품 포인트가 아니면 omissions에 point와 이유를 적으세요.` });
  const title = [...titles].find(([value]) => POINT_KEY.test(value))?.[1] ?? points[0]?.title;
  if (title && !pointWritten(blocks, new Set([...titles.keys(), ...classified]))) questions.push({ field: 'registration.content.elements', message: `원문에 "${title}" 섹션이 있는데 상세설명에 내용이 없습니다. {heading:'상품 POINT'} 아래에 파란 굵은 소제목({text:[{text,bold:true,color:'blue'}]})과 목록({list:[...]})으로 원문 사실만 정리하세요. 실제 상품 포인트가 아니면 omissions에 point와 이유를 적으세요.` });
  return questions;
}

function layoutQuestions(images, parsed) {
  const { blocks, placed } = parsed, field = 'registration.content.elements';
  const wayOut = '비슷하거나 관련 없는 사진은 excludeImages로 빼고, 갤러리에만 쓸 사진은 content.galleryOnly에 넣으세요. 그대로 두어야 하면 omissions에 layout과 이유를 적으세요.';
  const ids = images.map(image => image.id), all = withTrailingImages(parsed, ids), rest = all.length > blocks.length ? all.at(-1).images : [];
  if (!placed.size) return rest.length >= 2 && blocks.filter(block => block.heading !== undefined).length >= 2 ? [{ field, message: `사진 ${rest.length}장이 상세설명 맨 아래에 한꺼번에 붙습니다. 대표 사진은 맨 위, 나머지는 관련 소제목 바로 아래에 {images:[이미지 ID]}로 1~3장씩 배치하세요. ${wayOut}` }] : [];
  let run = 0, longest = 0;
  for (const block of all) { run = block.images ? run + block.images.length : 0; longest = Math.max(longest, run); }
  if (longest <= 3) return [];
  return [{ field, message: `사진이 ${longest}장 연달아 나옵니다. 한 곳에는 3장까지만 두고 관련 소제목 아래로 나누세요.${rest.length ? ` 배치하지 않은 사진은 맨 아래에 붙습니다: ${rest.join(', ')}.` : ''} ${wayOut}` }];
}

const GUIDE = '(?:가이드|(?<!인솔\\s*)투어\\s*매니저)', LEADER = '(?:인솔자|인솔\\s*투어\\s*매니저)';
const YES = '있음|있습니다|미팅(?!\\s*[:：]?\\s*(?:없|불|안))|동행(?!\\s*[:：]?\\s*(?:하지|안|없|불|시|비|여부|미동행))', NO = '(?:동행\\s*)?[:：]?\\s*(?:없음|없습니다|미동행|동행하지|동행\\s*안)';
const statement = (who, words) => new RegExp(`(?<!오디오\\s*)${who}(?:가|는|이|와|과)?\\s*[:：]?\\s*(?:${words})`);
/** An exception for some travellers or dates, not the product as sold. */
const CONDITION = /\d\s*명\s*(?:미만|이하|이상)|(?:미만|이하|이상|미달|선택|미참여|불참|신청|요청)\s*시(?![가-힣])|경우|(?<!노\s*)선택\s*관광(?!\s*없)/;
const CONDITION_END = /(?:시|때|경우(?:에는|에|엔)?)\s*$/;
/** Whether the source says a guide or leader accompanies the product. Costs, conditions and free time say nothing about that. */
function statements(source, who) {
  const label = new RegExp(`(${who}\\s*[:：]?)[ \\t]*\\r?\\n\\s*(?=있음|없음|동행|미동행)`, 'g');
  const cost = new RegExp(`${who}\\s*(?:(?:[&·/+,]|및|와|과)\\s*(?:기사|캐디)\\s*)?(?:동행\\s*)?(?:경비|팁|비용|요금|봉사료)`, 'g');
  const yes = statement(who, YES), no = statement(who, NO), found = {};
  const texts = [...sourceTexts(source).map(text => text.replace(/((?:시|경우(?:에는|에|엔)?)\s*,)\s*\r?\n\s*/g, '$1 ').replace(label, '$1 ')), ...workbookRows(source).map(row => row.join(' '))];
  for (const sentence of texts.flatMap(text => text.split(/\r?\n|;|\.\s/))) {
    // "가이드 미동행(10명 미만 시)": the condition follows the statement.
    if ([...sentence.matchAll(/\(([^)]*)\)/g)].some(([, note]) => CONDITION.test(note) && CONDITION_END.test(note))) continue;
    let free = false;
    for (const part of sentence.replace(cost, ' ').split(/[,/|·()]/)) {
      if (CONDITION.test(part)) { if (CONDITION_END.test(part)) break; continue; }
      if (/자유\s*(?:일정|시간|여행)/.test(part)) { free = true; continue; }
      if (part.includes('불포함')) continue;
      found.yes ??= part.match(yes)?.[0].replace(/\s+/g, ' ');
      // "3일차 자유일정, 가이드 미동행" is about that free time only.
      if (!free) found.no ??= part.match(no)?.[0].replace(/\s+/g, ' ');
    }
  }
  return found;
}
function guideQuestions(source, localGuide) {
  const { yes, no } = statements(source, GUIDE), field = 'registration.content.detail.localGuide', wayOut = '원문이 상품 전체의 가이드 여부를 말한 것이 아니면 omissions에 guide와 이유를 적으세요.';
  if (yes && no) return localGuide === undefined ? [{ field, message: `원문에 "${yes}"과 "${no}"이 모두 있습니다. 상품 전체로는 어느 쪽인지 원문에서 확인해 localGuide를 true(있음) 또는 false(없음)로 정하세요. ${wayOut}` }] : [];
  if ((!yes && !no) || localGuide === Boolean(yes)) return [];
  return [{ field, message: `원문에 "${yes ?? no}"이라고 적혀 있는데 현지가이드 값이 ${localGuide === undefined ? '비어 있습니다' : '다릅니다'}. 원문을 다시 확인해 localGuide를 true(있음)/false(없음)로 넣으세요. ${wayOut}` }];
}

/** Nonblocking facts the plugin cannot save itself. */
export function packageNotices({ source, registration }) {
  const leader = registration?.content?.detail?.tourLeader;
  return leader === true || (leader === undefined && statements(source, LEADER).yes) ? ['인솔자 있음은 자동으로 저장하지 않습니다. 등록이 끝나면 ERP 상품의 상세정보 > 여행참조정보에서 인솔자를 직접 체크하도록 사용자에게 알리세요.'] : [];
}

/** The grey intro box on the homepage: one sentence is too thin for a real product page. */
const INTRO_LENGTH = 150;
export function packageCompleteness({ source, images = [], registration, omissions = [], requested = [], sourceSections = [], excludeImages = [] }) {
  const omitted = new Set(omissions.map(entry => entry.item)), questions = photoQuestion(source, images, omitted, requested);
  const excluded = new Set(excludeImages.map(entry => entry.id)), kept = images.filter(image => !excluded.has(image.id));
  if (!registration?.display?.fields?.short_description?.trim?.()) questions.push({ field: 'registration.display.fields.short_description', message: '한줄설명(short_description)이 비어 있습니다. 원문의 핵심 특징을 한 문장으로 넣으세요.' });
  const introLength = (registration?.display?.fields?.product_description ?? '').trim().length;
  if (!omitted.has('intro') && sourceLength(source) >= 2000 && introLength < INTRO_LENGTH) questions.push({ field: 'registration.display.fields.product_description', message: `상품 설명(product_description)이 ${introLength}자입니다. 한줄설명 아래 회색 상자에 나오는 소개글입니다. 여행 성격과 이동, 대표 관광지에서 하는 일, 숙소와 식사, 어울리는 여행자를 원문 사실로 3~5문장(200~400자) 쓰세요. 없는 내용은 지어내지 않습니다. 원문에 쓸 내용이 정말 적으면 omissions에 intro와 이유를 적으세요.` });
  const visits = Number(registration?.content?.detail?.shoppingCount ?? 0);
  if (!omitted.has('shopping') && visits > 0 && !registration?.content?.detail?.shopping?.length) questions.push({ field: 'registration.content.detail.shopping', message: `쇼핑 ${visits}회인데 쇼핑센터가 하나도 없습니다. 이대로면 홈페이지에서 쇼핑정보를 눌렀을 때 빈 화면이 나옵니다. 원문의 접힌 "쇼핑센터정보" 탭까지 열어 이름·품목·소요시간·환불 조건을 detail.shopping에 넣으세요. 다 열어 봐도 쇼핑센터 정보가 없을 때만 omissions에 shopping과 이유를 적고 사용자에게 알리세요.` });
  const gallery = Math.min(3, kept.length, photoCandidates(source).length), shown = registration?.display?.images?.length ?? 0;
  if (!omitted.has('gallery') && shown < gallery) questions.push({ field: 'registration.display.images', message: `대표 이미지(썸네일·갤러리)가 ${shown}장입니다. 모은 사진 중 ${gallery}장 이상을 넣으세요.` });
  const length = sourceLength(source);
  const detailLength = (registration?.content?.elements ?? []).reduce((sum, element) => sum + [element?.heading, element?.text, element?.list].flat().reduce((length, item) => length + String(item?.text ?? item ?? '').trim().length, 0), 0);
  if (!omitted.has('detail') && length >= 2000 && detailLength < 500) questions.push({ field: 'registration.content.elements', message: `상세설명이 ${detailLength}자뿐입니다(원문 ${length}자). 상품 소개·호텔·관광지와 체험·이용 안내·유의사항을 원문대로 500자 이상 정리하세요. 없는 내용은 지어내지 않습니다. 원문에 쓸 내용이 정말 적으면 omissions에 detail과 이유를 적으세요.` });
  let parsed;
  // An invalid block is reported once, by the media preflight.
  try { parsed = referenceBlocks(registration?.content?.elements ?? [], new Set(kept.map(image => image.id)), registration?.content?.galleryOnly); } catch { return questions; }
  questions.push(...sectionQuestions(source, sourceSections, parsed.blocks, omitted));
  if (!omitted.has('layout')) questions.push(...layoutQuestions(kept, parsed));
  if (!omitted.has('guide')) questions.push(...guideQuestions(source, registration?.content?.detail?.localGuide));
  return questions;
}

/** New contents without photos although the source shows a photo carrying the same name. */
export function contentPhotoQuestions({ source, items, omissions = [] }) {
  const omitted = new Set(omissions.map(entry => entry.item));
  const named = photoCandidates(source).map(image => ({ image, names: [image.alt, image.section].map(squash).filter(name => name.length >= 3 && name.length <= 40) }));
  return items.filter(item => !item.images.length && !omitted.has('photo:' + item.key)).flatMap(item => {
    const name = squash(item.name);
    if (name.length < 3) return [];
    const urls = named.filter(entry => entry.names.some(other => other.includes(name) || name.includes(other))).map(entry => entry.image.url).slice(0, 5);
    return urls.length ? [{ field: `contents.${item.key}.images`, message: `"${item.name}" 사진이 원문에 있는데 비어 있습니다. product_import_images로 모아 images에 넣으세요: ${urls.join(' , ')}` }] : [];
  });
}

/** Prose the source prints right under a line that is exactly this name, up to the next entry. */
function sourceIntroduction(texts, name, names) {
  return texts.reduce((best, text) => {
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    lines.forEach((line, start) => {
      if (squash(line) !== name) return;
      const found = [];
      for (let at = start + 1; at < lines.length && at <= start + 12; at++) {
        if (names.has(squash(lines[at])) || lines[at + 1] === '상세보기' || /^(?:조식|중식|석식)(?:\s|\(|$)/.test(lines[at]) || UNRELATED.test(lines[at])) break;
        if (lines[at].length >= 30 && !lines[at].startsWith('*')) found.push(lines[at]);
      }
      if (found.join('').length > best.join('').length) best = found;
    });
    return best;
  }, []);
}

/** New contents whose text keeps much less than the source says about the same name. */
export function contentTextQuestions({ source, items, omissions = [] }) {
  const omitted = new Set(omissions.map(entry => entry.item)), names = new Set(items.map(item => squash(item.name)).filter(Boolean));
  const texts = [source?.evidence?.text, ...(source?.supplements ?? []).map(item => item.text), ...workbookRows(source).map(row => row.join('\n'))].filter(value => typeof value === 'string');
  return items.filter(item => !omitted.has('text:' + item.key)).flatMap(item => {
    const name = squash(item.name), found = name.length < 2 ? [] : sourceIntroduction(texts, name, names), length = found.join('').length;
    const written = (item.description ?? '').trim().length;
    if (length < 80 || written >= Math.min(Math.round(length * 0.7), 200)) return [];
    return [{ field: `contents.${item.key}.description`, message: `"${item.name}" 설명이 ${written}자인데 원문에는 ${length}자가 있습니다. 위치·특징·볼거리·유래·이용 안내를 빠뜨리지 말고 다시 쓰세요. 원문: ${found.join(' ').slice(0, 400)} (옮기면 안 되는 내용이라 짧은 것이면 omissions에 text:${item.key}와 이유를 적으세요.)` }];
  });
}

export function fitCompleteness({ source, images = [], places, omissions = [], requested = [] }) {
  return [...photoQuestion(source, images, new Set(omissions.map(entry => entry.item)), requested), ...contentPhotoQuestions({ source, items: places, omissions }), ...contentTextQuestions({ source, items: places, omissions })];
}
