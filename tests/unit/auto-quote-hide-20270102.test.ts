// 연락처를 표시로 바꾸기(auto-quote-hide.js). 글은 우리 서버를 떠나지 않으므로, 여기서 중요한 것은 견적에 쓰는 사실이 절대 지워지지 않는 것이다. 번호와 이름은 모두 지어낸 것이다.
import { describe, expect, it } from 'vitest';
import { hideContacts } from '../../api/_shared/auto-quote-hide.js';
import { knownNumbers, plain, signsOf } from '../../api/_shared/auto-quote-read.js';
import { INQUIRIES, TODAY } from '../helpers/auto-quote-inquiries';

const hide = (text: string) => hideContacts(text, TODAY);

describe('틀림없는 연락처만 바꾼다', () => {
  it.each([
    ['WhatsApp: +65 9123 4567', 'WhatsApp: [phone]'], ['Phone 010-1234-5678', 'Phone [phone]'], ['+82 10 1234 5678', '[phone]'], ['mina@example.invalid', '[email]'], ['see https://x.invalid/a?b=1 please', 'see [link] please'],
    ['LINE: mina88', 'LINE: [contact]'], ['my WeChat is mina_trip', 'my WeChat is [contact]'], ['Name: Mina Test', 'Name: [name]'], ['電話：090-1234-5678', '電話:[phone]'], ['姓名：王小明', '姓名:[name]'],
  ])('%s', (text, want) => expect(hide(text)).toBe(want));
  it.each(['LINE: two vans', 'Name: Mina and baby', 'Name: Mina Sprinter', '姓名：王伟 往返', 'Contact: 2-way', 'call 9123 4567', '06.12.34.56.78', '01.25 10.30 12.30', 'WhatsApp me please', 'Line 2 Hongdae station', 'minatrip on LINE', '131,000 won', '20270120 9am'])('아닐 수도 있으면 그대로 두고 사람이 본다: %s', (text) => expect(hide(text)).toBe(plain(text)));
});

describe('견적에 쓰는 사실은 하나도 지워지지 않는다', () => {
  it.each(INQUIRIES.map((item) => [item.id, item.text]))('문의 %s', (_, text) => expect(hide(text)).toBe(plain(text)));
  it('연락처의 앞뒤 어디에 어떻게 붙여 써도 남는다', () => {
    const contacts = ['WhatsApp: +65 9123 4567', '+82 10 1234 5678', '06 12 34 56 78', 'Phone: 91234567', '电话：13812345678', '電話：090-1234-5678', 'LINE ID: happy88', 'Email: hana@example.com', 'Name: Hana Testo', '姓名：王小明', 'KakaoTalk: happy_88', 'Name:', 'Phone:', 'LINE:'];
    const facts = ['2 vans', '2车', '4 people', '4pax', '10 people', '11:30', '2027-01-25', 'January 25, 2027', '1月25日', '01/25', '3个人', '2 child seats', 'return trip', 'return@6pm', 'stroller', '往返', '往復', '婴儿车', '$120', 'KE123'];
    const words = (text: string) => knownNumbers(text, TODAY).map((item) => plain(text).slice(item.at, item.end));
    const gone: string[] = [];
    for (const contact of contacts) for (const fact of facts) for (const gap of [' ', '. ', ', ', '\n', ' (', '/ ', ' and ', '; ', '-']) for (const text of [`${contact}${gap}${fact}`, `${fact}${gap}${contact}`]) { const got = hide(text); if (words(fact).some((word) => !got.includes(word)) || signsOf(fact).some((sign) => !signsOf(got).includes(sign)) || !got.includes(plain(fact))) gone.push(`${text} => ${got}`); }
    expect(gone).toEqual([]);
  });
});
