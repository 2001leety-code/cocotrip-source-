// 하루 안내가 이 휴대폰에만 남기는 것: 찍은 도장과 손님이 넣은 사진. 서버로 보내지 않는다. 저장이 막혀도 화면은 그대로 돈다.
// 한 휴대폰을 여럿이 쓸 수 있어 사람마다 칸을 나눈다. 누구인지 모르면(로그인도 초대 링크도 없음) 이 창을 닫을 때 지워진다.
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

const shelf = (own: GuideOwner): Storage => (own.who ? localStorage : sessionStorage);
const stampKey = (own: GuideOwner) => `plan-guide:${own.who || 'visitor'}:${own.planId}`;
const photoKey = (own: GuideOwner, place: string) => `plan-guide-photo:${own.who || 'visitor'}:${own.planId}:${place}`;

export interface OwnPhoto { src: string; width: number; height: number }

function read<T>(own: GuideOwner, key: string): T | null {
  try { return JSON.parse(shelf(own).getItem(key) || 'null') as T | null; } catch { return null; }
}
/** 가득 찼거나 막히면 false: 이 페이지가 열려 있는 동안만 남는다. */
function write(own: GuideOwner, key: string, value: unknown): boolean {
  try { shelf(own).setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
/** 저장이 막힌 휴대폰에서도 페이지를 닫기 전까지는 손님 사진이 보이게. */
const held = new Map<string, OwnPhoto>();

/** 한국 날짜로 오늘. */
export function koreaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

const NIGHT_MS = 5 * 3_600_000;
/** 도장은 그날에만 저장한다. 여행 전에 미리 넘겨 본 것은 다음에 열 때 남지 않는다. */
export function createStamps(own: GuideOwner, today: () => string = koreaToday) {
  const saved = read<unknown>(own, stampKey(own));
  const done = new Set<string>(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : []);
  const kept = new Set(done);
  return {
    has: (key: string) => done.has(key),
    /** 찍은 차례대로. */
    order: () => [...done],
    add: (key: string, day: GuideDay) => {
      done.add(key);
      // 자정을 넘겨 끝나는 밤(새벽 다섯 시 전)도 그날로 친다.
      if (day.date !== null && day.date !== today() && day.date !== koreaToday(new Date(Date.now() - NIGHT_MS))) return;
      kept.add(key);
      write(own, stampKey(own), [...kept]);
    },
  };
}

export function readOwnPhoto(own: GuideOwner, place: string): OwnPhoto | null {
  const photo = held.get(photoKey(own, place)) || read<OwnPhoto>(own, photoKey(own, place));
  return photo && typeof photo.src === 'string' && photo.src.startsWith('data:image/jpeg') && photo.width > 0 && photo.height > 0 ? photo : null;
}
/** 다음에 열 때도 남으면 true. */
export function writeOwnPhoto(own: GuideOwner, place: string, photo: OwnPhoto): boolean {
  held.set(photoKey(own, place), photo);
  return write(own, photoKey(own, place), photo) && own.who !== '';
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
