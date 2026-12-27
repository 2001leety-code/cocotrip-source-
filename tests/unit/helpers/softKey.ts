/**
 * 시험용 가짜 열쇠(패스키). 진짜 기기처럼 P-256 열쇠를 만들고 WebAuthn 답을 서명한다.
 * 지문 창은 없다: verified 를 끄면 "본인 확인을 안 한" 답이 된다.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';

const b64 = (data: Uint8Array | Buffer | string) => Buffer.from(data as Uint8Array).toString('base64url');
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

/** 여기 필요한 만큼의 CBOR: 짧은 지도, 정수, 글, 바이트. */
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') { const text = Buffer.from(value); return Buffer.concat([head(3, text.length), text]); }
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const map = value as Map<unknown, unknown>;
  return Buffer.concat([head(5, map.size), ...[...map].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

export interface SoftKeyOptions { origin: string; verified?: boolean; synced?: boolean; rpId?: string }

export class SoftKey {
  readonly rawId = randomBytes(32);
  readonly id = b64(this.rawId);
  counter = 0;
  private readonly priv: KeyObject;
  private readonly cose: Buffer;
  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    this.priv = privateKey;
    this.cose = cbor(new Map<unknown, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(String(jwk.x), 'base64url')], [-3, Buffer.from(String(jwk.y), 'base64url')]]));
  }
  private data(rpId: string, { verified = true, synced = false }: SoftKeyOptions, withKey: boolean) {
    this.counter += 1;
    const flags = 0x01 | (verified ? 0x04 : 0) | (synced ? 0x18 : 0) | (withKey ? 0x40 : 0);
    const count = Buffer.alloc(4); count.writeUInt32BE(this.counter);
    const attested = withKey ? [Buffer.alloc(16), Buffer.from([0, this.rawId.length]), this.rawId, this.cose] : [];
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), count, ...attested]);
  }
  private client(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }
  register(options: { challenge: string; rp: { id?: string } }, how: SoftKeyOptions) {
    const authData = this.data(how.rpId || String(options.rp.id), how, true);
    const attestationObject = cbor(new Map<unknown, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: this.id, rawId: this.id, type: 'public-key' as const, clientExtensionResults: {}, authenticatorAttachment: 'platform' as const,
      response: { clientDataJSON: b64(this.client('webauthn.create', options.challenge, how.origin)), attestationObject: b64(attestationObject), transports: ['internal'] },
    };
  }
  sign(options: { challenge: string; rpId?: string }, how: SoftKeyOptions) {
    const authenticatorData = this.data(how.rpId || String(options.rpId), how, false);
    const clientDataJSON = this.client('webauthn.get', options.challenge, how.origin);
    const signature = createSign('sha256').update(Buffer.concat([authenticatorData, sha256(clientDataJSON)])).sign(this.priv);
    return {
      id: this.id, rawId: this.id, type: 'public-key' as const, clientExtensionResults: {}, authenticatorAttachment: 'platform' as const,
      response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authenticatorData), signature: b64(signature) },
    };
  }
}
