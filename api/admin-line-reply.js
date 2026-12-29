import { createAdminExternalInboxReplyHandler } from './_shared/admin-external-inbox-reply.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { readLineInboxConfig } from './_shared/line-inbox.js';
import { createLineReplyResolver, createLineReplySender, readLineReplyConfig } from './_shared/line-reply.js';

export const maxDuration = 30;
export const config = { runtime: 'nodejs' };

/** Explicit human approval only. No bulk messages, no automatic acknowledgements. */
export function createAdminLineReplyHandler(options = {}) {
  return createAdminExternalInboxReplyHandler({ resolverFactory: createLineReplyResolver, senderFactory: createLineReplySender, ...options,
    channel: 'line', cors: { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed }, readInboxConfig: readLineInboxConfig, readReplyConfig: readLineReplyConfig });
}

export default createAdminLineReplyHandler();
