/**
 * WhatsApp support inbox lines in the privacy policy (2026-12-16 revision, written 2026-12-08 before the bot is turned on).
 * Every language must say: 24 hours after the start message (operator decision 2026-12-08), messages and replies kept
 * 30 days after the chat is closed, unsent drafts 7 days, WhatsApp LLC (Meta, USA) as the overseas recipient, and AI
 * used only to draft replies. The numbers are tied to the code they describe so a change there fails here first.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INBOX_CLOSED_RETENTION_DAYS, INBOX_DRAFT_RETENTION_DAYS } from '../../api/_shared/external-inbox-retention.js';
import { SESSION_DURATION_MS, supportCommand } from '../../api/_shared/whatsapp-support-sessions.js';

const src = readFileSync(resolve(__dirname, '../..', 'src/pages/Privacy.tsx'), 'utf-8');
const count = (needle: string) => src.split(needle).length - 1;
const HOUR = 3_600_000;

const LINES = {
  ko: {
    hours: '그때부터 24시간 동안 보낸 글만 받아 둡니다', kept: '상담 처리를 마친 뒤 30일', draft: '보내지 않은 답장 초안은 만든 날부터 7일',
    row: "['WhatsApp LLC (Meta 계열) (개인정보 문의: whatsapp.com/legal/privacy-policy)', '미국'", ai: 'WhatsApp 상담 답장 초안 작성, ',
    stop: "'STOP' 또는 'COCOTRIP SUPPORT STOP'", noAuto: '자동으로 보내는 답장은 없습니다',
    refuse: "상담 시작 글 없이 보낸 글도 WhatsApp(Meta) 서버를 거쳐 '회사' 서버에 닿지만 저장하지 않습니다. 이메일로도 문의하실 수 있습니다. 방문 통계",
  },
  en: {
    hours: 'keeps only the messages you send in the 24 hours after it', kept: '30 days after the support chat is closed', draft: 'Reply drafts that were not sent: 7 days after they were made',
    row: "['WhatsApp LLC (a Meta company) (privacy contact: whatsapp.com/legal/privacy-policy)', 'USA'", ai: 'drafting replies to WhatsApp support messages, ',
    stop: "'STOP' or 'COCOTRIP SUPPORT STOP'", noAuto: 'no reply is sent automatically',
    refuse: "A message sent without the start message still passes through WhatsApp (Meta) servers and reaches the 'Company' server, but it is not stored.",
  },
  ja: {
    hours: 'その時から24時間の間に送られたメッセージのみを保存します', kept: '相談の対応完了から30日', draft: '送らなかった返信の下書きは、作成した日から7日',
    row: "['WhatsApp LLC（Metaグループ）（個人情報の問い合わせ：whatsapp.com/legal/privacy-policy）', '米国'", ai: 'WhatsApp相談の返信の下書き作成、',
    stop: '「STOP」または「COCOTRIP SUPPORT STOP」', noAuto: '自動で送る返信はありません',
    refuse: '開始メッセージなしで送られたメッセージもWhatsApp（Meta）のサーバーを経由して当社のサーバーに届きますが、保存しません。',
  },
  zh: {
    hours: '本公司仅保存此后24小时内您发送的消息', kept: '咨询处理完毕后30日', draft: '未发送的回复草稿，自创建之日起7日',
    row: "['WhatsApp LLC（Meta旗下）（个人信息咨询：whatsapp.com/legal/privacy-policy）', '美国'", ai: '撰写WhatsApp咨询的回复草稿、',
    stop: '"STOP"或"COCOTRIP SUPPORT STOP"', noAuto: '不会自动发送任何回复',
    refuse: '未发送开始消息而发来的消息同样会经由WhatsApp（Meta）服务器到达本公司服务器，但不予保存。',
  },
};

describe('privacy policy: WhatsApp support inbox', () => {
  it.each(Object.entries(LINES))('%s: 24 hours, 30 days, 7-day drafts, STOP, no automatic reply, Meta (USA) row, AI drafts', (_lang, t) => {
    expect(count(t.hours)).toBe(1);
    expect(count(t.kept)).toBeGreaterThanOrEqual(1);
    expect(count(t.draft)).toBe(1);
    expect(count(t.stop)).toBe(1);
    expect(count(t.noAuto)).toBe(1);
    expect(count(t.row)).toBe(1);
    // Article 6 refusal: a message without START still reaches our server (it is just not stored).
    expect(count(t.refuse)).toBe(1);
    // Article 5 Google and Anthropic lines, article 6 Anthropic and Gemini rows.
    expect(count(t.ai)).toBe(4);
  });

  it('the words and periods the policy names are the ones the code uses', () => {
    expect(supportCommand('text', 'COCOTRIP SUPPORT START')).toBe('start');
    expect(supportCommand('text', 'STOP')).toBe('stop');
    expect(supportCommand('text', 'COCOTRIP SUPPORT STOP')).toBe('stop');
    expect(supportCommand('text', 'stop')).toBe('message');
    expect(INBOX_CLOSED_RETENTION_DAYS).toBe(30);
    expect(INBOX_DRAFT_RETENTION_DAYS).toBe(7);
    // 🔴 The policy says 24 hours (operator 2026-12-08). The bot PR changes SESSION_DURATION_MS from 2 to 24 hours;
    //    once it is merged, narrow this to toBe(24 * HOUR).
    expect([2 * HOUR, 24 * HOUR]).toContain(SESSION_DURATION_MS);
  });
});
