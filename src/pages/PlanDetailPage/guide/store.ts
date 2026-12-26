// 하루 안내가 이 휴대폰에만 남기는 것: 찍은 도장과 손님이 넣은 사진. 서버로 보내지 않는다. 저장이 막혀도 화면은 그대로 돈다.
import type { GuideDay } from './types';

const stampKey = (planId: string) => `plan-guide:${planId}`;
const photoKey = (planId: string, place: string) => `plan-guide-photo:${planId}:${place}`;

export interface OwnPhoto { src: string; width: number; height: number }

function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) || 'null') as T | null; } catch { return null; }
}
function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 가득 찼거나 막힘: 이 페이지가 열려 있는 동안만 둔다 */ }
}
/** 저장이 막힌 휴대폰에서도 페이지를 닫기 전까지는 손님 사진이 보이게. */
const held = new Map<string, OwnPhoto>();

/** 한국 날짜로 오늘. */
export function koreaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

const NIGHT_MS = 5 * 3_600_000;
/** 도장은 그날에만 저장한다. 여행 전에 미리 넘겨 본 것은 다음에 열 때 남지 않는다. */
export function createStamps(planId: string, today: () => string = koreaToday) {
  const saved = read<unknown>(stampKey(planId));
  const done = new Set<string>(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : []);
  const kept = new Set(done);
  return {
    has: (key: string) => done.has(key),
    add: (key: string, day: GuideDay) => {
      done.add(key);
      // 자정을 넘겨 끝나는 밤(새벽 다섯 시 전)도 그날로 친다.
      if (day.date !== null && day.date !== today() && day.date !== koreaToday(new Date(Date.now() - NIGHT_MS))) return;
      kept.add(key);
      write(stampKey(planId), [...kept]);
    },
  };
}

export function readOwnPhoto(planId: string, place: string): OwnPhoto | null {
  const photo = held.get(photoKey(planId, place)) || read<OwnPhoto>(photoKey(planId, place));
  return photo && typeof photo.src === 'string' && photo.src.startsWith('data:image/jpeg') && photo.width > 0 && photo.height > 0 ? photo : null;
}
export function writeOwnPhoto(planId: string, place: string, photo: OwnPhoto): void {
  held.set(photoKey(planId, place), photo);
  write(photoKey(planId, place), photo);
}
export function removeOwnPhoto(planId: string, place: string): void {
  held.delete(photoKey(planId, place));
  try { localStorage.removeItem(photoKey(planId, place)); } catch { /* 막힘 */ }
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
