/* eslint-disable @typescript-eslint/no-explicit-any -- 핸들러 모킹 스캐폴딩. */
/**
 * 무인증 고비용 엔드포인트 IP rate-limit 배선 (2026-06-12 비용 헌트 후속, PR #911 미러).
 * place-search(Naver)·recalc-transit(ODsay)·translate-plan(Gemini) — 무인증 + 외부 API 비용 →
 * 무한호출 비용 폭주 차단.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ENDPOINTS = [
  { file: 'api/place-search.js', collection: 'place_search_rate_limits' },
  { file: 'api/recalc-transit.js', collection: 'recalc_transit_rate_limits' },
  { file: 'api/translate-plan.js', collection: 'translate_plan_rate_limits' },
  // 2026-06-13 2차 비용 헌트 — 무인증 Naver/Gemini/Telegram 호출 엔드포인트 추가 배선.
  { file: 'api/calculator-distance.js', collection: 'calc_distance_rate_limits' },
  { file: 'api/inquiry-submit.js', collection: 'inquiry_rate_limits' },
  // 2026-12-09 꼭 갈 곳 링크 — 무인증 + LLM·네이버·바깥 oEmbed. 시험: tests/unit/link-places-handler.test.ts
  { file: 'api/link-places.js', collection: 'link_places_rate_limits' },
  // api/notify-claim.js 는 2026-11-22 무료 신청을 닫아 텔레그램을 안 보낸다(410) — tests/unit/free-claim-closed-20261122.test.ts
];

describe('비용 DoS — IP rate-limit 배선 (소스 가드)', () => {
  for (const e of ENDPOINTS) {
    const src = readFileSync(resolve(process.cwd(), e.file), 'utf8');
    it(`${e.file} 가 checkIpRateLimit + ${e.collection} 적용`, () => {
      expect(src).toMatch(/import \{[^}]*checkIpRateLimit[^}]*\} from '\.\/_shared\/ip-rate-limit\.js'/);
      expect(src).toMatch(/checkIpRateLimit\(/);
      expect(src).toContain(e.collection);
      expect(src).toMatch(/RATE_LIMITED/);
    });
  }
});

// 행동 검증 — translate-plan(res.status().json 스타일)이 429 를 비용작업 전 반환하는지.
const checkIpRateLimitMock = vi.fn();
vi.mock('../../api/_shared/ip-rate-limit.js', () => ({
  checkIpRateLimit: (...a: any[]) => checkIpRateLimitMock(...a),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => ({}) }));
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: () => { throw new Error('Gemini reached — rate-limit not before cost'); } }; } },
}));
// calculator-distance 행동검증용 — rate-limit 차단 시 Naver Geocoding(axios) 도달하면 실패.
vi.mock('axios', () => ({ default: { get: () => { throw new Error('Naver geocode reached — rate-limit not before cost'); } } }));

function makeRes(): any {
  const res: any = {
    statusCode: undefined, headers: {}, body: '',
    setHeader(k: string, v: string) { res.headers[k] = v; },
    status(s: number) { res.statusCode = s; return res; },
    json(o: any) { res.body = JSON.stringify(o); return res; },
    writeHead(s: number, h?: any) { res.statusCode = s; if (h) Object.assign(res.headers, h); return res; },
    end(s?: string) { if (s != null) res.body = s; return res; },
  };
  return res;
}

describe('translate-plan — 429 가 Gemini 호출 전 (status().json 스타일)', () => {
  it('rate-limit 초과 → 429 RATE_LIMITED + Retry-After', async () => {
    checkIpRateLimitMock.mockResolvedValueOnce({ ok: false, status: 429, retryAfterSec: 1800, error: 'Too many translations' });
    const handler = (await import('../../api/translate-plan.js')).default;
    const res = makeRes();
    await handler({ method: 'POST', headers: { host: 'unit.test' }, body: { plan: {}, targetLang: 'en' } } as any, res as any);
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body).code).toBe('RATE_LIMITED');
    expect(res.headers['Retry-After']).toBe('1800');
  });
});

describe('calculator-distance — 429 가 Naver Geocoding 호출 전 (writeHead 스타일)', () => {
  it('rate-limit 초과 → 429 RATE_LIMITED + Retry-After (axios 미도달)', async () => {
    checkIpRateLimitMock.mockResolvedValueOnce({ ok: false, status: 429, retryAfterSec: 3600, error: 'Too many distance lookups' });
    const handler = (await import('../../api/calculator-distance.js')).default;
    const res = makeRes();
    await handler({ method: 'GET', query: { origin: '강남', destination: '판교' }, headers: { host: 'unit.test' }, socket: {} } as any, res as any);
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body).error).toBe('RATE_LIMITED');
    expect(res.headers['Retry-After']).toBe('3600');
  });
});
