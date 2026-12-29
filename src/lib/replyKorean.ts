import { useEffect, useMemo, useState } from 'react';

/** /api/admin-reply-korean. 한국어 뜻은 이 탭의 메모리에만 두고 어디에도 저장하지 않는다. */
export type ReplyLanguage = 'en' | 'ja' | 'zh' | 'tw';
export type TokenSource = () => Promise<string>;
export const LANGUAGE_NAMES: Record<ReplyLanguage, string> = { en: '영어', ja: '일본어', zh: '중국어', tw: '중국어(대만 번체)' };

const known = new Map<string, string>();
const MAX_KNOWN = 300;
let enabled: Promise<boolean> | null = null;

/** 시험에서 탭을 새로 연 것처럼 되돌린다. */
export function forgetReplyKorean() { known.clear(); enabled = null; }

export function rememberKorean(text: string, korean: string) {
  if (!text.trim() || !korean.trim()) return;
  if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value as string);
  known.set(text, korean);
}

/** 여행 문의에 흔한 글자 가운데 번체와 간체의 모양이 다른 것(차례대로 짝). 대만과 홍콩 손님께 간체로 답하지 않으려고 센다. */
const TRADITIONAL = /[們個這麼時間請問嗎車機場點謝歡對從會給還開關飯錢價預約團韓國灣過幾歲覺電話號碼樣邊長東兩雙訂單費發飛與為無實應該經驗讓說聽見買賣]/g;
const SIMPLIFIED = /[们个这么时间请问吗车机场点谢欢对从会给还开关饭钱价预约团韩国湾过几岁觉电话号码样边长东两双订单费发飞与为无实应该经验让说听见买卖]/g;

/** 한국어면 'ko'. api/_shared/support-manual-draft.js customerLanguage 와 같은 셈. */
export function textLanguage(text: string): 'ko' | ReplyLanguage {
  const value = text.replace(/\S+(?:@|:\/\/)\S+/g, ' ');
  const count = (pattern: RegExp) => (value.match(pattern) || []).length;
  const [hangul, kana, han] = [count(/[\uAC00-\uD7A3]/g), count(/[\u3040-\u30FF]/g), count(/[\u4E00-\u9FFF]/g)];
  if (hangul + kana + han <= count(/[A-Za-zÀ-ÿ]+/g)) return 'en';
  if (hangul > kana + han) return 'ko';
  if (kana > 0) return 'ja';
  return count(TRADITIONAL) > count(SIMPLIFIED) ? 'tw' : 'zh';
}
/** 옮길 것이 있는 글인가. 숫자나 그림글자만 있는 글은 옮기지 않는다. */
export const isForeign = (text: string) => /\p{L}/u.test(text) && textLanguage(text) !== 'ko';

/** 내가 쓴 한국어에 있던 숫자 가운데 다시 옮긴 한국어에 없는 것. 뜻이 바뀐 것을 눈에 띄게 하려고 쓴다. */
export function missingNumbers(written: string, back: string): string[] {
  const numbers = (text: string) => (text.match(/\d[\d,.:]*/g) || []).map((value) => value.replace(/,/g, '').replace(/[.:]+$/, ''));
  const there = new Set(numbers(back));
  return [...new Set(numbers(written))].filter((value) => !there.has(value));
}

async function call<T>(token: TokenSource, body?: unknown, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (signal) signal.addEventListener('abort', stop, { once: true });
  const timer = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch('/api/admin-reply-korean', {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal,
      headers: { Authorization: `Bearer ${await token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json();
    if (!response.ok || !payload.ok) throw new Error('REPLY_KOREAN_FAILED');
    return payload.data as T;
  } finally { window.clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); }
}

/** 스위치 reply_korean_enabled 가 켜졌는지. 모르면 꺼진 것으로 보고 지금 화면을 그대로 둔다. */
export function useReplyKoreanEnabled(token: TokenSource | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!token) return;
    let live = true;
    if (!enabled) enabled = call<{ enabled: boolean }>(token).then((data) => data.enabled === true).catch(() => { enabled = null; return false; });
    void enabled.then((value) => { if (live) setOn(value); });
    return () => { live = false; };
  }, [token]);
  return on;
}

export const writeInLanguage = (token: TokenSource, korean: string, language: ReplyLanguage, signal: AbortSignal) =>
  call<{ text: string; korean: string | null }>(token, { action: 'write', korean, language }, signal);

export interface Meaning { korean: string | null; state: 'ready' | 'loading' | 'failed' }

const CHUNK_CHARS = 12_000;
const CHUNK_TEXTS = 40;

/** 글들의 한국어 뜻. 이미 아는 글은 다시 묻지 않고, 모르는 글은 모아서 묻는다. waitMs 는 고치는 동안 글자마다 묻지 않으려는 기다림. */
export function useKorean(texts: string[], token: TokenSource | null, waitMs = 0): { of: (text: string) => Meaning; retry: () => void } {
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const wanted = useMemo(() => [...new Set(texts.filter((text) => text.trim() && isForeign(text)))], [texts]);
  useEffect(() => {
    if (!token) return;
    const ask = wanted.filter((text) => !known.has(text) && !failed.has(text));
    if (!ask.length) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      const groups: string[][] = [[]];
      let size = 0;
      for (const text of ask) {
        if (size && (size + text.length > CHUNK_CHARS || groups[groups.length - 1].length >= CHUNK_TEXTS)) { groups.push([]); size = 0; }
        groups[groups.length - 1].push(text);
        size += text.length;
      }
      const bad: string[] = [];
      await Promise.all(groups.map(async (group) => {
        const korean = await call<{ korean: (string | null)[] }>(token, { action: 'meaning', texts: group }).then((data) => data.korean).catch(() => [] as (string | null)[]);
        group.forEach((text, i) => { const value = korean[i]; if (value) rememberKorean(text, value); else bad.push(text); });
      }));
      if (!live) return;
      if (bad.length) setFailed((before) => new Set([...before, ...bad]));
      setVersion((value) => value + 1);
    }, waitMs);
    return () => { live = false; window.clearTimeout(timer); };
  }, [failed, token, waitMs, wanted]);
  void version; // 뜻이 도착하면 다시 그린다
  return {
    of: (text) => {
      const korean = known.get(text);
      return korean ? { korean, state: 'ready' } : { korean: null, state: failed.has(text) ? 'failed' : 'loading' };
    },
    retry: () => setFailed(new Set()),
  };
}
