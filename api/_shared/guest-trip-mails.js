/**
 * 손님께 가는 짧은 여행 안내 메일 두 가지 (2026-12-25). 글만 만든다. 보내기는 부르는 쪽이 한다.
 *   buildDayBeforeEmail  하루 전 안내: 기사님 이름·연락처·차, 만날 곳 (_crons/guest-day-before.js)
 *   buildHandEnteredReminderEmail  손으로 넣은 예약의 4일 전 안내 (manual-booking-reminder.js)
 *
 * 넣지 않는 것: 결제 금액, 기사님 금액, 메모(손님 메모·배차 메모), 다른 손님의 정보. 예약에서 읽는 칸은 아래 tripFacts 가 전부다.
 * 손으로 넣은 예약은 다른 곳에서 결제했을 수 있어 취소·환불을 약속하지 않는다.
 */
import { escapeHtml } from './escape.js';
import { MAIL_COLOR as C, MAIL_FONT, MAIL_FONT_MONO } from './mail-theme.js';
import { customerServiceLabel, customerVehicleLabel } from './customer-labels.js';
import { customerPickupLabel } from './place-labels.js';
import { bookingPickupTime } from './pickup-time.js';
import { isMeetingPointBooking, MEETING_POINT, MEETING_POINT_TIME } from './booking-details.js';
import { concertVanGuestRows, isConcertVanReturn } from './concert-van.js';

const WHATSAPP = { href: 'https://wa.me/821087140611', text: '+82-10-8714-0611' };
const EMAIL = 'cocotripkr@gmail.com';

const COPY = {
  en: {
    hello: (n) => (n ? `Hi ${n},` : 'Hello,'),
    ref: 'Booking number', product: 'Service', date: 'Date', time: 'Pickup time', koreaTime: ' (Korea time)', pickup: 'Pickup place', pax: 'Guests', people: (n) => `${n}`,
    driver: 'Driver', phone: "Driver's phone", vehicle: 'Vehicle',
    contact: 'Contact us', email: 'Email',
    dayBefore: {
      subject: (date, ref) => `[CocoTrip] Your driver for ${date} (${ref})`,
      fixSubject: (date, ref) => `[CocoTrip] Corrected driver details for ${date} (${ref})`,
      title: 'Your driver and pickup details',
      replaces: 'This email replaces the driver details we sent you earlier. Please use only the details below.',
      intro: 'Your trip is almost here. These are your driver and pickup details.',
      noTime: 'Your booking has no pickup time saved. If we have not agreed on one with you, please message us now.',
      noPlace: 'Your booking has no pickup place saved. If we have not agreed on one with you, please message us now.',
      help: 'If you cannot reach your driver, or if anything here is wrong, please message us on WhatsApp or reply to this email.',
    },
    fourDays: {
      subject: (ref) => `[CocoTrip] Your trip is in 4 days (${ref})`,
      title: 'Your trip is in 4 days',
      intro: 'This is what we have on your booking. If anything is wrong or has changed, please message us on WhatsApp or reply to this email.',
    },
  },
  ja: {
    hello: (n) => (n ? `${n}様、こんにちは。` : 'お客様、こんにちは。'),
    ref: '予約番号', product: 'サービス', date: 'ご利用日', time: 'ピックアップ時刻', koreaTime: '（韓国時間）', pickup: 'ピックアップ場所', pax: '人数', people: (n) => `${n}名`,
    driver: 'ドライバー', phone: 'ドライバーの電話番号', vehicle: '車両',
    contact: 'お問い合わせ', email: 'メール',
    dayBefore: {
      subject: (date, ref) => `[CocoTrip] ${date} の担当ドライバーのご案内（${ref}）`,
      fixSubject: (date, ref) => `[CocoTrip] 【訂正】${date} の担当ドライバーのご案内（${ref}）`,
      title: '担当ドライバーとお迎えのご案内',
      replaces: 'このメールは、先にお送りしたドライバーのご案内に代わるものです。下記の内容だけをご利用ください。',
      intro: 'ご利用日が近づきました。担当ドライバーとお迎えの内容をお知らせします。',
      noTime: 'ご予約にピックアップ時刻の記録がありません。まだお決まりでない場合は、すぐにご連絡ください。',
      noPlace: 'ご予約にピックアップ場所の記録がありません。まだお決まりでない場合は、すぐにご連絡ください。',
      help: 'ドライバーと連絡が取れない場合や、内容に誤りがある場合は、WhatsAppまたはこのメールへの返信でご連絡ください。',
    },
    fourDays: {
      subject: (ref) => `[CocoTrip] ご利用日まであと4日です（${ref}）`,
      title: 'ご利用日まであと4日です',
      intro: '現在のご予約内容です。誤りや変更がある場合は、WhatsAppまたはこのメールへの返信でご連絡ください。',
    },
  },
  zh: {
    hello: (n) => (n ? `${n}，您好：` : '您好：'),
    ref: '预订编号', product: '服务', date: '出行日期', time: '上车时间', koreaTime: '（韩国时间）', pickup: '上车地点', pax: '人数', people: (n) => `${n}人`,
    driver: '司机', phone: '司机电话', vehicle: '车辆',
    contact: '联系我们', email: '邮箱',
    dayBefore: {
      subject: (date, ref) => `[CocoTrip] ${date} 的司机信息（${ref}）`,
      fixSubject: (date, ref) => `[CocoTrip] 【更正】${date} 的司机信息（${ref}）`,
      title: '司机与上车信息',
      replaces: '本邮件取代我们之前发送的司机信息，请仅以下列内容为准。',
      intro: '您的行程即将开始。以下是您的司机和上车信息。',
      noTime: '您的预订中没有上车时间记录。如果尚未与我们确定，请立即联系我们。',
      noPlace: '您的预订中没有上车地点记录。如果尚未与我们确定，请立即联系我们。',
      help: '如果联系不上司机，或信息有误，请通过WhatsApp联系我们，或直接回复此邮件。',
    },
    fourDays: {
      subject: (ref) => `[CocoTrip] 距离您的行程还有4天（${ref}）`,
      title: '距离您的行程还有4天',
      intro: '以下是您目前的预订信息。如有错误或变更，请通过WhatsApp联系我们，或直接回复此邮件。',
    },
  },
  ko: {
    hello: (n) => (n ? `안녕하세요, ${n}님.` : '안녕하세요.'),
    ref: '예약 번호', product: '서비스', date: '이용 날짜', time: '픽업 시각', koreaTime: ' (한국 시간)', pickup: '픽업 장소', pax: '인원', people: (n) => `${n}명`,
    driver: '기사님', phone: '기사님 전화번호', vehicle: '차량',
    contact: '문의하기', email: '이메일',
    dayBefore: {
      subject: (date, ref) => `[CocoTrip] ${date} 기사님 안내 (${ref})`,
      fixSubject: (date, ref) => `[CocoTrip] [정정] ${date} 기사님 안내 (${ref})`,
      title: '기사님과 픽업 안내',
      replaces: '이 메일은 앞서 보내 드린 기사님 안내를 대신합니다. 아래 내용만 봐 주세요.',
      intro: '여행이 곧 시작됩니다. 기사님과 픽업 정보를 알려 드립니다.',
      noTime: '예약에 픽업 시각이 적혀 있지 않습니다. 아직 저희와 정하지 않으셨다면 지금 연락해 주세요.',
      noPlace: '예약에 픽업 장소가 적혀 있지 않습니다. 아직 저희와 정하지 않으셨다면 지금 연락해 주세요.',
      help: '기사님과 연락이 되지 않거나 내용이 틀렸으면 WhatsApp으로 연락하시거나 이 메일에 답장해 주세요.',
    },
    fourDays: {
      subject: (ref) => `[CocoTrip] 여행이 4일 남았습니다 (${ref})`,
      title: '여행이 4일 남았습니다',
      intro: '지금 예약된 내용입니다. 틀렸거나 바뀐 것이 있으면 WhatsApp으로 연락하시거나 이 메일에 답장해 주세요.',
    },
  },
};

const pickLang = (language) => (Object.hasOwn(COPY, language) ? language : 'en');
/** 한 줄로. 줄바꿈과 안 보이는 글자로 다른 줄을 꾸미지 못하게. */
const line = (value, max = 200) => (typeof value === 'string' ? value : '').replace(/\p{Cf}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, max);

/** 예약에서 메일에 쓰는 값 전부. 새 칸을 넣을 때는 손님이 봐도 되는 값인지 먼저 본다. */
export function tripFacts(booking, lang) {
  const meet = isMeetingPointBooking(booking);
  const t = COPY[pickLang(lang)];
  const back = isConcertVanReturn(booking); // 공연 뒤 귀가만: 픽업 시각·장소 대신 공연장 안내(van)가 있다
  const guests = Number(booking.paxCount);
  return {
    ref: line(booking.bookingRef || booking.orderID, 60),
    product: line(customerServiceLabel({ productType: booking.productType, memo: booking.memo }, lang), 120),
    date: line(booking.tourDate, 10),
    time: back ? '' : (meet ? MEETING_POINT_TIME : bookingPickupTime(booking) || ''),
    placeLabel: meet ? MEETING_POINT[pickLang(lang)].label : t.pickup,
    place: back ? '' : line(meet ? MEETING_POINT[pickLang(lang)].place : customerPickupLabel(booking.pickupLocation, lang)),
    placeNote: meet ? MEETING_POINT[pickLang(lang)].note : '',
    van: concertVanGuestRows(booking, pickLang(lang)).map(([label, value]) => [label, line(value, 300).replace(/ — /g, ' · ')]),
    back,
    guests: Number.isInteger(guests) && guests > 0 ? guests : 0,
  };
}

/** 같은 내용을 두 번 보내지 않게 견주는 값의 재료. 언어와 상관없이 영어로 만든다. */
export function dayBeforeKey(booking, driver) {
  const f = tripFacts(booking, 'en');
  return JSON.stringify([driver.name, driver.phone, driver.vehicle, f.date, f.time, f.place, f.van]);
}

const link = (href, text) => `<a href="${escapeHtml(href)}" style="color:${C.ink900};">${escapeHtml(text)}</a>`;

/** rows = [이름표, 값, 주소?]. 값이 빈 줄은 빠진다. */
function render({ lang, subject, title, notice, name, intro, rows, notes }) {
  const t = COPY[lang];
  const F = MAIL_FONT[lang];
  const shown = rows.filter(([, value]) => value);
  const contacts = [['WhatsApp', WHATSAPP.text, WHATSAPP.href], [t.email, EMAIL, `mailto:${EMAIL}`]];
  const p = (text, extra = '') => `<p style="margin:0 0 16px 0;font-size:16px;line-height:24px;${extra}">${escapeHtml(text)}</p>`;
  const table = (list) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${list.map(([label, value, href]) => `<tr>`
    + `<td valign="top" style="padding:10px 12px 10px 0;border-bottom:1px solid ${C.line200};width:36%;font-size:14px;line-height:22px;color:${C.ink600};">${escapeHtml(label)}</td>`
    + `<td valign="top" style="padding:10px 0;border-bottom:1px solid ${C.line200};font-size:16px;line-height:22px;font-weight:700;${label === t.ref ? `font-family:${MAIL_FONT_MONO};word-break:break-all;` : ''}">${href ? link(href, value) : escapeHtml(value)}</td></tr>`).join('')}</table>`;

  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper100};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper100};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.paper50};border:1px solid ${C.line400};border-radius:4px;"><tr><td style="padding:28px 20px;font-family:${F};color:${C.ink900};text-align:left;">
<p style="margin:0 0 20px 0;font-size:14px;line-height:20px;font-weight:700;letter-spacing:1px;">CocoTrip</p>
<h1 style="margin:0 0 16px 0;font-size:22px;line-height:30px;font-weight:700;">${escapeHtml(title)}</h1>
${notice ? `<p style="margin:0 0 20px 0;padding:12px 16px;border:2px solid ${C.ink900};border-radius:4px;font-size:16px;line-height:24px;font-weight:700;">${escapeHtml(notice)}</p>` : ''}
${p(t.hello(name))}
${p(intro)}
${table(shown)}
<div style="height:20px;line-height:20px;">&nbsp;</div>
${notes.filter(Boolean).map((note) => p(note)).join('\n')}
<h2 style="margin:12px 0 4px 0;font-size:16px;line-height:24px;font-weight:700;">${escapeHtml(t.contact)}</h2>
${table(contacts)}
<p style="margin:20px 0 0 0;font-size:14px;line-height:20px;">${link('https://cocotripkr.com', 'cocotripkr.com')}</p>
</td></tr></table>
</td></tr></table>
</body>
</html>`;

  const text = [
    title, '', ...(notice ? [notice, ''] : []), t.hello(name), '', intro, '',
    ...shown.map(([label, value]) => `${label}: ${value}`), '',
    ...notes.filter(Boolean).flatMap((note) => [note, '']),
    t.contact, ...contacts.map(([label, value]) => `${label}: ${value}`), '', 'cocotripkr.com',
  ].join('\n');
  return { subject, html, text };
}

/** 운영자가 이름 칸에 '-' 만 적은 예약이 있다(예약 캘린더). */
const guestName = (name) => { const s = line(name, 60); return /[\p{L}\p{N}]/u.test(s) ? s : ''; };

function tripRows(f, t) {
  return [
    [t.ref, f.ref],
    [t.product, f.product],
    [t.date, f.date],
    [t.time, f.time && `${f.time}${t.koreaTime}`],
    [f.placeLabel, f.place],
    ...f.van,
  ];
}

/**
 * @param {{ booking: object, name?: string, driver: { name: string, phone: string, tel: string, vehicle?: string }, language?: string, correction?: boolean }} args
 *   driver.phone = 보이는 번호(+82 10-…), driver.tel = 누르는 번호(+8210…)
 */
export function buildDayBeforeEmail({ booking, name = '', driver, language, correction = false }) {
  const lang = pickLang(language);
  const t = COPY[lang];
  const d = t.dayBefore;
  const f = tripFacts(booking, lang);
  return render({
    lang,
    subject: (correction ? d.fixSubject : d.subject)(f.date, f.ref),
    title: d.title,
    notice: correction ? d.replaces : '',
    name: guestName(name),
    intro: d.intro,
    rows: [[t.driver, line(driver.name, 40)], [t.phone, driver.phone, `tel:${driver.tel}`], [t.vehicle, line(customerVehicleLabel(driver.vehicle), 60)], ...tripRows(f, t)],
    notes: [f.placeNote, !f.back && !f.time ? d.noTime : '', !f.back && !f.place ? d.noPlace : '', d.help],
  });
}

/** 손으로 넣은 예약의 4일 전 안내. 취소·환불 약속도, 로그인해야 열리는 화면의 단추도 없다. */
export function buildHandEnteredReminderEmail({ booking, name = '', language }) {
  const lang = pickLang(language);
  const t = COPY[lang];
  const f = tripFacts(booking, lang);
  return render({
    lang,
    subject: t.fourDays.subject(f.ref),
    title: t.fourDays.title,
    notice: '',
    name: guestName(name),
    intro: t.fourDays.intro,
    rows: [...tripRows(f, t), [t.pax, f.guests ? t.people(f.guests) : '']],
    notes: [f.placeNote],
  });
}
