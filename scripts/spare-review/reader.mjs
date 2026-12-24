#!/usr/bin/env node
/**
 * 예비 검사의 자세한 글을 잠그고 여는 도구.
 * 저장소가 공개라 실행 기록도 누구나 본다. 그래서 자세한 글은 받는 사람의 열쇠로 잠가서만 기록에 남긴다.
 *
 *   node scripts/spare-review/reader.mjs new <비밀 파일>        → 새 열쇠. 화면에 나온 글자를 reader_key 칸에 넣는다
 *   node scripts/spare-review/reader.mjs open <비밀 파일> <실행 기록 파일>  → 잠긴 글을 연다
 *
 * 비밀 파일은 저장소 밖에 두고, 검사마다 새로 만든다.
 */
import {
  createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  diffieHellman, generateKeyPairSync, hkdfSync, randomBytes,
} from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MARK = 'SEALED ';
const rawPublic = (key) => key.export({ format: 'jwk' }).x;
const importPublic = (x) => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
const sharedKey = (privateKey, publicKey, salt) =>
  Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), salt, 'spare-review', 32));

export const isReaderKey = (text) => /^[A-Za-z0-9_-]{43}$/.test(text);

export function newReaderKey() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { readerKey: rawPublic(publicKey), secret: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}

/** 잠근 글을 실행 기록에 찍을 여러 줄로 돌려준다. */
export function seal(text, readerKey) {
  const once = generateKeyPairSync('x25519');
  const salt = Buffer.from(rawPublic(once.publicKey), 'base64url');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sharedKey(once.privateKey, importPublic(readerKey), salt), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const all = Buffer.concat([salt, iv, cipher.getAuthTag(), body]).toString('base64url');
  return all.match(/.{1,1000}/g).map((part) => MARK + part).join('\n');
}

export function unseal(log, secret) {
  const all = Buffer.from([...log.matchAll(/SEALED ([\w-]+)/g)].map((m) => m[1]).join(''), 'base64url');
  if (all.length < 61) throw new Error('잠긴 글이 기록에 없어요.');
  const salt = all.subarray(0, 32);
  const key = sharedKey(createPrivateKey(secret), importPublic(salt.toString('base64url')), salt);
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(32, 44));
  decipher.setAuthTag(all.subarray(44, 60));
  return Buffer.concat([decipher.update(all.subarray(60)), decipher.final()]).toString('utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, secretFile, logFile] = process.argv.slice(2);
  if (command === 'new' && secretFile) {
    const { readerKey, secret } = newReaderKey();
    writeFileSync(secretFile, secret, { mode: 0o600, flag: 'wx' });
    console.log(readerKey);
  } else if (command === 'open' && secretFile && logFile) {
    console.log(unseal(readFileSync(logFile, 'utf8'), readFileSync(secretFile, 'utf8')));
  } else {
    console.error('쓰는 법: reader.mjs new <비밀 파일> | open <비밀 파일> <실행 기록 파일>');
    process.exit(2);
  }
}
