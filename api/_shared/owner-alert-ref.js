/**
 * 알림 기록 속의 예약번호·문의 번호 잠그기 (2026-12-25).
 * 기록(owner_alerts.note, 알림 장부의 view)에는 번호를 그대로 두지 않는다. 서버 열쇠로 잠근 값만 두고, 관리자가 목록을 열 때만 푼다.
 * 열쇠 = 장부의 읽던 자리를 잠그는 것과 같은 환경 변수(owner-notification-policy.js cursorSecret). 없거나 못 풀면 '' → 번호 없이 목록 화면이 열린다.
 * sealOwnerText 는 같은 열쇠로 긴 글을 잠근다: 앱이 못 알렸을 때 텔레그램으로 보낼 글(owner-app-first.js)과 결제 알림의 전체 글.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VALUE = /^[\w.%=-]{1,220}$/;
const AAD = Buffer.from('owner-alert-ref-v1');
const text = (value) => (typeof value === 'string' ? value.trim() : '');
export const ownerRefSecret = (env = {}) => text(env.OWNER_NOTIFICATION_CURSOR_SECRET === undefined ? env.CRON_SECRET : env.OWNER_NOTIFICATION_CURSOR_SECRET);
const usable = (secret) => typeof secret === 'string' && Buffer.byteLength(secret) >= 32;
const key = (secret, label = 'owner-alert-ref-v1') => Buffer.from(hkdfSync('sha256', secret, 'cocotrip-owner-notifications', label, 32));

export function sealOwnerRef(value, secret) {
  if (!VALUE.test(text(value)) || !usable(secret)) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(text(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openOwnerRef(sealed, secret) {
  try {
    if (typeof sealed !== 'string' || sealed.length > 600 || !/^[\w-]{39,}$/.test(sealed) || !usable(secret)) return '';
    const bytes = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(secret), bytes.subarray(0, 12));
    decipher.setAAD(AAD);
    decipher.setAuthTag(bytes.subarray(12, 28));
    const value = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    return VALUE.test(value) ? value : '';
  } catch { return ''; }
}

const TEXT_LABEL = 'owner-alert-text-v1';
const TEXT_AAD = Buffer.from(TEXT_LABEL);
const TEXT_MAX_BYTES = 60_000;

/** 긴 글 잠그기. 열쇠가 없거나 너무 길면 '' → 부르는 쪽은 잠그지 못한 글을 남기지 않는다. */
export function sealOwnerText(value, secret) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > TEXT_MAX_BYTES || !usable(secret)) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret, TEXT_LABEL), iv);
  cipher.setAAD(TEXT_AAD);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openOwnerText(sealed, secret) {
  try {
    if (typeof sealed !== 'string' || sealed.length > TEXT_MAX_BYTES * 2 || !/^[\w-]{39,}$/.test(sealed) || !usable(secret)) return '';
    const bytes = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(secret, TEXT_LABEL), bytes.subarray(0, 12));
    decipher.setAAD(TEXT_AAD);
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch { return ''; }
}
