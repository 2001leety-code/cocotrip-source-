// 손님 개인정보의 원문은 밖으로 나가지 않는다 (운영자 2026-12-31). AI 에는 정해 둔 낱말과 알아본 숫자만 간다. 이름, 계정, 번호는 모두 지어낸 것이다.
import { describe, expect, it } from 'vitest';
import pricing from '../../src/data/pricing_spec.json';
import { KNOWN_PLACES } from '../../api/_shared/auto-quote.js';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { CJK_WORDS, EN_WORDS, KO_WORDS, PLACE_WORDS } from '../../api/_shared/auto-quote-known-words.js';
import { parseReading, plain } from '../../api/_shared/auto-quote-read.js';
import { readInquiry, workOut } from '../../api/_shared/auto-quote-run.js';
import { backToWords, onlyKnown } from '../../api/_shared/auto-quote-tokens.js';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { INQUIRIES, NOW, TODAY, reading } from '../helpers/auto-quote-inquiries';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ROAD = 'Van from Incheon airport to Myeongdong on January 20, 2027, pickup at 10:00. 4 people, 4 suitcases.';
/** AI 대신 받은 글을 적어 두는 것. */
function spy(answer: Any = reading({ trips: [] })) {
  const asked: string[] = [];
  return { asked, createModel: async () => ({ modelId: 'fake', generateContent: async (prompt: string) => { asked.push(prompt); return { response: { text: () => JSON.stringify(answer), candidates: [{ finishReason: 'STOP' }] } }; } }) };
}
const sent = async (text: string, names: string[] = []) => { const ai = spy(); await readInquiry({ text: hideContacts(text, { names, today: TODAY }), today: TODAY, createModel: ai.createModel } as Any); return ai.asked[0].split('<inquiry>')[1]; };

describe('AI 에 가는 글', () => {
  const PEOPLE = ['Siobhan Featherstone', 'Nguyễn Thị Hòa', 'José Ñandú', 'Zbigniew Wójcik', 'Aishwarya', 'Bartholomew', 'kiyotaka', 'Dmitri', '山本健太郎', '佐々木', 'ミハイル', 'たけるべ', '欧阳娜拉', '諸葛瑾', '황보승희', 'Иван Петров', 'สมชาย', 'مريم'];
  const HANDLES = ['minatrip', 'hanatesto', 'blue.fox.kr', 'sakura_no_yume', 'dragonwang', 'xX-vip-Xx', 'helloitsmina', 'wxid_a1b2c3d4', 'mina88', 'k1mch1'];
  const SAYS = [(who: string) => who, (who: string) => `find me ${who}`, (who: string) => `add ${who} there`, (who: string) => `${who} is me`, (who: string) => `ask for ${who} at the gate`, (who: string) => `my contact > ${who}`, (who: string) => `加我${who}`, (who: string) => `${who}です`, (who: string) => `(${who})`, (who: string) => `"${who}"`, (who: string) => `—${who}—`];
  it('이름표 없이, 처음 보는 꼴로 적은 이름과 계정도 그대로 가지 않는다', async () => {
    const leaked: string[] = [];
    for (const who of [...PEOPLE, ...HANDLES]) for (const say of SAYS) for (const text of [`${ROAD}\n${say(who)}`, `${say(who)}\n${ROAD}`]) {
      const got = (await sent(text)).toLowerCase();
      for (const part of who.toLowerCase().split(/[ ._-]+/).filter((one) => [...one].length > 2 && !EN_WORDS.has(one))) if (got.includes(part)) leaked.push(`${say(who)} => ${got}`);
    }
    expect(leaked).toEqual([]);
  });
  it('숫자는 알아본 것만 간다', async () => {
    for (const number of ['9123 4567', '91234', '4567', 'room 1203', 'A1234567', 'M12345678', '123-45', 'KE123', 'booking 48213', '+82 10 9123 4567', '91 23 45 67', '9-1-2-3-4-5-6-7']) {
      const got = (await sent(`${ROAD}\n${number}`)).replace(/\[[wnf]\d+\]/g, '');
      expect([number, got.match(/\d{3,}/g)?.filter((run) => run !== '2027') || []]).toEqual([number, []]);
    }
  });
  it('나가는 글의 낱말은 모두 정해 둔 것이다', async () => {
    const texts = [...INQUIRIES.map((item) => item.text), 'Contact: Siobhan, siobhan(at)example, Blue Lantern Guesthouse, 서울시 중구 을지로 12길 34 황보빌딩 501호', '東京都千代田区丸の内1-9-1 佐々木'];
    for (const text of texts) {
      const got = (await sent(text)).replace(/\[[a-z]+\d*\]/g, ' ');
      for (const word of got.match(/[\p{Script=Latin}\p{M}]+/gu) || []) expect(word).toMatch(/^[\x20-\x7e]+$/);
      let rest = KNOWN_PLACES.reduce((left, places) => left.replace(new RegExp(places.source, 'giu'), ' '), got).replace(/[\p{Script=Latin}\p{M}\p{N}\p{P}\p{S}\p{Z}\s]/gu, '');
      for (const known of [...CJK_WORDS, ...KO_WORDS].sort((a, b) => b.length - a.length)) rest = rest.split(known).join('');
      expect(rest).toBe('');
    }
  });
  it('낱말 표에 사람 이름이 없다', () => {
    for (const name of 'grace mark rose bill dan jack john mary anna emma kim lee choi jung wang li zhang chen tanaka suzuki sato yamada maria jose david michael james sarah hana mina yuki'.split(' ')) expect([name, EN_WORDS.has(name) || PLACE_WORDS.has(name)]).toEqual([name, false]);
  });
});

describe('번호표로 보내도 값은 그대로다', () => {
  const HOTEL = ROAD.replace('Myeongdong', 'Blue Lantern Hotel in Myeongdong');
  it('AI 가 번호표째 옮긴 곳을 손님이 쓴 글자로 되돌리고, 지어낸 한국어는 버린다', () => {
    const safe = onlyKnown(HOTEL, TODAY);
    expect(safe.text).toContain('to [w1] Hotel in Myeongdong');
    const copied = reading({ trips: [{ date: { value: '2027-01-20', words: 'January 20, 2027' }, time: { value: '10:00', kind: 'pickup', words: '10:00' }, from: { words: 'Incheon airport', korean: '인천공항' }, to: { words: '[w1] Hotel in Myeongdong', korean: '명동 호텔' }, stops: [] }] });
    const back = backToWords(parseReading(JSON.stringify(copied)) as Any, safe);
    expect([back.trips[0].to, back.trips[0].from]).toEqual([{ words: 'Blue Lantern Hotel in Myeongdong', korean: '' }, { words: 'Incheon airport', korean: '인천공항' }]);
  });
  it('되돌리면 글이 한 글자도 다르지 않다', () => {
    for (const text of [...INQUIRIES.map((item) => item.text), HOTEL, 'José [w1] [n2] 山本 12345 KE123 😀']) { const shown = plain(hideContacts(text, { today: TODAY })); const safe = onlyKnown(shown, TODAY); expect(safe.back(safe.text)).toBe(shown); }
  });
  const base = { spec: pricing, flags: { transferEnabled: true, discountV2: true }, nowMs: NOW, quoteId: 'q', recordUsage: () => undefined };
  it('지도에는 사람 이름이나 계정을 곳으로 보내지 않는다', async () => {
    const looked: string[] = [];
    const answer = (to: string) => reading({ trips: [{ date: { value: '2027-01-20', words: 'January 20, 2027' }, time: { value: '10:00', kind: 'pickup', words: '10:00' }, from: { words: 'Incheon airport' }, to: { words: to }, stops: [] }], people: { adults: [], children: [], total: [{ count: 4, words: '4 people' }] }, bags: [{ count: 4, words: '4 suitcases' }] });
    const run = (text: string, to: string) => workOut({ ...base, db: createFakeFirestore({}), text, createModel: spy(answer(to)).createModel, searchPlaces: async (query: string) => { looked.push(query); return [{ title: query, lat: 37.5, lng: 127 }]; }, drive: async () => null } as Any);
    await run('Van from Incheon airport on January 20, 2027, pickup at 10:00. 4 people, 4 suitcases. Siobhan Featherstone', 'Siobhan Featherstone');
    expect(looked.join()).not.toMatch(/Siobhan/);
    await run(ROAD.replace('Myeongdong', 'Blue Lantern Hotel in Hongcheon'), 'Blue Lantern Hotel in Hongcheon');
    expect(looked.join()).toMatch(/Blue Lantern/);
  });
});
