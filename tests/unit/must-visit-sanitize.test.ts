/* eslint-disable @typescript-eslint/no-explicit-any -- 깨진 입력을 일부러 넣는다. */
/**
 * 꼭 갈 곳 걸러내기 (1차 A3, 2026-12-09). 서버(api/)·화면(src/) 짝이 같은 결과를 내는지.
 * 걸러내기가 던지면 prepay-coverage 가 결제 주문을 400 으로, handlerCore 가 결제 뒤 500 을 낸다 → 절대 안 던진다.
 */
import { describe, it, expect } from 'vitest';
import * as server from '../../api/_shared/mustVisitPlaces.js';
import * as client from '../../src/pages/PlannerPage/lib/mustVisitPlaces';

const KEYS = ['address', 'category', 'city', 'id', 'lat', 'lng', 'name', 'nameKo', 'source'];
const good = (o: Record<string, unknown> = {}) => ({
  id: 'naver:1', name: 'Gwangjang Market', nameKo: '광장시장', category: '시장', address: '서울 종로구 창경궁로 88',
  lat: 37.57, lng: 126.999, city: 'seoul', source: 'naver', ...o,
});
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const throwing = { get name() { throw new Error('boom'); }, lat: 37.5, lng: 127, source: 'naver' };
const BATCH: any[] = [
  good(), good({ id: 'naver:1', name: 'dup by id' }), good({ id: 'other', lat: 37.57, lng: 126.999 }),
  good({ id: '', name: '  New\nLine\u0000Name\t ', source: 'google_link', lat: 37.1234, lng: 127.5 }),
  good({ id: 'x2', name: 'a' + '😀'.repeat(70), category: 'c'.repeat(50), address: 'd'.repeat(250), city: 'e'.repeat(70) }),
  good({ id: 'bad-lat', lat: '37.5' }), good({ id: 'bad-src', source: 'gemini' }), throwing, null, 'str', 7,
  good({ id: 'x3', name: '<script>alert(1)</script>', dietaryVerified: true, dietary_claim: 'halal', extra: { deep: 1 } }),
  good({ id: 'x4', name: 'Sixth valid' }), good({ id: 'x5', name: 'Seventh valid' }),
];

for (const [label, mod] of [['서버', server], ['화면', client]] as const) {
  const sanitize = mod.sanitizeMustVisitPlaces as (raw: unknown) => any[];

  describe(`sanitizeMustVisitPlaces — ${label}`, () => {
    it('배열이 아니면 [] — 던지지 않는다', () => {
      for (const v of ['x', 1, null, undefined, {}, true, () => 1, { length: 3, 0: good() }]) {
        expect(sanitize(v)).toEqual([]);
      }
    });

    it('6곳 → 앞 5곳', () => {
      const six = Array.from({ length: 6 }, (_, i) => good({ id: `p${i}`, name: `Place ${i}`, lat: 37.5 + i / 100 }));
      expect(sanitize(six).map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
      expect(mod.MUST_VISIT_LIMITS.maxPlaces).toBe(5);
    });

    it('좌표가 글자·배열·범위 밖·NaN·Infinity → 그 항목만 버린다', () => {
      const bad = [
        good({ id: 'a', lat: '37.5' }), good({ id: 'b', lng: [127] }), good({ id: 'c', lat: 32.9 }), good({ id: 'd', lat: 39.1 }),
        good({ id: 'e', lng: 123.9 }), good({ id: 'f', lng: 132.1 }), good({ id: 'g', lat: NaN }), good({ id: 'h', lng: Infinity }),
        good({ id: 'i', lat: null }),
      ];
      expect(sanitize([...bad, good({ id: 'ok' })]).map((p) => p.id)).toEqual(['ok']);
      expect(sanitize([good({ id: 'edge', lat: 33, lng: 132 })]).length).toBe(1);
    });

    it('source 가 세 값 밖·이름 없음 → 버린다', () => {
      expect(sanitize([good({ source: 'gemini' }), good({ source: undefined }), good({ name: '' }), good({ name: '   ' }), good({ name: 5 })])).toEqual([]);
      for (const s of ['our_data', 'naver', 'google_link']) expect(sanitize([good({ source: s })])[0].source).toBe(s);
    });

    it('이름 300자 → 120자, 줄바꿈·제어 글자는 빈칸, 이모지 반쪽 없음', () => {
      expect(sanitize([good({ name: 'n'.repeat(300) })])[0].name).toHaveLength(120);
      expect(sanitize([good({ name: `A\nB\r\nC\u0000D${String.fromCharCode(0x2028)}E\tF${String.fromCharCode(0x85)}G` })])[0].name).toBe('A B C D E F G');
      const emoji = sanitize([good({ name: 'a' + '😀'.repeat(70), nameKo: '가' + '😀'.repeat(70) })])[0];
      expect(emoji.name.length).toBeLessThanOrEqual(120);
      expect(LONE_SURROGATE.test(emoji.name)).toBe(false);
      expect(LONE_SURROGATE.test(emoji.nameKo)).toBe(false);
    });

    it('글자 칸 상한(분류 40·주소 200·도시 60·id 80), 없으면 빈 글자 — undefined 아님', () => {
      const p = sanitize([good({ id: 'i'.repeat(100), category: 'c'.repeat(50), address: 'd'.repeat(250), city: 'e'.repeat(70) })])[0];
      expect([p.id.length, p.category.length, p.address.length, p.city.length]).toEqual([80, 40, 200, 60]);
      const bare = sanitize([{ name: 'Only name', lat: 37.5, lng: 127, source: 'google_link' }])[0];
      expect(bare).toEqual({ id: 'google_link:37.5,127', name: 'Only name', nameKo: '', category: '', address: '', lat: 37.5, lng: 127, city: '', source: 'google_link' });
    });

    it('같은 id 또는 같은 이름 + 같은 좌표 → 한 번', () => {
      const out = sanitize([
        good({ id: 'a' }), good({ id: 'a', name: 'Other name', lat: 37.6 }),
        good({ id: 'b' }), // 같은 이름 + 같은 좌표
        good({ id: 'c', lat: 37.58 }), // 같은 이름, 다른 좌표 → 다른 곳
      ]);
      expect(out.map((p) => p.id)).toEqual(['a', 'c']);
    });

    it('id 가 비면 source:위도,경도', () => {
      expect(sanitize([good({ id: '', source: 'naver', lat: 37.1234, lng: 127.5 })])[0].id).toBe('naver:37.1234,127.5');
    });

    it('결과 항목은 열쇠 정확히 9개, 값은 글자 또는 유한한 숫자, JSON 왕복과 깊이 같다, 9칸 밖 칸은 없다', () => {
      const out = sanitize(BATCH);
      expect(out.length).toBeGreaterThan(0);
      for (const p of out) {
        expect(Object.keys(p).sort()).toEqual(KEYS);
        for (const v of Object.values(p)) expect(typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))).toBe(true);
        expect(p).not.toHaveProperty('dietaryVerified');
      }
      expect(JSON.parse(JSON.stringify(out))).toEqual(out);
      expect(out.find((p) => p.id === 'x3')?.name).toBe('<script>alert(1)</script>'); // 글자 그대로 — 화면은 글자로만 그린다
    });

    it('던지는 getter 가 있는 항목 → 그 항목만 버린다', () => {
      expect(() => sanitize(BATCH)).not.toThrow();
      expect(sanitize([throwing, good({ id: 'ok' })]).map((p) => p.id)).toEqual(['ok']);
    });

    it('긴 배열·__proto__·순환 참조·무한대 → 던지지 않고 걸러진다(검토 09)', () => {
      const long = [...Array(100000).fill(null), good({ id: 'last' })];
      expect(sanitize(long).map((p) => p.id)).toEqual(['last']);
      const proto = JSON.parse('{"__proto__": {"polluted": true}, "id": "proto", "name": "P", "lat": 37.5, "lng": 127, "source": "naver"}');
      const outP = sanitize([proto]);
      expect(outP.map((p) => p.id)).toEqual(['proto']);
      expect(Object.getPrototypeOf(outP[0])).toBe(Object.prototype);
      expect((outP[0] as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      const circ = good({ id: 'circ' }) as Record<string, unknown>;
      circ.self = circ;
      expect(sanitize([circ]).map((p) => p.id)).toEqual(['circ']);
      expect(sanitize([good({ id: 'inf', lat: Number('1e999') }), good({ id: 'nan', lng: Number.NaN })])).toEqual([]);
    });
  });
}

describe('서버·화면 짝', () => {
  it('같은 입력 묶음 → 같은 결과', () => {
    const inputs: unknown[] = [BATCH, [], null, 'x', [good()], BATCH.slice().reverse()];
    for (const input of inputs) expect(client.sanitizeMustVisitPlaces(input)).toEqual(server.sanitizeMustVisitPlaces(input));
  });
  it('상한 값이 같다', () => {
    expect(client.MUST_VISIT_LIMITS).toEqual(server.MUST_VISIT_LIMITS);
  });
});
