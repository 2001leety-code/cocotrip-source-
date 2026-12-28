/**
 * WhatsApp support inbox lines in the privacy policy (2026-12-17 revision, written 2026-12-08 before the bot is turned on).
 * Every language must say: 24 hours after the start message (operator decision 2026-12-08), messages and replies kept
 * 30 days after the chat is closed, unsent drafts 7 days, WhatsApp LLC (Meta, USA) as the overseas recipient, and what AI
 * does: automatic replies from prepared answers in chats started from the open day on (operator 2026-12-25), drafts for the rest. The numbers are tied to the code they describe so a change there fails here first.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INBOX_CLOSED_RETENTION_DAYS, INBOX_DRAFT_RETENTION_DAYS } from '../../api/_shared/external-inbox-retention.js';
import { WANTS_PERSON } from '../../api/_shared/auto-reply-center.js';
import { AUTO_REPLY_OPEN_DATE } from '../../api/_shared/whatsapp-auto-reply.js';
import { WHATSAPP_AUTO_REPLY_OPEN_DATE } from '../../src/lib/whatsappSupportCopy';
import { SESSION_DURATION_MS, supportCommand } from '../../api/_shared/whatsapp-support-sessions.js';

const src = readFileSync(resolve(__dirname, '../..', 'src/pages/Privacy.tsx'), 'utf-8');
const frozen = readFileSync(resolve(__dirname, '../..', 'src/pages/privacy20261227.ts'), 'utf-8');
const count = (needle: string) => src.split(needle).length - 1;
const HOUR = 3_600_000;

const LINES = {
  ko: {
    hours: '그때부터 24시간 동안 보낸 글만 받아 둡니다', kept: '상담 처리를 마친 뒤 30일', draft: '보내지 않은 답장 초안은 만든 날부터 7일',
    row: "['WhatsApp LLC (Meta 계열) (개인정보 문의: whatsapp.com/legal/privacy-policy)', '미국'", ai: 'WhatsApp 상담 답장 초안 작성과 자동 답장에 쓸 안내 고르기, ',
    stop: "'STOP' 또는 'COCOTRIP SUPPORT STOP'", auto: "부터 새로 시작한 상담에서는 '회사'가 미리 정해 둔 안내 중 질문에 맞는 것을 AI가 골라 자동으로 답장합니다", person: "'담당자'라고 보내시면 그 상담에서는 자동 답장을 멈추고 사람이 답합니다", late: '이 내용은 시행 7일 전보다 늦게 알려 드리므로',
    refuse: "상담 시작 글 없이 보낸 글도 WhatsApp(Meta) 서버를 거쳐 '회사' 서버에 닿지만, 시작 단추를 누르시거나 바로 받아 답하는 경우(제1조)를 빼고는 저장하지 않습니다. 이메일로도 문의하실 수 있습니다. 방문 통계",
  },
  en: {
    hours: 'keeps only the messages you send in the 24 hours after it', kept: '30 days after the support chat is closed', draft: 'Reply drafts that were not sent: 7 days after they were made',
    row: "['WhatsApp LLC (a Meta company) (privacy contact: whatsapp.com/legal/privacy-policy)', 'USA'", ai: 'drafting replies to WhatsApp support messages and choosing the prepared answer for automatic replies, ',
    stop: "'STOP' or 'COCOTRIP SUPPORT STOP'", auto: "AI picks a matching answer from answers the 'Company' has prepared and the reply is sent automatically", person: "Send 'HUMAN' to stop automatic replies in that support chat", late: 'This point is announced less than 7 days before it takes effect',
    refuse: "A message sent without the start message still passes through WhatsApp (Meta) servers and reaches the 'Company' server, but it is not stored unless you tap the start button or it is received and answered right away (Article 1).",
  },
  ja: {
    hours: 'その時から24時間の間に送られたメッセージのみを保存します', kept: '相談の対応完了から30日', draft: '送らなかった返信の下書きは、作成した日から7日',
    row: "['WhatsApp LLC（Metaグループ）（個人情報の問い合わせ：whatsapp.com/legal/privacy-policy）', '米国'", ai: 'WhatsApp相談の返信の下書き作成と自動返信に使う案内の選択、',
    stop: '「STOP」または「COCOTRIP SUPPORT STOP」', auto: '当社があらかじめ用意した案内の中からご質問に合うものをAIが選び、自動で返信します', person: '「担当者」と送ると、その相談では自動返信を止め', late: 'この内容は施行の7日前より遅いお知らせとなるため',
    refuse: '開始メッセージなしで送られたメッセージもWhatsApp（Meta）のサーバーを経由して当社のサーバーに届きますが、開始ボタンを押された場合、またはすぐに受け取ってお答えする場合（第1条）を除き、保存しません。',
  },
  zh: {
    hours: '本公司仅保存此后24小时内您发送的消息', kept: '咨询处理完毕后30日', draft: '未发送的回复草稿，自创建之日起7日',
    row: "['WhatsApp LLC（Meta旗下）（个人信息咨询：whatsapp.com/legal/privacy-policy）', '美国'", ai: '撰写WhatsApp咨询的回复草稿及选择自动回复所用的说明、',
    stop: '"STOP"或"COCOTRIP SUPPORT STOP"', auto: 'AI会从本公司预先准备的说明中选择与问题相符的内容并自动回复', person: '发送“人工”后，该咨询将停止自动回复', late: '由于此项内容的通知晚于生效前7日',
    refuse: '未发送开始消息而发来的消息同样会经由WhatsApp（Meta）服务器到达本公司服务器，但除您点击开始按钮或本公司直接接收并回复的情形（第一条）外，不予保存。',
  },
};

describe('privacy policy: WhatsApp support inbox', () => {
  it.each(['시작 단추가 든 안내를 자동으로 보냅니다. 보내신 글은 저장하지 않고', 'automatically sends a guide with a start button. Your message is not stored',
    '開始ボタンの付いた案内を自動で送ります。そのメッセージは保存せず', '自动发送带有开始按钮的说明。该消息不会被保存'])('names the start button for messages without START: %s', line => { expect(count(line)).toBe(1); });
  it.each(['긴 글이나 사진처럼 단추에 담기지 않는 것은 남지 않으니', 'does not fit in the button is not kept, so please send your question again after you tap', 'ボタンに入らないものは残りませんので', '无法放入按钮的内容不会保留',
    '이미 상담 중이면 그 글이 진행 중인 상담에 더해지고, 상담이 끝나는 시각은 바뀌지 않습니다', 'If a support chat is already open, the message is added to it and the end of that chat does not change', '進行中の相談に加わり、相談の終了時刻は変わりません', '咨询的结束时间不变'])('says what a tap keeps and what it does not change: %s', line => { expect(count(line)).toBe(1); });
  // From the effective date a message without START may be answered right away (operator 2026-12-27): the first reply says so,
  // and health, diet or belief, or a chat the guest ended, brings only the button.
  it.each([
    ['ko', ['그 글을 상담의 첫 글로 다시 받아 저장하고 답합니다', '${DATE.ko}부터는 시작 글 없이 보내신 글도 단추를', '첫 답장에서 이 사실과 멈추는 방법을 알려 드립니다. 건강, 장애, 식사, 종교 이야기로 알아본 글이거나 지난 상담을 위의 두 가지 끝내는 글 가운데 하나로 끝내신 분의 글이면 시작 단추가 든 안내만 보냅니다']],
    ['en', ['received again as the first message of the support chat, stored and answered', "From ${DATE.en}, the 'Company' may also receive and answer a message sent without the start message right away", 'the first reply tells you this and how to stop. If our system recognizes the message as being about health, disability, diet or religion, or if you ended your last support chat with either of the two stop messages above, only the guide with the start button is sent']],
    ['ja', ['相談の最初のメッセージとして改めて受け取り、保存してお答えします', '${DATE.ja}からは、開始メッセージなしで送られたメッセージも', '最初の返信でこのことと止める方法をお知らせします。健康、障害、食事、宗教に関するものと判別できたメッセージ、または前回の相談を上記の2つの終了メッセージのいずれかで終えた方のメッセージには、開始ボタンの付いた案内のみをお送りします']],
    ['zh', ['作为咨询的第一条消息重新接收、保存并回复', '自${DATE.zh}起，对于未发送开始消息就发来的消息', '首次回复中会告知此事及停止的方法。如系统识别出该消息涉及健康、残疾、饮食或宗教，或您上次以上述两种结束消息之一结束了咨询，则只发送带有开始按钮的说明']],
  ])('%s: what happens to a message without START, before and after the button and from the effective date', (_lang, parts) => {
    for (const part of parts) expect(count(part), part).toBe(1);
  });
  it.each(Object.entries(LINES))('%s: 24 hours, 30 days, 7-day drafts, STOP, automatic replies and the way to a person, Meta (USA) row, AI drafts', (_lang, t) => {
    expect(count(t.hours)).toBe(1);
    expect(count(t.kept)).toBeGreaterThanOrEqual(1);
    expect(count(t.draft)).toBe(1);
    expect(count(t.stop)).toBe(1);
    for (const line of [t.auto, t.person]) expect(count(line), line).toBe(1);
    // The notice that said this was late went into the previous version with the text of 2026-12-27.
    expect(frozen.split(t.late)).toHaveLength(2);
    expect(count(t.row)).toBe(1);
    // Article 6 refusal: a message without START still reaches our server (it is just not stored).
    expect(count(t.refuse)).toBe(1);
    // Article 5 Google and Anthropic lines, article 6 Anthropic and Gemini rows.
    expect(count(t.ai)).toBe(4);
  });

  // 2026-12-23: guests who use a username (articles 1, 3 and 6, and the article 12 entry that stays after the notice of the 2026-12-27 revision went away).
  it.each([
    ['ko', ['그 대신 WhatsApp이 정한 사용자 번호)', '글, 전화번호, 사용자 번호를 넣지 않습니다', '진행 기록(전화번호 또는 사용자 번호,', "'WhatsApp 전화번호 또는 사용자 번호, 상담 글과", '전화번호 대신 저장하는 WhatsApp 사용자 번호를 더했습니다. 제1·3·5·6조:']],
    ['en', ['the user ID that WhatsApp assigns to you instead)', 'the message, your phone number or your user ID.', 'status records (phone number or user ID,', "'WhatsApp phone number or user ID, support messages", 'which WhatsApp support keeps in place of the phone number. Articles 1, 3, 5 and 6:']],
    ['ja', ['代わりにWhatsAppが割り当てたユーザーID）', 'メッセージ、電話番号、ユーザーIDを含めません', '進行記録（電話番号またはユーザーID、', "'WhatsAppの電話番号またはユーザーID、相談", '電話番号に代えて保存するユーザーID（WhatsAppが割り当てたもの）を加えました。第1条・第3条・第5条・第6条：']],
    ['zh', ['则改为WhatsApp分配给您的用户ID）', '您的电话号码及用户ID。', '进行记录（电话号码或用户ID、', "'WhatsApp电话号码或用户ID、咨询消息", '代替电话号码保存的用户ID（由WhatsApp分配）。第一条、第三条、第五条、第六条：']],
  ])('%s: names the user ID of a guest whose phone number is not passed on', (_lang, parts) => {
    for (const part of parts) expect(count(part), part).toBe(1);
  });

  it('the words and periods the policy names are the ones the code uses', () => {
    expect(supportCommand('text', 'COCOTRIP SUPPORT START')).toBe('start');
    expect(supportCommand('text', 'STOP')).toBe('stop');
    expect(supportCommand('text', 'COCOTRIP SUPPORT STOP')).toBe('stop');
    expect(supportCommand('text', 'stop')).toBe('message');
    expect(INBOX_CLOSED_RETENTION_DAYS).toBe(30);
    expect(INBOX_DRAFT_RETENTION_DAYS).toBe(7);
    expect(SESSION_DURATION_MS).toBe(24 * HOUR);
    // The day the policy names, the day the support page changes and the day the bot may start are one day.
    expect(AUTO_REPLY_OPEN_DATE).toBe(WHATSAPP_AUTO_REPLY_OPEN_DATE);
    for (const lang of ['ko', 'en', 'ja', 'zh']) expect(count(`formatPolicyDate('${AUTO_REPLY_OPEN_DATE}', '${lang}')`), lang).toBe(3);
    for (const word of ['HUMAN', '담당자', '担当者', '人工']) expect(WANTS_PERSON.test(word), word).toBe(true);
  });
});

/** Automatic replies to emails and quote inquiries (operator 2026-12-26 "처리방침에 함께 넣기"): the same facts in every language. */
describe('privacy policy: automatic replies to emails and quote inquiries', () => {
  it.each([
    ['ko', '`메일과 견적 문의: ${DATE.ko}부터, ', '자동으로 온 메일에 답장하시면 사람이 읽고 답합니다.', "문의와 그 한국어 번역, '회사'가 자동으로 보낸 답장", '나갔는지 확인되지 않은 자동 답장은 만든 날부터 7일', '문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기', '번역(문의·메일·WhatsApp 상담 글', "제1·3·5·6조: 메일과 홈페이지 견적 문의의 질문에"],
    ['en', '`Email and quote inquiries: From ${DATE.en}, ', 'If you reply to an automatic email, a person reads it and answers.', "their Korean translation, and automatic replies the 'Company' sent", 'whose sending could not be confirmed: 7 days after they were made', 'sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies', 'translation (inquiries, emails, WhatsApp support messages', 'Articles 1, 3, 5 and 6: added automatic replies to questions sent by email'],
    ['ja', '`メールとお見積もりのお問い合わせ：${DATE.ja}から、', '自動で届いたメールにご返信いただくと、担当者が読んでお答えします。', 'お問い合わせとその韓国語訳、当社が自動で送った返信', '送信を確認できなかった自動返信は、作成した日から7日', 'お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択', '翻訳（お問い合わせ・メール・WhatsApp相談メッセージ', '第1条・第3条・第5条・第6条：メールとウェブサイトのお見積もり'],
    ['zh', '`邮件与报价咨询：自${DATE.zh}起，', '您回复自动发送的邮件后，将由工作人员阅读并答复。', '咨询及其韩语译文、本公司自动发送的回复', '未能确认是否已发送的自动回复，自创建之日起7日', '咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择', '翻译（咨询内容、邮件、WhatsApp咨询消息', '第一条、第三条、第五条、第六条：新增对于通过邮件或网站报价咨询'],
  ])('%s: from the day of this revision, a reply reaches a person, both periods, four AI lines, the notice and article 12', (_lang, start, person, kept, unsure, ai, translated, change) => {
    for (const line of [start, person, kept, unsure]) expect(count(line), line).toBe(1);
    for (const line of [ai, translated]) expect(count(line), line).toBe(4);
    expect(count(change), change).toBe(2);
  });
  it('Instagram is not connected, so the policy does not name its messages', () => {
    expect(src.slice(src.indexOf('const CONTENT'))).not.toMatch(/Instagram (?:messages|DM)|인스타그램 (?:쪽지|메시지)|Instagram(?:のメッセージ|私信)/);
  });
});
