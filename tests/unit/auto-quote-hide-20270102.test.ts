// 세 번째 검수의 2, 3번(2027-01-02 저녁): 연락처는 어떻게 적어도 AI 로 가지 않고, 날짜와 시각은 지워지지 않는다. 번호와 이름은 모두 지어낸 것이다.
import { describe, expect, it } from 'vitest';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { parseReading, readFacts } from '../../api/_shared/auto-quote-read.js';
import { INQUIRIES, TODAY, reading } from '../helpers/auto-quote-inquiries';

const KNOWN = { names: ['Mina Test'], today: TODAY };
const show = (text: string) => JSON.stringify(text);

describe('연락처와 이름은 AI 로 가지 않는다', () => {
  it.each(['call 9123 2027','LINEID: mina88','WeChatID: mina88','WeChatID mina88','wechatid : mina88','LINE ID:mina88','line id mina88','minatrip on LINE','WhatsApp: +65 9123 4567 / LINE: mina88','LINE:  mina88','LINE:\tmina88','LINE:\nmina88','LINE\nmina88','LINE: mina88 / WeChat: minatrip','LINE=mina88;WeChat=minatrip','WhatsApp/LINE: mina88','WhatsApp or LINE: minatrip','LINE: mina88 or minatrip','LINE mina88, WeChat minatrip88','Line:mina88 wechat:minatrip','my line is minatrip and my ig is minago','my line id is minatrip','IG @minatrip','@minatrip','add mina88 please','kakaoid: mina88','kakao-id: mina88','카톡ID: mina88','카톡아이디 mina88','카톡: 미나여행','LINE：ミナ','ラインID：mina88','ラインIDはmina88です','微信号：mina88','微信mina88','微信 mina88','加微信 minatrip','微信ID：minatrip','QQ 912345678','QQ: 91234567','qq号912345678','Tel. 9123 4567','Tel.: 9123-4567','T: 9123 4567','M 9123 4567','HP 9123 4567','H/P 010 1234 5678','9123\n4567 8888','9123, 4567','9123 and 4567','+65-9123-4567 4 people','+6591234567','(65) 9123 4567','65 9123 4567','912.345.678','9 1 2 3 4 5 6 7','91 23 45 67','nine one 2 three 4 five six 7','9️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣','my number 9123 4567 on 2027-01-20','2027-01-20 9123 4567','01/20 9123 4567','20 Jan 91234567','10:00 91234567','KE123 9123 4567','010 2027 0120','010-2027-1234','02 2027 1234','tel 2027 0120','0120-2027-10','(+82)10-1234-5678','mina(at)gmail.com','mina @ gmail . com','mina@gmail','Email mina at gmail','e-mail: mina88','facebook.com/mina','fb: Mina Test','insta minatrip_','Instagram - minatrip','whatsapp number: 9123 4567','whatsapp no 9123 4567','contact me 91234567','Contact: Mina 9123 4567','telegram @minatrip','Skype: live:minatrip','snapchat mina.trip','Name: Mina Test','Name : Mina','name:Mina Test\nhi','姓名：王伟','お名前：山田 太郎','이름: 김 미나','I am Mina Test','Thanks,\nMina Test','Regards Mina Test','passport M12345678','passport: M1234567','booking ref ABC123456','Username: minatrip','user name minatrip','wa: 9123 4567','WA 9123 4567','viber:+65 9123 4567','Zalo 0912345678','x: minatrip88','line @ mina88','Kakao Talk : mina88','카카오톡 mina_88'].map((text) => [show(text), text]))('%s', (_, text) => {
    expect(hideContacts(text, KNOWN)).not.toMatch(/mina(?!l)|9123|4567|1234|5678|912|91 23|ミナ|미나|王伟|太郎|山田|Test|nine|12345/i);
  });
});

describe('값을 내는 데 쓰는 것은 그대로 남는다', () => {
  it.each(['01/27 10.30 am','01/27 10.30am','1/27 10:30','Jan 27 10.30 am','2027-01-27 10.30 am','20 Jan 2027 10:30 4 people','January 20, 2027 at 10:00, 4 people, 4 suitcases','2027.1.20 9:00 - 18:00','Jan 20 2027 1000hrs','20/01/2027 1400hrs','01/20 10:00 01/25 12:00','2027年1月20日 10時30分 4名','1月20日上午10点30分 4个人4个行李箱','KE123 on 20 Jan','flight SQ 600 at 08:30','4 people 4 bags 2 child seats, ages 3, 5','28 inch x 2','10.30 - 12.30','8:00-10:00','Terminal 2 exit 10','room 1203','Hotel 123 Myeongdong','131,000 won','USD 300','Please reply on WhatsApp','WhatsApp me please','Line 2 Hongdae station','The airline is Korean Air','online quote: two vans','Contact us by email please','Is the price on your website?','We have 2 adults 2 kids 3 bags','Pickup 10:00 Jan 20 Incheon T1','20 2027','24/7','Jan 20-22','20-25 January 2027','2027/01/20 - 2027/01/25','headline: tour','guideline is ok','Subject: Van','7 adults 7 suitcases 7 carry-ons 10:30','7 pax, 7 bags, 2027-01-20, 14:30, KE0123', 'Pickup @ Incheon airport', '4 people @ 10:00'].map((text) => [show(text), text]))('%s', (_, text) => { expect(hideContacts(text, KNOWN)).toBe(text); });
  it.each(INQUIRIES.map((item) => [item.id, item.text]))('문의 %s', (_, text) => { expect(hideContacts(text, { today: TODAY })).toBe(text.normalize('NFKC')); });
});

describe('연락처인지 확실하지 않은 것을 가리면 사람이 본다', () => {
  it('[more] 가 남는다', () => {
    for (const text of ['call 9123 2027', 'LINE: two vans', 'minatrip on LINE', 'Name: Mina and baby', '9123 and 4567']) expect(hideContacts(text, KNOWN)).toContain('[more]');
    for (const text of ['call 9123 4567', 'WhatsApp: +65 9123 4567', 'LINE: mina88', 'Name: Mina Test']) expect(hideContacts(text, KNOWN)).not.toContain('[more]');
  });
  const facts = (text: string, more = {}) => {
    const shown = hideContacts(text, KNOWN);
    return readFacts(parseReading(JSON.stringify(reading({ trips: [{ date: { value: '2027-01-20', words: 'January 20, 2027' }, time: { value: '10:00', kind: 'pickup', words: '10:00' }, from: { words: 'Incheon airport' }, to: { words: 'Myeongdong' }, stops: [] }], people: { adults: [], children: [], total: [{ count: 4, words: '4 people' }] }, bags: [{ count: 4, words: '4 suitcases' }], ...more }))), shown, TODAY, { names: ['Mina Test'] });
  };
  const ROAD = 'Van from Incheon airport to Myeongdong on January 20, 2027, pickup at 10:00. 4 people, 4 suitcases.';
  it.each(['WhatsApp: +65 9123 4567', 'Mina Test\n+65 9123 4567', 'Name: Mina Test\nLINE: mina88', 'Email: mina@example.invalid'])('연락처만 더한 글은 여전히 다 알아듣는다: %s', (more) => { expect(facts(`${ROAD}\n${more}`).plain).toBe(true); });
  it.each(['LINE: two vans', 'Name: Mina and baby', '姓名：王伟 另加一人', '01/27 10.30 am', 'call 9123 2027', 'WhatsApp: +65 9123 4567 and 1 infant', '10.30'])('아닐 수도 있으면 모르는 말이 남는다: %s', (more) => { const got = facts(`${ROAD}\n${more}`); expect(got.plain && !got.odd.length).toBe(false); });
});

describe('네 번째 검수 전에 직접 찾은 것', () => {
  const OWN = { names: ['Hana Testo'], today: TODAY };
  it('번호나 이름 곁에 쓴 사실은 남거나, 지워졌으면 사람이 본다', () => {
    const contacts = ['WhatsApp: +65 9123 4567', 'Phone: 91234567', '电话：13812345678', '電話：090-1234-5678', 'LINE: happysakura', 'LINE ID happy88', 'WeChat (dragonwang)', 'Email: hana@example.com', 'hana at gmail.com', 'Name: Hana Testo', '姓名：王小明', 'KakaoTalk: happy_88', 'Name:', 'Phone:', 'LINE:', '电话：'];
    const facts: [string, RegExp][] = [['2 vans', /2 vans/], ['2车', /2车/], ['4 people', /4 people/], ['4pax', /4pax/], ['11:30', /11:30/], ['2027-01-25', /2027-01-25/], ['January 25, 2027', /January 25, 2027/], ['1月25日', /1月25日/], ['1/25', /1\/25/], ['3个人', /3个人/], ['2 child seats', /2 child seats/], ['return trip', /return trip/], ['stroller', /stroller/], ['往返', /往返/], ['往復', /往復/], ['婴儿车', /婴儿车/], ['$120', /\$120/], ['KE123', /KE123/]];
    const gaps = [' ', '. ', ', ', '\n', ' (', '/ ', ' and ', '; '];
    const gone: string[] = [];
    for (const contact of contacts) for (const [fact, seen] of facts) for (const gap of gaps) for (const text of [`${contact}${gap}${fact}`, `${fact}${gap}${contact}`]) { const got = hideContacts(text, OWN); if (!seen.test(got) && !got.includes('[more]')) gone.push(`${JSON.stringify(text)} => ${JSON.stringify(got)}`); }
    expect(gone).toEqual([]);
  });
  it.each(['return@6pm', 'stop@Hongdae', '2cars@10am', 'trip_type: round_trip', '姓名：王伟 往返', '姓名：王伟 包车', '姓名：王伟要往返', 'お名前：山田 往復希望', 'Name: Mina Tan roundtrip', 'Name: Mina Sprinter', 'Name: Mina Tan Gangnam', 'LINE: 2kids', 'Contact: 2-way', 'Guest: two adults', 'Name: Hana Testo, Mina Testo'])('함께 지워진 말이 있으면 [more]: %s', (text) => { expect(hideContacts(text, OWN)).toContain('[more]'); });
  it.each([['Van _return_', 'Van return'], ['We need _two_ van', 'We need two van'], ['4 people *each*', '4 people each'], ['_wheelchair_', 'wheelchair']])('WhatsApp 의 꾸밈을 벗긴다: %s', (text, want) => { expect(hideContacts(text, OWN)).toBe(want); });
  it.each(['My name is Hana Testo', 'Best regards,\nHana Testo', '我叫王小明', '田中花子と申します', 'Best regards,\nHana', 'Guest: Hana Testo', 'Passenger: Hana Testo', 'Contact person: Hana Testo', 'First name: Hana', 'Surname: Testo', 'Name\nHana Testo', 'Name:\nHana Testo', '联系人：王小明', '予約者：田中花子', 'フリガナ：タナカ', 'Name: TESTO/HANA MS', 'LINE (happysakura)', 'LINE happysakura please', 'happysakura is my LINE', 'Wechat name dragonwang', 'WeChat acc: dragonwang', 'VX: dragonwang', 'V: dragonwang', '微信号dragonwang', '我的微信是dragonwang', '加我微信dragonwang', 'TikTok: dragonwang', 'Facebook: Hana Testo', 'hana.testo at example.com', 'hanatesto#gmail.com', 'gmail: hanatesto', 'hana dot testo at gmail dot com', 'WhatsApp9123 4567', '9123 4567人', 'Hi, this is Hana. We need a van'])('이름을 모르는 사람의 글에서도 가린다: %s', (text) => {
    for (const names of [[], ['Hana Testo']]) expect(hideContacts(text, { names, today: TODAY })).not.toMatch(/hana|testo|王|田中|花子|小明|タナカ|sakura|dragon|9123|4567/i);
  });
  it.each([['王小明', '我是王小明'], ['田中 花子', '田中花子です'], ['José García', 'Best, José García'], ['Hana Testo', 'Testo Hana']])('아는 이름은 띄어쓰기나 차례가 달라도: %s', (name, text) => { expect(hideContacts(text, { names: [name], today: TODAY })).toMatch(/\[name\]/); });
});
