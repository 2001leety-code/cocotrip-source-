import { askServer, type Did } from '@/lib/didIt';

/** /api/admin-teach. 봇이 못 답한 질문에 태윤 님의 답을 가르친다. */
export type TeachLanguage = 'ko' | 'en' | 'ja' | 'zh';
export interface TeachQuestion { key: string; source: 'chat' | 'whatsapp' | 'email' | 'instagram'; createdAtMs: number; question: string; original: string; partly: boolean; reply: string; /** 배우지 않는 이야기면 그 까닭 */ closed: string }
export interface TeachItem { ask: string; askEn: string; answer: Record<TeachLanguage, string>; meaning: Record<'en' | 'ja' | 'zh', string> | null }
export interface TeachSay { code: string; key?: string; say: string; sentences?: string[] }
export interface TeachOther { id: string; revision?: number; ask: string; ko: string }
export interface TeachDraft { blocks: TeachSay[]; ticks: TeachSay[]; item: TeachItem | null; prepared?: { question: string; said: string }; compared?: boolean; against?: TeachOther[]; same?: TeachOther[] }
export interface Taught { id: string; revision: number; ask: string; askEn: string; answer: Record<TeachLanguage, string>; meaning: Record<'en' | 'ja' | 'zh', string>; on: boolean; /** manual = 매뉴얼을 고쳐 달라고 남긴 글. 봇은 쓰지 않는다 */ kind: 'answer' | 'manual'; mine: boolean;
  taughtAtMs: number; updatedAtMs: number; used: number; lastUsedAtMs: number | null; log: { atMs: number; what: string }[] }
export interface TeachList { enabled: boolean; more: boolean; questions: TeachQuestion[]; taught: Taught[] }

export const TEACH_SOURCES: Record<TeachQuestion['source'], string> = { chat: '채팅', whatsapp: '왓츠앱', email: '메일', instagram: '인스타' };
export const FOREIGN: [('en' | 'ja' | 'zh'), string][] = [['en', '영어'], ['ja', '일본어'], ['zh', '중국어']];
export const isLearned = (id: string) => id.startsWith('LEARN-');

const SAYS: Record<string, string> = {
  CHANGED: '다른 창에서 이미 처리하거나 고쳤어요. 지금 쓴 글은 그대로 있어요. 복사해 두고 목록을 다시 열어 주세요.',
  QUESTION_GONE: '손님의 글이 지워져서 이 질문은 이제 없어요. 질문을 직접 적으면 가르칠 수 있어요.',
  ANSWER_GONE: '이미 지워진 답이에요. 새로 읽어 주세요.',
  MAKE_FAILED: '네 언어로 다 옮기지 못했어요. 한 번 더 눌러 주세요.',
  TOO_MANY: '배운 답이 150개를 다 채웠어요. 안 쓰는 답을 꺼 주세요.',
  LLM_DAILY_LIMIT: '오늘 AI를 쓸 수 있는 만큼 다 썼어요. 내일 다시 눌러 주세요.',
  LLM_DISABLED: 'AI가 꺼져 있어 만들지 못했어요.',
  AI_FAILED: 'AI가 답하지 못했어요. 한 번 더 눌러 주세요.',
  BLOCKED: '가르칠 수 없는 말이 들어 있어요. 고쳐서 다시 만들어 주세요.',
  NOT_CONFIRMED: '눌러서 확인할 것이 남았어요.',
};
export function teachTrouble(did: Did) {
  const blocks = (did.json?.data as { blocks?: TeachSay[] } | undefined)?.blocks;
  return blocks?.map(block => block.say).join(' ') || SAYS[String(did.json?.code || '')] || '서버에 닿지 못했어요. 잠시 뒤 다시 눌러 주세요.';
}

type Token = () => Promise<string>;
export const teach = (token: Token, body: Record<string, unknown>) => askServer(token, '/api/admin-teach', 'POST', body);

export async function readTeach<T>(token: Token, query = '', signal?: AbortSignal): Promise<T | null> {
  try {
    const response = await fetch(`/api/admin-teach${query}`, { headers: { Authorization: `Bearer ${await token()}` }, cache: 'no-store', signal });
    const body = await response.json();
    return response.ok && body.ok === true && body.data ? body.data as T : null;
  } catch { return null; }
}
export const isTeachList = (value: TeachList | null): value is TeachList => Boolean(value) && Array.isArray(value?.questions) && Array.isArray(value?.taught);
export const isTeachDraft = (value: unknown): value is TeachDraft => { const draft = value as TeachDraft | null; return Boolean(draft) && Array.isArray(draft?.blocks) && Array.isArray(draft?.ticks) && (draft?.item === null || Boolean(draft?.item?.answer)); };
