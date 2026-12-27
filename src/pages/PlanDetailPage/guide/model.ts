// 저장된 플랜을 하루 안내 화면의 자료(GuidePlan)로 바꾼다. 순수 함수이고 화면 글씨 모양은 정하지 않는다.
// 원칙: 모르는 값은 null 이거나 뺀다. 잰 시간이 아니면 estimated. 어떤 플랜이 와도 던지지 않는다.
import { isAirportStop } from '@/lib/airportStop.js';
import { sanitizeStopName } from '@/lib/sanitizeName';
import { chunkPath } from '@/lib/routeSegments';
import { isSameSpot } from '@/lib/sameSpot';
import { canonicalCityDisplayName, resolveUiCityKey } from '../../../../api/_shared/cityResolver.js';
import { describeDietaryEvidence } from '../../../../api/_shared/dietary-evidence-notes.js';
import { localizeLineName, romanizeStation } from '../../../../api/_transit_localization.js';
import { formatDayLabel } from '../lib/dayLabel';
import { DEV_INSTRUCTION_RE, isMeasuredTransitSource } from '../lib/transitArrow';
import type { PlanDocument } from '../types';
import { GUIDE_COPY } from './copy';
import { googleUrl, naverUrl, type MapSpot } from './mapLinks';
import type { GuideAct, GuideDay, GuideKind, GuideLang, GuideLeg, GuideMode, GuidePlace, GuidePlan, GuideStep, GuideWay } from './types';

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => v !== null && typeof v === 'object' && !Array.isArray(v);
const raw = (v: unknown): Raw => (isRaw(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const HANGUL = /[가-힣]/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/;

// ── 글 ──────────────────────────────────────────────────────────────────────
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** 태그와 그림 글자를 뺀 한 줄 글. 개발용 문구는 빈 글. */
export function plainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (DEV_INSTRUCTION_RE.test(value)) return '';
  return value
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, (_, name: string) => ENTITY[name.toLowerCase()])
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?[a-z!][^>]*>/gi, ' ')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\u20e3|\ufe0f|\p{Cs}/gu, '') // 반쪽 글자(Cs)는 주소로 바꿀 때 오류를 낸다
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const firstText = (...values: unknown[]): string => values.map(plainText).find(Boolean) || '';

// 한글·한자는 넓어서 9자, 라틴 글자는 16자까지 → 둘 다 144.
const widthOf = (text: string) => Array.from(text).reduce((sum, ch) => sum + (CJK.test(ch) || ch === '\u30fc' ? 16 : 9), 0);
const SHORT_WIDTH = 144;
const MEAL_WIDTH = 216;
const GENERIC_TAIL = /[\s,]+(?:(?:hanok|folk|culture|cultural|traditional|walking|shopping|cafe|food|night|national|observation)\s+)?(?:village|street|alley|road|district|area|museum|library|aquarium|observatory|deck|fountain|center|centre|complex|square|plaza|beach|park|market|한옥마을|문화마을|마을|거리|해수욕장|전망대|박물관|미술관|도서관|韓屋村|韩屋村)$/i;
const DANGLING = /[\s,·・&+:]+$|\s+(?:of|the|and|at|in|de|&)$/i;

/** 단추와 수첩에 쓰는 짧은 이름. 괄호와 지점 이름을 빼고, 길면 흔한 끝말을 뺀 뒤 낱말 사이에서 자른다. */
export function shortName(name: string, limit = SHORT_WIDTH): string {
  const full = name.trim();
  let text = full.replace(/\s*[([（【［][^)\]）】］]*[)\]）】］]\s*/g, ' ').replace(/\s+/g, ' ').trim() || full;
  const branch = text
    .replace(/\s+(?:\S+\s+)?branch$/i, '')
    .replace(/\s+\S*(?:본점|직영점|지점)$/, '')
    .replace(/\s+(?!\S*(?:서점|백화점|면세점|음식점|편의점|전문점|할인점|제과점)$)\S+점$/, '')
    .replace(/\s+\S*(?:本店|支店|分店)$/, '')
    .replace(/,\s+[A-Z][A-Za-z-]+$/, '') // "Haeundae, Busan" 의 도시
    .trim();
  if (branch) text = branch;
  while (widthOf(text) > limit) {
    const cut = text.replace(GENERIC_TAIL, '').trim();
    if (!cut || cut === text) break;
    text = cut;
  }
  if (widthOf(text) > limit) {
    let fit = '';
    for (const word of text.match(/[^\s・·]+[\s・·]*/g) || []) {
      if (widthOf((fit + word).trim()) > limit) break;
      fit += word;
    }
    fit = fit.trim();
    if (!fit) {
      for (const ch of Array.from(text)) {
        if (widthOf(`${fit}${ch}`) + 9 > limit) break;
        fit += ch;
      }
      return `${fit}…`;
    }
    text = fit;
  }
  while (DANGLING.test(text) && text.replace(DANGLING, '')) text = text.replace(DANGLING, '');
  return text;
}

// ── 시각과 날짜 ──────────────────────────────────────────────────────────────
const LOCALE: Record<GuideLang, string> = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' };

function minutesOfDay(value: unknown): number | null {
  const m = typeof value === 'string' ? /^\s*(\d{1,2}):(\d{2})\s*$/.exec(value) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function clock(min: number | null, lang: GuideLang): string | null {
  if (min === null) return null;
  const text = new Intl.DateTimeFormat(LOCALE[lang], { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })
    .format(new Date(min * 60_000)).replace(/[\u202f\u00a0]/g, ' ');
  return lang === 'en' ? text.toLowerCase() : text;
}

/** "HH:MM" 을 손님 말의 시각으로("9:30 am"). 시각이 아니면 null. */
export const formatGuideTime = (value: unknown, lang: GuideLang) => clock(minutesOfDay(value), lang);

const DAY_MS = 86_400_000;
function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}

function dayNames(date: string | null, index: number, city: string, lang: GuideLang): { title: string; label: string } {
  const format = (options: Intl.DateTimeFormatOptions, locale = LOCALE[lang]) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
  const day = date ? format({ weekday: 'long' }) : formatDayLabel(lang, index + 1);
  const label = !date ? day
    : lang === 'en' ? format({ weekday: 'short', day: 'numeric', month: 'short' }, 'en-GB').replace(/,/g, '').replace('Sept', 'Sep')
      : format({ weekday: 'short', day: 'numeric', month: 'long' }).replace(/\s*\(/, lang === 'ko' ? ' (' : '(');
  const title = !city ? day : { en: `${day} in ${city}`, ko: `${city}의 ${day}`, ja: `${city}の${day}`, zh: `${city}的${day}` }[lang];
  return { title, label };
}

// ── 도시와 역 이름 ───────────────────────────────────────────────────────────
function cityKeyOf(text: string): string | null {
  const key: unknown = text ? resolveUiCityKey(text) : null;
  return typeof key === 'string' ? key : null; // 표가 보통 객체라 "constructor" 같은 글에는 함수가 나온다
}

function cityName(token: unknown, lang: GuideLang): string {
  const text = plainText(token);
  const key = cityKeyOf(text);
  return (key ? String(canonicalCityDisplayName(key, lang)) : text).replace(/^[a-z]/, (c) => c.toUpperCase());
}

/** 역 이름의 공식 로마자. 없으면 빈 글. */
function romanOf(text: string): string {
  const roman: unknown = romanizeStation(text, 'en');
  return typeof roman === 'string' ? roman : '';
}

// 역·공항·터미널 이름의 앞부분 가운데 도시 표에 없는 것. [영어, 일본어, 중국어]
const HUBS: Record<string, [string, string, string]> = {
  대전: ['Daejeon', '大田', '大田'], 동대구: ['Dongdaegu', '東大邱', '东大邱'], 청량리: ['Cheongnyangni', '清凉里', '清凉里'],
  가평: ['Gapyeong', '加平', '加平'], 춘천: ['Chuncheon', '春川', '春川'], 광주송정: ['Gwangju-Songjeong', '光州松汀', '光州松汀'],
  광주: ['Gwangju', '光州', '光州'], 여수EXPO: ['Yeosu Expo', '麗水エキスポ', '丽水世博'], 여수엑스포: ['Yeosu Expo', '麗水エキスポ', '丽水世博'],
  용산: ['Yongsan', '龍山', '龙山'], 수서: ['Suseo', '水西', '水西'], 광명: ['Gwangmyeong', '光明', '光明'],
  김포: ['Gimpo', '金浦', '金浦'], 김해: ['Gimhae', '金海', '金海'], 인천: ['Incheon', '仁川', '仁川'], 평창: ['Pyeongchang', '平昌', '平昌'],
};
const HUB_KIND: [RegExp, [string, string, string]][] = [
  // 공항의 여객터미널은 버스터미널이 아니다. 터미널 번호는 아래에서 T1, T2 로 붙인다.
  [/(?:국제)?공항(?:\s*제?\s*\d?\s*(?:여객)?\s*터미널)?$/, ['Airport', '空港', '机场']],
  [/(?:종합|시외|고속|공용)*버스터미널$|터미널$/, ['Bus Terminal', 'バスターミナル', '客运站']],
  [/역$/, ['Station', '駅', '站']],
];

/** 기차역·공항·버스터미널 이름을 손님 말로. 표에 없으면 로마자로 적는다. */
function hubName(value: unknown, lang: GuideLang): string {
  const text = plainText(value);
  if (lang === 'ko' || !HANGUL.test(text)) return text;
  const at = lang === 'en' ? 0 : lang === 'ja' ? 1 : 2;
  const kind = HUB_KIND.find(([re]) => re.test(text));
  if (!kind) return romanOf(text) || text;
  const base = text.replace(kind[0], '').trim();
  const cityKey = cityKeyOf(base);
  const local = Object.keys(HUBS).includes(base) ? HUBS[base][at] : cityKey ? cityName(cityKey, lang) : romanOf(base) || base;
  const gate = /공항\s*제?\s*(\d)\s*(?:여객)?\s*터미널$/.exec(text);
  return local + (at === 0 || !CJK.test(local) ? ' ' : '') + kind[1][at] + (gate ? ` T${gate[1]}` : '');
}

// ── 길 ──────────────────────────────────────────────────────────────────────
// driver(우리 차)는 내지 않는다: 저장된 플랜에는 "이날 예약한 차로 다닌다"는 자료가 없다.
const MODES = new Map<string, GuideMode>([
  ['walk', 'walk'], ['subway', 'transit'], ['bus', 'transit'], ['subway+bus', 'transit'], ['bus+subway', 'transit'],
  ['transit', 'transit'], ['public_transit', 'transit'], ['arex_express', 'transit'], ['taxi', 'ride'], ['car', 'ride'],
]);
// 숙소를 몰라 도시 한가운데에서 잰 길: 숙소의 길이 아니므로 시간도 수단도 쓰지 않는다.
const CENTER_ANCHOR = /center$/;

const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.round(v) > 0 ? Math.round(v) : null);

function lineLabel(step: Raw, lang: GuideLang): string | null {
  const ko = plainText(step.lineKo) || plainText(step.line);
  const saved = { ko, en: plainText(step.lineEn), ja: plainText(step.lineJa), zh: plainText(step.lineZh) }[lang];
  const text = saved && (lang === 'ko' || !HANGUL.test(saved)) ? saved : String(localizeLineName(ko, lang).display || '');
  if (!text) return null;
  const numbered = /(?:Line\s+(\d+)|(\d+)\s*(?:호선|号線|号线))(.*)$/i.exec(text);
  if (numbered) return `${numbered[1] || numbered[2]}${numbered[3]}`.trim();
  if (/AREX/.test(text)) return text.replace(/^.*\((AREX)\)/, '$1');
  return text.replace(/\s+Line(?=\s|$)/i, '').replace(/(.)선$/, '$1').trim() || text;
}

/** 역·정류장 이름을 손님 말로. 지하철은 로마자가 있고, 버스 정류장은 간판 그대로가 낫다(TransitArrow 와 같은 규칙). */
function stationLabel(step: Raw, side: 'from' | 'to', lang: GuideLang): string | null {
  const ko = plainText(step[side]);
  if (!ko || lang === 'ko') return ko || null;
  const local = lang === 'en' ? '' : plainText(step[`${side}${lang === 'ja' ? 'Ja' : 'Zh'}`]);
  const roman = step.mode === 'subway' ? plainText(step[`${side}Roman`]) || romanOf(ko) : '';
  return (local && !HANGUL.test(local) ? local : roman) || ko;
}

function exitNumber(value: unknown): string | null {
  const text = typeof value === 'number' ? String(value) : plainText(value);
  return /^\d{1,2}(?:-\d{1,2})?$/.test(text) ? text : null;
}

const MAX_STEPS = 4;
function buildSteps(value: unknown, lang: GuideLang): GuideStep[] {
  const steps: GuideStep[] = [];
  for (const step of list(value).filter(isRaw)) {
    const kind = step.mode === 'subway' || step.mode === 'bus' || step.mode === 'walk' ? step.mode : null;
    if (!kind) continue;
    const minutes = positive(step.duration);
    if (kind === 'walk') {
      if (minutes) steps.push({ kind, line: null, color: null, from: null, to: null, exit: null, minutes });
      continue;
    }
    const line = kind === 'bus' ? plainText(step.busNo) || null : lineLabel(step, lang);
    const color = plainText(step.routeColor);
    const [from, to] = [stationLabel(step, 'from', lang), stationLabel(step, 'to', lang)];
    if (!line && !from && !to) continue;
    steps.push({ kind, line, color: /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null, from, to, exit: exitNumber(step.toExit), minutes });
  }
  if (steps.length <= MAX_STEPS) return steps;
  // 넘치면 걷는 것만 뺀다. 타고 내리는 곳은 하나도 빼지 않는다: 마지막 환승이 빠지면 엉뚱한 역에서 내린다.
  const ends = steps.filter((s, i) => s.kind !== 'walk' || i === 0 || i === steps.length - 1);
  return ends.length <= MAX_STEPS ? ends : steps.filter((s) => s.kind !== 'walk');
}

type Spot = [number, number];
/** 저장된 [위도, 경도] 길을 지도가 쓰는 [경도, 위도] 로. 한국 밖의 점이 하나라도 있으면 쓰지 않는다. */
function pathOf(value: unknown): Spot[] | null {
  const pairs = chunkPath(value);
  return pairs && pairs.every(([lat, lng]) => pointOf(lat, lng)) ? pairs.map(([lat, lng]): Spot => [lng, lat]) : null;
}
const spotAt = (value: unknown): Spot | null => { const p = pointOf(raw(value).lat, raw(value).lng); return p ? [p.lng, p.lat] : null; };
/** 옛 플랜(ODsay)은 타고 내리는 자리를 { x: 경도, y: 위도 } 로 저장했다. 지하철은 출구, 버스는 정류장. */
const oldSpotAt = (value: unknown): Spot | null => { const { x, y } = raw(value); return x && y ? spotAt({ lat: Number(y), lng: Number(x) }) : null; };

/** 지도에 그릴 길 조각들. 타는 조각은 하나도 빼지 않는다. */
function buildWays(value: unknown, lang: GuideLang): GuideWay[] {
  const ways: GuideWay[] = [];
  for (const step of list(value).filter(isRaw)) {
    const kind = step.mode === 'subway' || step.mode === 'bus' || step.mode === 'walk' ? step.mode : null;
    if (!kind) continue;
    const path = pathOf(step.path);
    const color = plainText(step.routeColor);
    ways.push({
      kind,
      line: kind === 'walk' ? null : kind === 'bus' ? plainText(step.busNo) || null : lineLabel(step, lang),
      color: kind !== 'walk' && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null,
      from: kind === 'walk' ? null : stationLabel(step, 'from', lang),
      to: kind === 'walk' ? null : stationLabel(step, 'to', lang),
      exit: kind === 'walk' ? null : exitNumber(step.toExit),
      path,
      start: path ? path[0] : spotAt(step.fromPoint) || oldSpotAt(step.fromCoord) || oldSpotAt(step.fromExitCoord),
      end: path ? path[path.length - 1] : spotAt(step.toPoint) || oldSpotAt(step.toCoord) || oldSpotAt(step.toExitCoord),
    });
  }
  return ways;
}

function links(mode: GuideMode, from: MapSpot | null, to: MapSpot | null): Pick<GuideLeg, 'naverUrl' | 'googleUrl'> {
  if (!to) return { naverUrl: null, googleUrl: null };
  const same = from && from.lat !== null && from.lng !== null && to.lat !== null && to.lng !== null
    && isSameSpot(from.lat, from.lng, to.lat, to.lng);
  const start = same ? null : from;
  return {
    naverUrl: naverUrl(start, to, mode === 'walk' ? 'walk' : mode === 'ride' ? 'car' : 'transit'),
    googleUrl: googleUrl(start, to),
  };
}

function buildLeg(value: unknown, from: MapSpot | null, to: MapSpot | null, lang: GuideLang, stale = false): GuideLeg {
  const leg = raw(value);
  const dead = stale || leg._stale === true || leg._failed === true || leg._from_removed === true
    || CENTER_ANCHOR.test(String(leg.anchor_source || ''));
  const method = String(leg.method || '').toLowerCase();
  const mode: GuideMode = (!dead && MODES.get(method)) || 'none';
  // 좌표도 없이 25분으로 채운 값은 짐작도 아니다.
  const blind = leg._blind_fallback === true || leg.source === 'blind_25_no_coords';
  const minutes = mode === 'none' || blind ? null : positive(leg.est_min);
  const start = from && to && from.lat !== null && from.lng !== null ? pointOf(from.lat, from.lng) : null;
  return {
    mode,
    minutes,
    estimated: mode !== 'none' && !isMeasuredTransitSource(leg.source),
    steps: mode === 'transit' ? buildSteps(leg.steps_detail, lang) : [],
    ...(start ? { start: [start.lng, start.lat] as Spot } : {}),
    ...(start && (mode === 'transit' || mode === 'walk') ? { ways: buildWays(leg.steps_detail, lang) } : {}),
    ...links(mode, from, to),
    fromHere: links('transit', null, to),
    train: null,
  };
}

function buildCityLeg(move: Raw, to: MapSpot | null, lang: GuideLang): GuideLeg | null {
  const by = String(move.mode || move.method || '');
  const kind = /ktx|srt|itx|train|rail|mugunghwa|saemaeul|기차|열차/i.test(by) ? 'train'
    : /(?<![a-z])bus(?![a-z])|(?:airport|express|intercity|city|shuttle)[_-]?bus|coach|limousine|버스/i.test(by) ? 'bus' : /air|flight|plane|항공/i.test(by) ? 'plane' : null; // "Airport Limousine Bus" 는 버스, "Air Busan" 은 비행기다
  const end = (station: unknown, display: unknown, city: unknown) => hubName(station, lang) || cityName(display, lang) || cityName(city, lang);
  const start = end(move.from_station, move.from_city_display, move.from_city);
  const goal = end(move.to_station, move.to_city_display, move.to_city);
  if (!kind || !start || !goal) return null;
  const board = plainText(move.from_station);
  const trip = { from: start, to: goal, depart: formatGuideTime(move.recommended_depart, lang), arrive: formatGuideTime(move.arrival_at, lang) };
  return {
    mode: kind === 'train' ? 'train' : 'none',
    minutes: positive(move.est_min) || positive(move.duration_min),
    // 플랜의 기차 시각은 시간표를 읽은 것이 아니라 첫 장소에 맞춰 거꾸로 센 값이다(depart_estimated 가 false 여도). 늘 "약".
    estimated: true,
    steps: [],
    ...links('train', null, to), // 역에서 내린 뒤 여는 링크라 출발지는 지금 있는 곳
    fromHere: links('train', null, to),
    // 타기 전에는 타는 역으로만 안내한다. 역 이름이 없으면(도시 이름뿐이면) 단추를 두지 않는다.
    boarding: board ? { name: start, ...links('train', null, { lat: null, lng: null, name: board, query: board }) } : null,
    train: kind === 'train' ? trip : null,
    ...(kind === 'train' ? {} : { move: { by: kind, ...trip } }),
  };
}

// ── 장소 ────────────────────────────────────────────────────────────────────
const CAFE_KINDS = ['cafe', 'dessert', 'bakery', 'coffee'];
const EAT_KINDS = ['food', 'restaurant', 'dining', 'meal', 'bar', 'pub', 'street_food', 'streetfood', 'food_stall', 'food_court', 'snack', 'snacks', 'eatery'];
const STAY_KINDS = ['lodging', 'hotel', 'accommodation'];
const categoryOf = (stop: Raw) => String(stop.category || '').toLowerCase();
const isStay = (stop: Raw) => STAY_KINDS.includes(categoryOf(stop));

function kindOf(stop: Raw): GuideKind {
  const category = categoryOf(stop);
  if (STAY_KINDS.includes(category)) return 'stay';
  if (isAirportStop(stop as Parameters<typeof isAirportStop>[0])) return 'airport';
  return CAFE_KINDS.includes(category) ? 'cafe' : EAT_KINDS.includes(category) ? 'eat' : 'place';
}

function actOf(kind: GuideKind, category: string): GuideAct {
  if (kind === 'eat') return 'eat';
  if (kind !== 'place') return 'rest';
  if (/shopping|market|store/.test(category)) return 'shop';
  if (/spa|wellness|jjimjilbang/.test(category)) return 'rest';
  return /nature|park|beach|trekking|trail|hiking|running/.test(category) ? 'walk' : 'see';
}

/** 손님에게 갈 수 있는 글 칸(옛 플랜의 칸 포함) — 식이 이야기가 있는지만 본다. */
const NOTE_FIELDS = ['tip', 'tip_en', 'entry_fee_note', 'reservation_note'];
const NAME_FIELDS = ['display_name', 'name_en', 'name', 'name_ko'];
function displayName(stop: Raw, lang: GuideLang): string {
  if (lang === 'ko' && HANGUL.test(koreanName(stop))) return koreanName(stop);
  return plainText(sanitizeStopName(firstText(...NAME_FIELDS.map((f) => stop[f])), lang));
}
/** 한글 이름만 남긴다. 다만 "BIFF 광장", "해운대 SEA LIFE" 처럼 이름의 일부인 큰 글자 낱말은 두고, 덧붙인 로마자 이름("경복궁 Gyeongbokgung")만 뺀다. */
function koreanPart(text: string): string {
  const cut = plainText(sanitizeStopName(text, 'ko'));
  if (/[|/ㅣ│]/.test(text) || !HANGUL.test(cut)) return cut;
  const words = text.split(' ').filter((word) => !/[A-Za-z]/.test(word) || HANGUL.test(word) || /^[A-Z][A-Z0-9&'.-]{1,9}$/.test(word));
  const kept = words.join(' ');
  return /[A-Z]{2}/.test(kept) && kept !== cut && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(kept) ? kept : cut;
}
function koreanName(stop: Raw): string {
  const names = ['name', 'name_ko', 'display_name'].map((field) => plainText(stop[field])).filter(Boolean);
  const korean = names.find((n) => HANGUL.test(n));
  return korean ? koreanPart(korean) : names[0] || '';
}

const koreanAddress = (...values: unknown[]): string | null => values.map(plainText).find((a) => HANGUL.test(a)) || null;

/** 한국 안의 좌표만. 0,0 이나 뒤집힌 좌표는 모르는 것으로 본다. */
function pointOf(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  return typeof lat === 'number' && typeof lng === 'number' && lat >= 32 && lat <= 39.5 && lng >= 123.5 && lng <= 132.5 ? { lat, lng } : null;
}

/** 기사님이 찾아갈 수 있는 번지까지 있는 주소인가. "명동2가", "을지로3가"의 숫자는 번지가 아니다. */
export const hasStreetNumber = (address: string) => /(?:로|길|동|가|리)\s*\d+(?:-\d+)*(?![\d가-힣·.-])|\d번지/.test(address);
// 도시의 대략의 네모(위도 둘, 경도 둘). 숙소 주소와 길 자료의 좌표가 서로 다른 도시인지만 본다.
const CITY_BOX: [RegExp, number, number, number, number][] = [
  [/^서울/, 37.4, 37.72, 126.75, 127.2], [/^부산/, 34.85, 35.42, 128.7, 129.35], [/^제주/, 33, 34.1, 126, 127.1], [/^인천/, 36.9, 38, 124.5, 126.85], [/^대구/, 35.6, 36.35, 128.3, 128.8],
];
const sameCity = (point: { lat: number; lng: number } | null, address: string | null) => {
  const box = point && address && CITY_BOX.find(([city]) => city.test(address));
  return box && point && (point.lat < box[1] || point.lat > box[2] || point.lng < box[3] || point.lng > box[4]) ? null : point;
};
/** 길 자료가 다른 도시의 숙소에서 잰 것인가. 그러면 시간과 갈아타는 곳도 쓰지 않는다. */
const fromOtherCity = (leg: Raw, address: string | null) => {
  const anchor = pointOf(leg.anchor_lat, leg.anchor_lng);
  return anchor !== null && sameCity(anchor, address) === null;
};

// 식이를 말하는 글("matched to diet" 같은 코스 글 포함).
const DIET_TALK = /halal|haram|muslim|vegan|vegetarian|plant[- ]based|allerg|gluten|dietary|\bdiets?\b|할랄|무슬림|비건|채식|알레르기|알러지|글루텐|식이\s?(?:제약|제한|조건|요법|선호)|ハラール|ハラル|ムスリム|ヴィーガン|ビーガン|ベジタリアン|アレルギー|グルテン|食事制限|清真|穆斯林|纯素|純素|素食|过敏|過敏|麸质|饮食(?:偏好|要求|限制)/i;
// 음식 주의는 글에서 찾아내지 않는다. 낱말과 재료 이름으로 골라 보니 늘 놓치는 말이 있었고, 그때 추천과 주문 문구가 주의보다 앞에 섰다(검사 여섯 번).
// 그래서 모든 식당에서 똑같이: 첫 화면에 "먼저 직원에게 물어보세요", 추천 메뉴와 권하는 한 줄은 없음, 플랜의 글은 "플랜에 적힌 글, 확인 안 됨"으로 더 보기에 그대로.
// 코스 자료가 동네 소개 끝에 기계로 붙인 꼬리("matched to diet"). 맞췄다는 뜻이 될 수 있고 주의도 아니어서 이 꼬리만 떼어 낸다.
const COURSE_TAIL = /[\s,]*[(（]?\s*(?:(?<!\bnot )matched (?:to|by) (?:dietary needs|diet)|(?:중\s*)?식이 제약 매칭|[をと]?食事制限と?マッチング|按饮食偏好匹配)\s*[)）]?(?=\s*[.。]?\s*$)/i;
const noteText = (value: unknown) => plainText(value).replace(COURSE_TAIL, '').replace(/^[\s.。]+$/, '').replace(/\s+[\u2013\u2014]+\s+/g, ', ');
const isEating = (kind: GuideKind) => kind === 'eat' || kind === 'cafe';
/** 이 장소의 글 어디든 식이 이야기가 있는가. 가린 식당의 글은 우리가 쓴 안내라 세지 않는다. */
const talksDiet = (stop: Raw) => stop._no_place !== true && NOTE_FIELDS.some((field) => DIET_TALK.test(noteText(stop[field])));

// 첫 화면에 통째로 둘 수 있는 길이(라틴 글자 70자, 한글과 한자 39자). 화면은 이 글을 줄이거나 자르지 않는다. 공항과 숙소는 그림이 없어 조금 길어도 된다.
const ROW_WIDTH = 630;
const LONG_ROW_WIDTH = 900;
const won = (krw: number) => `₩${Math.round(krw).toLocaleString('en-US')}`;

function wordsFor(stop: Raw, kind: GuideKind, act: GuideAct, until: string | null, lang: GuideLang): Pick<GuidePlace, 'rows' | 'more' | 'alert'> {
  const c = GUIDE_COPY[lang];
  const eating = isEating(kind);
  const rows: GuidePlace['rows'] = [];
  const more: GuidePlace['more'] = [];
  const add = (label: string, value: string) => { if (value) more.push({ label, value }); };
  // 가린 식당의 글은 "숨겼습니다" 안내라 그대로 둔다.
  const tip = stop._no_place === true ? plainText(stop.tip) : noteText(stop.tip || stop.tip_en);
  const hidden = stop._no_place === true;
  // 서버 등급 가운데 "인증 아님"을 알리는 두 문구만 옮긴다. 인증했다는 문구는 싣지 않는다.
  const unproven = [...new Set(list(stop.dietary_evidence).map((e) => raw(e).verification_status))].filter((s) => s === 'muslim_friendly' || s === 'vegan_options');
  const mentioned = talksDiet(stop);
  const alerts = !eating ? [mentioned ? c.foodNote : ''] : hidden ? [tip]
    : [unproven.includes('muslim_friendly') ? c.notHalalCertified : '', unproven.includes('vegan_options') ? c.notVeganPlace : '', mentioned ? c.foodNote : c.askStaff, stop.verified === false ? c.notChecked : ''];
  const alert = alerts.filter(Boolean).join(' ') || null;
  const [first, second, fees, booking] = NOTE_FIELDS.map((field) => noteText(stop[field]));
  const both = [...new Set([first, second].filter(Boolean))]; // 두 칸(tip, tip_en)의 글이 다르면 둘 다 싣는다
  // 글을 잘라 앞부분만 내세우지 않는다: 이 장소에 적힌 글이 짧은 도움말 하나뿐일 때만 첫 화면에 둔다. 아니면 권하는 말과 주의가 갈라진다("만두를 드셔 보세요. 땅콩이 들었어요").
  const plain = kind === 'airport' || kind === 'stay';
  const shown = !eating && !hidden && !alert && both.length === 1 && !fees && !booking && widthOf(both[0]) <= (plain ? LONG_ROW_WIDTH : ROW_WIDTH);
  if (shown) rows.push({ label: plain ? c.tipLabel : act === 'see' ? c.seeLabel : c.doLabel, value: both[0] });
  if (until && kind !== 'airport') rows.push({ label: c.stayLabel, value: c.stayUntil(until) });

  if (hidden) add(c.checkLabel, tip);
  else if (eating) for (const text of new Set([booking, fees, ...both])) add(c.planSays, text); // 예약 안내에 주의가 많아 먼저
  else if (!shown) for (const text of both) add(mentioned ? c.planSays : c.tipLabel, text);
  const fee = stop.entry_fee_krw;
  const feeNote = eating ? '' : fees;
  const feeText = typeof fee === 'number' && Number.isFinite(fee) && fee > 0 ? won(fee) : fee === 0 && kind === 'place' ? c.free : '';
  add(c.entryLabel, [feeText, feeNote].filter(Boolean).join('. '));
  const bookNote = eating ? '' : booking;
  if (stop.reservation_required === true) {
    add(c.bookLabel, [c.bookFirst, bookNote, plainText(stop.reservation_phone)].filter(Boolean).join('. '));
  } else {
    add(c.bookLabel, bookNote);
  }
  if (eating) {
    add(c.mealLabel, c.mealCost);
    if (!hidden) {
      add(c.checkLabel, c.askStaff);
      add(c.hoursLabel, c.checkHours);
      for (const status of unproven) add(c.checkLabel, describeDietaryEvidence(status as string, lang));
      if (stop.verified === false) add(c.checkLabel, c.unverified);
    }
  }
  return { rows: rows.slice(0, 2), more, alert };
}

const SAY: Record<GuideLang, { sound: string; meaning: string }> = {
  en: { sound: 'mon meong-neun ge i-sseo-yo', meaning: "There is something I can't eat" },
  ko: { sound: '몬 멍는 게 이써요', meaning: '못 먹는 음식이 있다고 알리는 말이에요' },
  ja: { sound: 'モン モンヌン ゲ イッソヨ', meaning: '食べられないものがあります' },
  zh: { sound: 'mon meong-neun ge i-sseo-yo', meaning: '我有不能吃的东西' },
};

function buildPlace(stop: Raw, lang: GuideLang): GuidePlace {
  const kind = kindOf(stop);
  const act = actOf(kind, categoryOf(stop));
  const hidden = stop._no_place === true;
  const name = displayName(stop, lang) || koreanName(stop) || GUIDE_COPY[lang].unnamed;
  const start = minutesOfDay(stop.start_time);
  const stay = positive(stop.stay_min);
  const planned = minutesOfDay(stop.end_time);
  const end = planned !== null ? planned : start !== null && stay && start + stay < 1440 ? start + stay : null;
  const ends = end !== null && end !== start ? clock(end, lang) : null;
  const until = ends && planned === null ? GUIDE_COPY[lang].about(ends) : ends; // 우리가 더해 본 시각은 "약"
  const point = hidden ? null : pointOf(stop.lat, stop.lng);
  return {
    key: '',
    kind,
    act,
    name,
    short: shortName(name, kind === 'eat' || kind === 'cafe' ? MEAL_WIDTH : SHORT_WIDTH), // 식당 이름은 덜 자른다: 첫 낱말만 남으면 동네 이름처럼 읽힌다
    nameKo: hidden ? '' : koreanName(stop),
    time: clock(start, lang),
    until,
    lat: point ? point.lat : null,
    lng: point ? point.lng : null,
    addressKo: hidden ? null : koreanAddress(stop.address),
    photo: null,
    ...wordsFor(stop, kind, act, until, lang),
    say: !hidden && isEating(kind) ? { ko: '못 먹는 게 있어요', ...SAY[lang] } : null,
  };
}

const STAY_WORDS = ['숙소', 'stay', 'your stay', 'hotel', '宿泊先', '住宿', '住处'];
const isStayWord = (name: string) => STAY_WORDS.includes(name.trim().toLowerCase());

/** 돌아갈 숙소. 이름이 "숙소"뿐이고 주소도 좌표도 없으면 가린 숙소다(카드도 링크도 없음). */
function buildStay(stop: Raw, day: Raw, input: Raw, leg: Raw, lang: GuideLang): GuidePlace {
  const lodging = raw(day.lodging);
  const byCity = raw(input.hotelByCity)[String(day.city || '').trim().toLowerCase()];
  const known = !CENTER_ANCHOR.test(String(leg.anchor_source || ''));
  const anchor = known ? leg.anchor_label : '';
  // 그날 자료 안에서만, 번지까지 있는 주소를 먼저. 다른 날의 숙소 주소로 번지를 채우지 않는다(같은 길의 다른 호텔로 간다).
  const address = [stop.address, lodging.address].map(plainText).find((a) => HANGUL.test(a) && hasStreetNumber(a)) || koreanAddress(stop.address, lodging.address);
  const point = pointOf(stop.lat, stop.lng) || (known ? sameCity(pointOf(leg.anchor_lat, leg.anchor_lng), address) : null);
  // 여행 전체에 하나 적힌 숙소는 다른 도시의 것일 수 있다: 그날 주소를 알면 쓰지 않는다(기사님 종이에 두 도시가 함께 보이지 않게).
  const wholeTrip = address ? '' : firstText(input.hotel_address, input.recommended_zone_address);
  const named = displayName(stop, lang) || firstText(lodging.name, lodging.address, byCity, wholeTrip, anchor, address);
  const hidden = (!named || isStayWord(named)) && !point && !address;
  const name = !named || isStayWord(named) ? GUIDE_COPY[lang].yourStay : named;
  const korean = [koreanName(stop), lodging.name, byCity, ...(address ? [] : [input.hotel_address, anchor])].map(plainText).find((n) => HANGUL.test(n) && !isStayWord(n));
  return {
    key: '', kind: 'stay', act: 'rest', name, short: shortName(name),
    nameKo: hidden ? '' : korean || address || (isStayWord(named) ? '' : named),
    time: formatGuideTime(stop.start_time, lang), until: null,
    lat: point ? point.lat : null, lng: point ? point.lng : null,
    addressKo: address, photo: null, rows: [], more: [], alert: null, say: null,
  };
}

// ── 하루와 여행 ──────────────────────────────────────────────────────────────
/** 지도에 넘길 곳. 가린 곳은 null. 좌표가 없으면 플랜의 도시를 앞에 붙여 찾는다(다른 도시의 같은 이름을 피한다). */
function spotOf(place: GuidePlace, cityKo: string): MapSpot | null {
  if (!place.nameKo && place.lat === null) return null;
  const name = place.nameKo || place.name;
  const elsewhere = Boolean(place.addressKo && cityKo && !place.addressKo.includes(cityKo));
  const plain = !cityKo || elsewhere || place.kind === 'airport' || name.includes(cityKo) || !HANGUL.test(name);
  return { lat: place.lat, lng: place.lng, name, query: plain ? name : `${cityKo} ${name}` };
}

/** 이 날의 도시. 날에 적혀 있지 않으면 여행의 도시가 하나일 때 그것. */
function cityOfDay(day: Raw, input: Raw): string {
  const regions = list(input.regions).filter((r) => typeof r === 'string');
  return plainText(day.city) || (regions.length === 1 ? plainText(regions[0]) : '') || (regions.length ? '' : plainText(input.area));
}
export function guideCities(plan: PlanDocument): string[] {
  const input = raw(raw(plan).input);
  return list(raw(raw(plan).itinerary).days).map((day) => cityOfDay(raw(day), input));
}

function buildDay(value: unknown, index: number, plan: { input: Raw; itinerary: Raw; date: string | null; lang: GuideLang }): GuideDay {
  const { input, lang } = plan;
  const day = raw(value);
  const date = isoDate(day.date) || plan.date;
  const cityToken = cityOfDay(day, input);
  const cityKo = cityKeyOf(cityToken) ? cityName(cityToken, 'ko') : HANGUL.test(cityToken) ? cityToken : '';

  // 하루 앞뒤의 숙소 칸은 장소가 아니다(나가고 돌아오는 표시).
  const stops = list(day.stops).filter(isRaw);
  let first = 0;
  let last = stops.length - 1;
  while (first <= last && isStay(stops[first])) first += 1;
  while (last >= first && isStay(stops[last])) last -= 1;
  const visits = stops.slice(first, last + 1);
  const leaving = first > 0 ? stops[first - 1] : null;
  const tail = stops[stops.length - 1];
  const returning = tail && isStay(tail) ? tail : null; // 하루가 숙소뿐이어도 그 숙소가 돌아갈 곳이다

  const places = visits.map((stop) => buildPlace(stop, lang));
  const seen = new Map<string, number>();
  places.forEach((place, i) => {
    const base = visits[i]._no_place === true ? 'meal' : place.nameKo || (place.kind === 'stay' ? 'stay' : `stop${i + 1}`);
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    place.key = `d${index + 1}:${base}${count > 1 ? `#${count}` : ''}`;
  });
  const spots = places.map((place) => spotOf(place, cityKo));

  const move = isRaw(day.intercity_transit) ? day.intercity_transit : null;
  const legs = visits.map((stop, i) => {
    const city = i === 0 && move ? buildCityLeg(move, spots[0], lang) : null;
    if (city) return city;
    const saved = isRaw(stop.transit_from_prev) ? stop.transit_from_prev : i === 0 ? raw(day.lodging_to_first) : {};
    let from: MapSpot | null = i > 0 ? spots[i - 1] : null;
    if (i === 0 && !move) {
      const stay = buildStay(raw(leaving), day, input, saved, lang);
      from = stay.lat === null ? null : spotOf(stay, cityKo);
    }
    return buildLeg(saved, from, spots[i], lang, stop._stale_transit === true);
  });

  // 숙소로 돌아가는 길. 공항에서 끝나는 날은 숙소 칸이 뒤에 있을 때만 있다.
  const lastVisit = places[places.length - 1];
  let home: GuideDay['home'] = null;
  const guide = raw(plan.itinerary.arrival_guide);
  const arriving = index === 0 && (!lastVisit || (places.length === 1 && lastVisit.kind === 'airport'));
  // 첫날이 공항뿐이면 숙소 가는 길은 도착 안내에만 있다.
  const fromAirport = arriving && places.length === 1 && isRaw(guide.route_to_hotel);
  if (returning || fromAirport || (isRaw(day.last_to_lodging) && places.length > 0 && lastVisit.kind !== 'airport')) {
    const saved = [day.last_to_lodging, raw(returning).transit_from_prev, arriving ? guide.route_to_hotel : null].find(isRaw) || {};
    const place = buildStay(raw(returning), day, input, saved, lang);
    place.key = `d${index + 1}:home`;
    const to = spotOf(place, cityKo);
    const city = places.length === 0 && move ? buildCityLeg(move, to, lang) : null;
    home = { place, leg: city || buildLeg(saved, spots[spots.length - 1] || null, to, lang, fromOtherCity(saved, place.addressKo)) };
  }
  return { index, date, ...dayNames(date, index, cityName(cityToken, lang), lang), places, legs, home };
}

const LANGS: GuideLang[] = ['en', 'ko', 'ja', 'zh'];

/**
 * @param plan planForGuest 를 거친(식이를 거른) 플랜. 가린 공유 플랜도 된다.
 * @param options.now 지금은 쓰지 않는다. 오늘을 고르는 일은 pickStartDay 가 한다.
 */
export function buildGuidePlan(plan: PlanDocument | null | undefined, options: { planId: string; lang: GuideLang | string; now?: Date }): GuidePlan {
  const lang = LANGS.find((l) => l === options.lang) || 'en';
  const itinerary = raw(raw(plan).itinerary);
  const input = raw(raw(plan).input);
  const days = list(itinerary.days);
  // 여행 시작일(startDate, inclusive)은 첫날 그 자체다. 가운데 날의 날짜가 비면 첫날에서 센다.
  const begin = isoDate(raw(days[0]).date) || isoDate(input.startDate);
  const dateAt = (i: number) => (begin ? new Date(Date.parse(begin) + i * DAY_MS).toISOString().slice(0, 10) : null);
  return {
    planId: options.planId,
    lang,
    days: days.map((day, i) => buildDay(day, i, { input, itinerary, date: dateAt(i), lang })),
  };
}

/** 처음 펼칠 날: 여행 중이면 한국 날짜로 오늘, 아니면 첫날. */
export function pickStartDay(guide: GuidePlan, now: Date = new Date()): number {
  if (!Number.isFinite(now.getTime())) return 0;
  const today = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const at = guide.days.findIndex((day) => day.date === today);
  return at < 0 ? 0 : at;
}
