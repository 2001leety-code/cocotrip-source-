import { companyGmailInboxSweepTask, secondaryGmailInboxSweepTask } from '../_shared/company-gmail-inbox.js';

export { companyGmailInboxSweepTask, secondaryGmailInboxSweepTask };

/** Both fixed inboxes share one cron window; they are bounded independently and never run serially. */
export async function companyGmailInboxSweepsTask(options = {}) {
  const [primary, secondary] = await Promise.all([companyGmailInboxSweepTask(options), secondaryGmailInboxSweepTask(options)]);
  return { ok: primary.ok && secondary.ok, primary, secondary };
}

const RUN_MS = 55_000; // cron-runner.js maxDuration 60
const ONE_MAIL_MS = 28_000; // the reads, the model and the send, each at its own limit

/** After the sweep: the bot answers what the manual answers (email-auto-reply.js). Off = one check of the settings. Never changes the result of the sweep. */
export async function answerNewMailsTask({ startedAtMs = Date.now(), now = Date.now, env = process.env, fetchImpl = globalThis.fetch, ...deps } = {}) {
  try {
    const { answerNewMails } = await import('../_shared/email-auto-reply.js');
    const { createCompanyGmailSender } = await import('../_shared/company-gmail-reply-sender.js');
    const { buildAutoReplyAlert } = await import('../_shared/auto-reply-center.js');
    const { storeKoreanTranslation } = await import('../_shared/whatsapp-message-korean.js');
    let opened = null;
    const loadDb = async () => { opened = opened || (await import('../_shared/firebase-admin.js')).initAdminDb('email-auto-reply'); return opened; };
    // Own daily ledger, like the other channels.
    const createModel = async config => {
      const { createLlmModel, resolveLlmApiKey } = await import('../_shared/llm/index.js');
      return createLlmModel(config, { role: 'chat', stage: 'email-auto', apiKey: resolveLlmApiKey('chat'), timeoutMs: 10_000, ledger: 'email', noThinking: true });
    };
    const recordUsage = (model, result) => { import('../_shared/apiUsageRecorder.js').then(m => m.recordUsageFromResponse('chat', model.modelId, result.response)).catch(() => {}); };
    return await answerNewMails({ env, now, fetchImpl, loadDb, createModel, recordUsage, send: createCompanyGmailSender({ env, fetchImpl, now, automatic: true }),
      hasTime: () => now() - startedAtMs < RUN_MS - ONE_MAIL_MS,
      alert: async (reason, options) => (await (await import('../_shared/operator-alerts.js'))
        .notifyOperator('email-inbox', buildAutoReplyAlert({ reason, ...options, deadline: '', adminUrl: 'https://cocotripkr.com/admin/ai-center' })))?.ok === true,
      translate: async item => storeKoreanTranslation({ db: await (deps.loadDb || loadDb)(), ...item, now, createModel: deps.createModel || createModel, recordUsage }), ...deps });
  } catch (error) {
    // The row stays "answering": alertStuckAutoReplies tells the operator within minutes. The code only, never the mail.
    console.error(`[EMAIL_AUTO] run failed: ${/^[A-Z_]{1,40}$/.test(error?.code || '') ? error.code : 'unknown'}`);
    return { code: 'FAILED' };
  }
}

export default async function handler(req, res) {
  const { verifyCronRequest } = await import('../_shared/cron-auth.js');
  const authorized = await verifyCronRequest(req);
  if (!authorized.ok) return res.status(401).json({ ok: false, code: 'AUTH_REQUIRED' });
  const startedAtMs = Date.now();
  const result = await companyGmailInboxSweepsTask();
  await answerNewMailsTask({ startedAtMs });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.ok ? 200 : 503).json(result);
}
