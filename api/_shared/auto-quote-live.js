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
import { featureEnabled } from './feature-flag.js';
import { searchNaverLocal } from './naverLocalSearch.js';
import { startOwnerAlert } from './owner-alerts.js';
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
    // 문의가 왔다는 알림은 이미 갔다. 이것은 견적이 준비됐다는 앱 알림 한 번이고, 못 가도 텔레그램으로 다시 보내지 않는다.
    alert: (row) => startOwnerAlert('quote_ready', { once: row.id, ref: row.id }),
  };
}
