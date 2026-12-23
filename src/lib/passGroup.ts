// 올인원 패스에서 고른 인원과 큰 캐리어 수. 차터 화면에 다녀오면 페이지가 새로 그려지므로 페이지 밖(이 탭)에 둔다.
// 처음 값으로 돌아가면 스프린터가 스타리아 값으로 작아져 그대로 문의에 들어간다.
import { PASS_MAX_GUESTS } from '@/data/allInOnePass';

export interface PassGroup { guests: number; bags: number }

export const PASS_MAX_BAGS = 20;
const KEY = 'cocotrip_pass_group';
const START: PassGroup = { guests: 6, bags: 6 };
/** 저장이 막힌 브라우저에서만 쓴다. */
let fallback: PassGroup | null = null;

const within = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

export function readPassGroup(): PassGroup {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null') as Partial<PassGroup> | null;
    if (saved && within(saved.guests, 1, PASS_MAX_GUESTS) && within(saved.bags, 0, PASS_MAX_BAGS)) {
      return { guests: saved.guests, bags: saved.bags };
    }
  } catch { /* 막혔거나 깨진 값이면 아래로 */ }
  return fallback || START;
}

export function savePassGroup(group: PassGroup): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(group));
    fallback = null;
  } catch {
    fallback = group;
  }
}
