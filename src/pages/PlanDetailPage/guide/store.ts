// 하루 안내가 이 휴대폰에만 남기는 것: 찍은 도장과 손님이 넣은 사진. 서버로 보내지 않는다. 저장이 막혀도 화면은 그대로 돈다.
// 한 휴대폰을 여럿이 쓸 수 있어 사람마다 칸을 나눈다.
//  - 로그인: 사진도 도장도 그 계정의 칸에 남는다.
//  - 초대 링크나 로그인 안 한 사람: 같은 휴대폰에서 다른 사람이 같은 링크를 열 수 있으므로 모두 이 창에만 두고, 창을 닫으면 지워진다.
//    다시 열면 첫 장소부터지만, 수첩에서 지금 갈 곳을 누르면 이어진다.
import type { GuideDay } from './types';

/** 이 플랜을 보는 사람의 칸. planId 와 함께 저장 이름이 된다. */
export interface GuideOwner { planId: string; who: string }

/** 되돌릴 수 없는 짧은 글(cyrb53). 저장 이름에 계정 번호나 초대 링크의 열쇠를 그대로 적지 않으려고 쓴다. */
function shortHash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** 로그인한 사람은 계정마다, 초대 링크로 온 사람은 링크마다 다른 칸. 둘 다 없으면 빈 글. */
export function guideWho(uid: string | null | undefined, token: string | null | undefined): string {
  return uid ? `u${shortHash(`${uid}:guide`)}` : token ? `t${shortHash(`${token}:guide`)}` : '';
}

const signedIn = (own: GuideOwner) => own.who.startsWith('u');
/** 로그인한 사람의 것만 이 휴대폰에 남긴다. */
const shelf = (own: GuideOwner): Storage => (signedIn(own) ? localStorage : sessionStorage);
const stampKey = (own: GuideOwner) => `plan-guide:${own.who || 'visitor'}:${own.planId}`;
const trailKey = (own: GuideOwner) => `plan-guide-trail:${own.who || 'visitor'}:${own.planId}`;
const photoKey = (own: GuideOwner, place: string) => `plan-guide-photo:${own.who || 'visitor'}:${own.planId}:${place}`;

export interface OwnPhoto { src: string; width: number; height: number }

/** 저장이 막혔거나 가득 찬 휴대폰에서도 페이지를 닫기 전까지는 도장, 서 있는 곳, 사진이 남게. */
const held = new Map<string, string>();
function read<T>(where: () => Storage, key: string): T | null {
  try { return JSON.parse(held.get(key) || where().getItem(key) || 'null') as T | null; } catch { return null; }
}
/** 가득 찼거나 막히면 false: 이 페이지가 열려 있는 동안만 남는다. */
function write(where: () => Storage, key: string, value: unknown): boolean {
  const text = JSON.stringify(value);
  try { where().setItem(key, text); held.delete(key); return true; } catch { held.set(key, text); return false; }
}

/** 한국 날짜로 오늘. */
export function koreaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

const NIGHT_MS = 5 * 3_600_000;
/** 여행하는 그날인지. 자정을 넘겨 끝나는 밤(새벽 다섯 시 전)도 그날로 친다. 날짜를 모르는 플랜은 늘 그날로 본다. */
const isThatDay = (day: GuideDay, today: () => string) => day.date === null || day.date === today() || day.date === koreaToday(new Date(Date.now() - NIGHT_MS));
/** 도장은 그날에만 저장한다. 여행 전에 미리 넘겨 본 것은 다음에 열 때 남지 않는다. */
export function createStamps(own: GuideOwner, today: () => string = koreaToday) {
  const saved = read<unknown>(() => shelf(own), stampKey(own));
  const done = new Set<string>(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : []);
  const kept = new Set(done);
  return {
    has: (key: string) => done.has(key),
    /** 찍은 차례대로. */
    order: () => [...done],
    add: (key: string, day: GuideDay) => {
      done.add(key);
      if (!isThatDay(day, today)) return;
      kept.add(key);
      write(() => shelf(own), stampKey(own), [...kept]);
    },
  };
}

interface Step { at?: string; landed?: true }
/** 날마다 지금 서 있는 곳(도착을 누르고 아직 도장은 찍지 않은 곳)과 기차에서 내렸는지. 화면을 닫았다 열어도 출발지가 틀리지 않게, 도장처럼 그날에만 저장한다.
 *  날짜를 모르는 플랜은 여행 전에 미리 넘겨 본 것과 가를 수 없어 이 창에만 둔다. */
export function createTrail(own: GuideOwner, today: () => string = koreaToday) {
  const load = (where: () => Storage, key: string): Record<string, Step> => {
    const saved = read<Record<string, Step>>(where, key);
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  };
  const dated = { where: () => shelf(own), key: trailKey(own), kept: load(() => shelf(own), trailKey(own)) };
  const undated = { where: () => sessionStorage, key: `${trailKey(own)}:undated`, kept: load(() => sessionStorage, `${trailKey(own)}:undated`) };
  const now = new Map<string, Step>(Object.entries({ ...dated.kept, ...undated.kept }).filter(([, step]) => Boolean(step) && typeof step === 'object'));
  const name = (day: GuideDay) => day.date || `day${day.index}`;
  const put = (day: GuideDay, step: Step) => {
    now.set(name(day), step);
    if (!isThatDay(day, today)) return;
    const book = day.date === null ? undated : dated;
    book.kept[name(day)] = step;
    write(book.where, book.key, book.kept);
  };
  return {
    at: (day: GuideDay): string | null => now.get(name(day))?.at || null,
    stand: (day: GuideDay, key: string | null) => put(day, { ...(now.get(name(day))?.landed ? { landed: true as const } : {}), ...(key ? { at: key } : {}) }),
    landed: (day: GuideDay): boolean => now.get(name(day))?.landed === true,
    /** 여행 전에 미리 넘겨 볼 때는 적지 않는다: 기차표를 다시 볼 수 있어야 한다. */
    land: (day: GuideDay) => { if (isThatDay(day, today)) put(day, { ...now.get(name(day)), landed: true }); },
  };
}

export function readOwnPhoto(own: GuideOwner, place: string): OwnPhoto | null {
  const photo = read<OwnPhoto>(() => shelf(own), photoKey(own, place));
  return photo && typeof photo.src === 'string' && photo.src.startsWith('data:image/jpeg') && photo.width > 0 && photo.height > 0 ? photo : null;
}
/** 다음에 열 때도 남으면 true. */
export function writeOwnPhoto(own: GuideOwner, place: string, photo: OwnPhoto): boolean {
  return write(() => shelf(own), photoKey(own, place), photo) && signedIn(own);
}
export function removeOwnPhoto(own: GuideOwner, place: string): void {
  held.delete(photoKey(own, place));
  try { shelf(own).removeItem(photoKey(own, place)); } catch { /* 막힘 */ }
}

const LONGEST = 1100;
/** 고른 사진을 이 휴대폰 안에서 줄인다. 읽지 못하면 null. */
export async function shrinkPhoto(file: File): Promise<OwnPhoto | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, LONGEST / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { src: canvas.toDataURL('image/jpeg', 0.8), width: canvas.width, height: canvas.height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
