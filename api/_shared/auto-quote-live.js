/** auto-quote-run.js 와 auto-quote-send.js 를 진짜 메일, WhatsApp, 지도, AI 에 잇는다. 규칙은 거기에 있다. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchTmapCarRouteKm } from '../_tmap_car_route.js';
import { sendToInquiry } from './auto-quote-send.js';
import { gmailClient } from './company-gmail-inbox.js';
import { readCompanyGmailInboxConfig } from './company-gmail-inbox-registry.js';
import { readCompanyGmailMessageText } from './company-gmail-message-text.js';
import { createCompanyGmailSender, readCompanyGmailReplyConfig } from './company-gmail-reply-sender.js';
import { createCompanyGmailReplyResolver } from './company-gmail-reply-source.js';
import { createAutoSend, replyByItself } from './auto-quote-auto.js';
import { AUTO_QUOTES } from './auto-quote-run.js';
import { EXTERNAL_INBOX_MESSAGES_COLLECTION } from './external-inbox-store.js';
import { featureEnabled } from './feature-flag.js';
import { searchNaverLocal } from './naverLocalSearch.js';
import { publicSiteOrigin } from './internal-base-url.js';
import { startOwnerAlert } from './owner-alerts.js';
import { quotePayEnv } from './quote-pay-live.js';
import { readWhatsAppInboxConfig } from './whatsapp-inbox.js';
import { createWhatsAppReplySender, readWhatsAppReplyConfig } from './whatsapp-reply-sender.js';
import { createWhatsAppReplyResolver } from './whatsapp-reply-source.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GMAIL_MS = 8_000;
const MODEL_MS = 20_000;

/** 누른 견적이 나갈 길. ready = 지금 답장을 보낼 수 있는가. */
export function replyChannels(db, { env = process.env, now = Date.now } = {}) {
  const inbox = (inboxConfig, replyConfig, resolver, send) => ({
    ready: replyConfig.replyEnabled === true && replyConfig.dispatchEnabled === true, resolveEnvelope: resolver({ db, inboxConfig, now }), send,
    flags: { replyEnabled: replyConfig.replyEnabled, dispatchEnabled: replyConfig.dispatchEnabled },
  });
  const mail = readCompanyGmailInboxConfig(env, now());
  const chat = readWhatsAppInboxConfig(env, now());
  return {
    email: inbox(mail, readCompanyGmailReplyConfig(env, mail), createCompanyGmailReplyResolver, createCompanyGmailSender({ env, now })),
    whatsapp: inbox(chat, readWhatsAppReplyConfig(env, chat), createWhatsAppReplyResolver, createWhatsAppReplySender({ env, now })),
    inquiry: (job) => sendToInquiry(db, { ...job, now }),
  };
}

export const pricingSpec = () => JSON.parse(readFileSync(join(__dirname, '..', '_pricing_spec.json'), 'utf-8'));

/** 저절로 보내기. 메일에는 자동으로 보낸 글이라는 표시(Auto-Submitted)가 붙는다. */
function autoSend({ db, env, now, fetchImpl }) {
  const mail = readCompanyGmailInboxConfig(env, now());
  const chat = readWhatsAppInboxConfig(env, now());
  const by = (resolve, send) => (job) => replyByItself({ db, ...job, resolve, send, now });
  const closed = async () => ({ result: 'not_sent', code: 'REPLY_DISABLED', error: '지금은 보낼 수 없어요.' });
  return createAutoSend({ db, now, payEnv: quotePayEnv(), origin: publicSiteOrigin(),
    channels: {
      email: readCompanyGmailReplyConfig(env, mail).dispatchEnabled === true ? by(createCompanyGmailReplyResolver({ db, inboxConfig: mail, now }), createCompanyGmailSender({ env, now, automatic: true })) : closed,
      whatsapp: readWhatsAppReplyConfig(env, chat).dispatchEnabled === true ? by(createWhatsAppReplyResolver({ db, inboxConfig: chat, now }), createWhatsAppReplySender({ env, now })) : closed,
      inquiry: ({ row, letter }) => sendToInquiry(db, { row, letter, by: 'auto-quote', now }),
    },
    /** Gmail 에서 직접 답했거나 손님이 더 쓴 대화가 아닌가. 처음이면 그 글 하나, 되물은 뒤면 손님 글 둘과 우리 글 하나. 모르면 아니다. */
    async alone(row) {
      try {
        const data = (await db.collection(EXTERNAL_INBOX_MESSAGES_COLLECTION).doc(row.sourceId).get()).data();
        const asked = (await db.collection(AUTO_QUOTES).where('caseId', '==', row.caseId).get()).docs.some((doc) => doc.id !== row.sourceId && ['asked', 'replaced'].includes(doc.data().status));
        const get = await gmailClient(env, mail, fetchImpl, { now, deadline: now() + GMAIL_MS });
        const thread = await get(`threads/${encodeURIComponent(data.providerThreadId)}`, [['format', 'minimal'], ['fields', 'messages(id)']], 'thread');
        return Array.isArray(thread?.messages) && thread.messages.length === (asked ? 3 : 1) && thread.messages.at(-1)?.id === data.providerMessageId;
      } catch { return false; }
    },
  });
}

/** readyQuotes 가 쓸 것. */
export function readyDeps({ db, env = process.env, now = Date.now, fetchImpl = globalThis.fetch }) {
  const config = readCompanyGmailInboxConfig(env, now());
  return {
    spec: pricingSpec(),
    flags: { transferEnabled: featureEnabled(env.FEATURE_TRANSFER_CHECKOUT), discountV2: featureEnabled(env.FEATURE_DISCOUNT_V2) }, // 사이트 결제와 같은 스위치
    async readMail(data, maxChars) {
      if (!config.ready || data.accountId !== config.accountId) return null;
      const source = { providerMessageId: data.providerMessageId, providerThreadId: data.providerThreadId, sourceAtMs: data.sourceAtMs };
      return readCompanyGmailMessageText({ source, get: await gmailClient(env, config, fetchImpl, { now, deadline: now() + GMAIL_MS }), evidence: true, maxChars });
    },
    async createModel(modelConfig) {
      const { createLlmModel, resolveLlmApiKey } = await import('./llm/index.js');
      return createLlmModel(modelConfig, { role: 'chat', stage: 'auto-quote', apiKey: resolveLlmApiKey('chat'), timeoutMs: MODEL_MS, ledger: 'quote', noThinking: true });
    },
    recordUsage(model, result) { import('./apiUsageRecorder.js').then((m) => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {}); },
    searchPlaces: (query) => searchNaverLocal(query, { display: 3, env }),
    drive: fetchTmapCarRouteKm,
    auto: autoSend({ db, env, now, fetchImpl }),
    // 문의가 왔다는 알림은 이미 갔다. 이것은 견적이 준비됐다는 앱 알림 한 번이고, 못 가도 텔레그램으로 다시 보내지 않는다.
    alert: (row) => startOwnerAlert('quote_ready', { once: row.once || row.id, ref: row.id }),
  };
}
