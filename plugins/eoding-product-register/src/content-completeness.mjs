/** Pure checks that source photos and descriptions are not silently dropped. No browser or ERP access. */
const fail = message => { throw new Error(message); };
const OMITTABLE = /^(?:photos|gallery|detail|photo:[a-z0-9-]{1,40})$/;
const UNRELATED = /후기|리뷰|추천\s*상품|함께\s*본|다른\s*고객|연관\s*상품/;
const squash = value => String(value ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();

export function validateOmissions(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 60) fail('omissions는 60개 이하의 배열이어야 합니다.');
  const items = input.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).sort().join(',') !== 'item,reason') fail(`omissions[${index}]는 {item, reason}만 받습니다.`);
    if (typeof entry.item !== 'string' || !OMITTABLE.test(entry.item)) fail(`omissions[${index}].item은 photos/gallery/detail/photo:<콘텐츠 key> 중 하나입니다.`);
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

export function packageCompleteness({ source, images = [], registration, omissions = [], requested = [] }) {
  const omitted = new Set(omissions.map(entry => entry.item)), questions = photoQuestion(source, images, omitted, requested);
  if (!registration?.display?.fields?.short_description?.trim?.()) questions.push({ field: 'registration.display.fields.short_description', message: '한줄설명(short_description)이 비어 있습니다. 원문의 핵심 특징을 한 문장으로 넣으세요.' });
  const gallery = Math.min(3, images.length, photoCandidates(source).length), shown = registration?.display?.images?.length ?? 0;
  if (!omitted.has('gallery') && shown < gallery) questions.push({ field: 'registration.display.images', message: `대표 이미지(썸네일·갤러리)가 ${shown}장입니다. 모은 사진 중 ${gallery}장 이상을 넣으세요.` });
  const sourceLength = [source?.evidence?.text, ...(source?.supplements ?? []).map(item => item.text)].reduce((sum, value) => sum + (typeof value === 'string' ? value.trim().length : 0), 0);
  const detailLength = (registration?.content?.elements ?? []).reduce((sum, element) => sum + (typeof element?.text === 'string' ? element.text.trim().length : 0), 0);
  if (!omitted.has('detail') && sourceLength >= 2000 && detailLength < 500) questions.push({ field: 'registration.content.elements', message: `상세설명이 ${detailLength}자뿐입니다(원문 ${sourceLength}자). 상품 소개·호텔·관광지와 체험·이용 안내·유의사항을 원문대로 500자 이상 정리하세요. 없는 내용은 지어내지 않습니다.` });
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

export function fitCompleteness({ source, images = [], places, omissions = [], requested = [] }) {
  return [...photoQuestion(source, images, new Set(omissions.map(entry => entry.item)), requested), ...contentPhotoQuestions({ source, items: places, omissions })];
}
