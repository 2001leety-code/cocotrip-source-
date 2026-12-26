/**
 * 사이트 견적 문의에 적힌 질문의 자동 답 (운영자 2026-12-26 "접수메일 켜 대신에 자동으로 답장하는것도 만들어줘").
 *
 * 로그인으로 메일 주소가 확인된 손님께만 넣는다. 주소를 잘못 적은 손님이면 무엇을 물었는지가 모르는 사람에게 드러나기 때문이다(접수 확인만 간다).
 * 메일을 따로 보내지 않는다. 접수 메일(inquiry-auto-ack.js) 한 통 안에 매뉴얼 답을 넣는다. 그래서 두 통이 겹치지 않고, 한 주소 24시간 한 번,
 * 하루 상한, 결과를 모르면 다시 보내지 않는 규칙이 그대로 적용된다. 견적 문의는 값과 일정을 사람이 짜야 하므로 "담당자가 읽고 답한다"는 말은 언제나 남는다.
 *
 * 무엇을 답할지는 중앙(auto-reply-center.js)이 고른다. 여기서는 그 가운데 사람이 더 볼 것이 없는 매뉴얼 문장만 남긴다: 가격, 예약, 취소·환불, 확인이 필요한 답은 뺀다.
 * 건강·식사·종교, 연락처나 모르는 이름, 사람을 찾는 말, 취소·돈 이야기, 다친 이야기가 있으면 답을 넣지 않고 접수만 알린다.
 * 플랜에서 온 차터 문의(charter)의 메모는 전부터 밖의 AI 로 보내지 않기로 해서(inquiry-submit.js) 여기서도 읽지 않는다.
 * 고른 답은 문의 문서의 autoAnswer 에 남는다(보낸 글과 한국어 뜻). 문의와 함께 지워진다.
 */
import { LANGUAGES, WANTS_PERSON, decideAnswer } from './auto-reply-center.js';
import { mayNameSomebody } from './guest-names.js';
import { composeChatReply, loadChatEntries, namesPersonalMatter, soundsHurt } from './support-chat.js';
import { keepFromAi } from './whatsapp-message-korean.js';

const TYPES = new Set(['bus', 'tour_custom']);
const MAX_QUESTION = 1200;
const MAX_ANSWERS = 3;

export const INQUIRY_ANSWER_INTRO = {
  en: 'In the meantime, these lines from our guest guide may help with what you asked. CocoTrip\'s AI assistant chose them automatically, and our team will answer the rest.',
  ko: '기다리시는 동안 도움이 되도록, 물어보신 내용에 대한 저희 안내를 먼저 전해 드립니다. 아래 안내는 CocoTrip AI 상담 도우미가 자동으로 골랐고, 나머지는 담당자가 답변드리겠습니다.',
  ja: 'お返事をお待ちいただく間のご参考に、ご質問に関する当社のご案内をお送りします。以下はCocoTripのAIアシスタントが自動で選んだものです。そのほかの内容は担当者がお答えします。',
  zh: '在等待回复期间，先为您提供与您的问题相关的服务说明。以下内容由CocoTrip的AI助手自动选取，其余问题由工作人员答复。',
};

/** An entry that settles its own question: the centre would send it alone, without telling a person. */
const settles = (id, entries) => !composeChatReply({ raw: `CHECK | status=answer | lang=en | money=no | entries=${id}`, entries, customerText: '' }).escalate;

/** @returns {Promise<{ entries: string[], reason: string, text?: string, textKo?: string }>} entries [] = only the receipt goes out */
export async function answerInquiryQuestion({ data, createModel, recordUsage = () => {} }) {
  const none = reason => ({ entries: [], reason });
  const question = typeof data.details === 'string' ? data.details.trim() : '';
  const language = String(data.language || '').trim().toLowerCase();
  if (data.recipientVerifiedForAutoAck !== true) return none('ADDRESS_NOT_PROVEN');
  if (!TYPES.has(data.vehicle) || !LANGUAGES.includes(language) || !question || question.length > MAX_QUESTION) return none('NOT_READ');
  if (soundsHurt(question) || namesPersonalMatter(question)) return none('PERSONAL');
  if (WANTS_PERSON.test(question)) return none('PERSON_ASKED');
  if (keepFromAi(question) || mayNameSomebody(question, data.name)) return none('NOT_FOR_AI');
  const answer = await decideAnswer({ question, personal: false, earlier: [], earlierForAi: [] }, { createModel, recordUsage });
  if (['danger', 'change', 'personal', 'local', 'person'].includes(answer.reason)) return none('PERSON_NEEDED');
  const entries = loadChatEntries();
  const kept = entries.filter(item => answer.entries.includes(item.id) && settles(item.id, entries)).slice(0, MAX_ANSWERS);
  if (!kept.length) return none('NOT_IN_MANUAL');
  const write = lang => [INQUIRY_ANSWER_INTRO[lang], ...kept.map(item => item[lang])].join('\n\n');
  return { entries: kept.map(item => item.id), reason: '', text: write(language), textKo: write('ko') };
}

/** Once for each inquiry, before its receipt mail is claimed. Whatever goes wrong here, the receipt goes out as before. */
export async function prepareInquiryAnswer({ db, inquiryId, data, now, createModel, recordUsage }) {
  if (data.autoAnswer || data.ackWorkflow?.deliveryStatus) return;
  const answer = await answerInquiryQuestion({ data, createModel, recordUsage });
  const ref = db.collection('charter_inquiries').doc(inquiryId);
  await db.runTransaction(async tx => {
    const latest = (await tx.get(ref)).data();
    if (!latest || latest.autoAnswer || latest.ackWorkflow?.deliveryStatus || latest.details !== data.details || latest.language !== data.language) return;
    tx.update(ref, { autoAnswer: { ...answer, atMs: now } });
  });
}
