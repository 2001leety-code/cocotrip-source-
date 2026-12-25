/**
 * 자동 접수 확인 전용 결정론 템플릿.
 * 운영자가 검토해 보내는 최종 responseWorkflow 문구와 버전을 공유하지 않는다.
 */
const COPY = {
  ko: {
    subject: 'CocoTrip 문의가 접수되었습니다',
    charter: '전세 차량 문의와 여행 정보를 확인했습니다. 담당자가 차량 가능 여부와 최종 견적을 확인한 뒤 안내드리겠습니다.',
    referenceEstimate: '입력 화면의 참고 견적은 확정 금액이나 예약 확정이 아닙니다.',
    tour_custom: '맞춤 여행 문의를 확인했습니다. 담당자가 일정과 요청사항을 검토한 뒤 가능한 구성과 다음 단계를 안내드리겠습니다.',
    bus: '버스 상담 문의를 확인했습니다. 담당자가 일정, 인원, 차량 가능 여부를 검토한 뒤 안내드리겠습니다.',
    price: '가격 문의도 정상 접수됐으며, 담당자가 최종 견적을 검증한 뒤 별도 답변에 포함하겠습니다.',
    closing: '이 메일은 문의가 정상 접수됐다는 자동 확인입니다. 담당자가 내용을 검토한 뒤 별도로 답변드리겠습니다. 감사합니다.\n\nCocoTrip 팀',
  },
  en: {
    subject: 'We received your CocoTrip inquiry',
    charter: 'We received your private vehicle inquiry and trip details. A CocoTrip coordinator will verify vehicle availability and the final quote before replying.',
    referenceEstimate: 'Any reference estimate shown in the inquiry form is not a confirmed price or booking.',
    tour_custom: 'We received your custom tour inquiry. A CocoTrip coordinator will review your schedule and requests, then reply with the available options and next steps.',
    bus: 'We received your bus inquiry. A CocoTrip coordinator will review the date, group size, and vehicle availability before replying.',
    price: 'Your pricing question was also received. A coordinator will verify the final quote and include it in a separate reply.',
    closing: 'This is an automatic confirmation that your inquiry was received. A coordinator will review the details and reply separately.\n\nThank you,\nCocoTrip Team',
  },
  ja: {
    subject: 'CocoTripへのお問い合わせを受け付けました',
    charter: '専用車のお問い合わせと旅行情報を確認しました。担当者が車両の空き状況と最終見積もりを確認してからご案内します。',
    referenceEstimate: '入力画面の参考見積もりは、確定料金または予約確定ではありません。',
    tour_custom: 'オーダーメイド旅行のお問い合わせを確認しました。担当者が日程とご要望を確認し、可能なプランと次の手順をご案内します。',
    bus: 'バスのお問い合わせを確認しました。担当者が日程、人数、車両の空き状況を確認してからご案内します。',
    price: '料金についてのご質問も受け付けました。担当者が最終見積もりを確認し、別途の返信でご案内します。',
    closing: 'このメールは、お問い合わせを正常に受け付けたことをお知らせする自動確認です。担当者が内容を確認し、別途返信します。\n\nありがとうございます。\nCocoTripチーム',
  },
  zh: {
    subject: '我们已收到您的 CocoTrip 咨询',
    charter: '我们已收到您的包车咨询和行程信息。工作人员会确认车辆情况和最终报价后回复您。',
    referenceEstimate: '咨询页面显示的参考估价不代表最终价格或预订确认。',
    tour_custom: '我们已收到您的定制旅行咨询。工作人员会查看行程和需求，并回复可行方案及下一步安排。',
    bus: '我们已收到您的巴士咨询。工作人员会确认日期、人数和车辆情况后回复您。',
    price: '您的价格问题也已收到。工作人员会核实最终报价，并在后续回复中另行说明。',
    closing: '此邮件为咨询已成功提交的自动确认。工作人员审核详情后会另行回复。\n\n谢谢！\nCocoTrip 团队',
  },
};

export function buildAutomaticInquiryAckTemplate(inquiry = {}) {
  const language = String(inquiry.language || '').trim().toLowerCase();
  const inquiryType = String(inquiry.vehicle || '').trim();
  const copy = COPY[language];
  if (!copy || !['charter', 'bus', 'tour_custom'].includes(inquiryType)) return null;
  const referenceEstimate = inquiryType === 'charter' && inquiry.contractVersion === 'inquiry.v2'
    ? ` ${copy.referenceEstimate}`
    : '';
  return {
    subject: copy.subject,
    body: `${copy[inquiryType]}${referenceEstimate} ${copy.price}\n\n${copy.closing}`,
    language,
  };
}

/**
 * 로그인하지 않은 손님용. 누구나 남의 주소를 적을 수 있으므로 "이 주소로 문의가 들어왔다"고만 말한다.
 * 손님이 적은 글(이름·요청사항·지역 등)은 한 글자도 넣지 않는다. 바뀌는 칸은 우리 목록의 문의 종류와 꼴을 확인한 날짜뿐이다.
 * 답하는 시각은 약속하지 않는다.
 */
const GUEST_COPY = {
  ko: {
    subject: 'CocoTrip에 견적 문의가 접수되었습니다',
    hello: '안녕하세요, CocoTrip입니다.',
    received: '누군가 cocotripkr.com에서 이 이메일 주소로 견적 문의를 남기셨습니다.',
    request: '문의 종류', date: '여행 날짜',
    types: { charter: '기사님이 있는 전용 차량', bus: '대형 버스', tour_custom: '맞춤 투어' },
    mine: '직접 남기신 문의라면 지금 더 하실 일은 없습니다. 내용을 확인하고 최대한 빨리 이 주소로 답변드리겠습니다. 이 메일은 가격 안내나 예약 확정이 아닙니다.',
    notMine: '문의를 남기신 적이 없다면 이 메일은 무시하셔도 됩니다. 예약이나 결제는 이루어지지 않았습니다.',
    contact: '더 알려 주실 내용이 있으면 이 메일에 답장하시거나 WhatsApp +82 10-8714-0611로 보내 주세요.',
    sign: 'CocoTrip 드림',
  },
  en: {
    subject: 'We received a quote request at CocoTrip',
    hello: 'Hello from CocoTrip,',
    received: 'Someone left a quote request on cocotripkr.com with this email address.',
    request: 'Request', date: 'Travel date',
    types: { charter: 'Private car with a driver', bus: 'Large bus', tour_custom: 'Custom tour' },
    mine: 'If this was you, there is nothing more to do for now. We will check the details and reply to this address as soon as we can. This email is not a price or a booking confirmation.',
    notMine: 'If this was not you, please ignore this email. No booking or payment has been made.',
    contact: 'If you would like to add anything, reply to this email or message us on WhatsApp at +82 10-8714-0611.',
    sign: 'CocoTrip',
  },
  ja: {
    subject: 'CocoTripで見積もりのお問い合わせを受け付けました',
    hello: 'CocoTripです。',
    received: 'cocotripkr.comで、このメールアドレスを使って見積もりのお問い合わせがありました。',
    request: 'お問い合わせの種類', date: 'ご旅行日',
    types: { charter: 'ドライバー付き専用車', bus: '大型バス', tour_custom: 'オーダーメイドツアー' },
    mine: 'ご本人のお問い合わせでしたら、今していただくことはありません。内容を確認し、できるだけ早くこのアドレスにお返事します。このメールは料金のご案内や予約確定ではありません。',
    notMine: 'お心当たりがない場合は、このメールは無視していただいて問題ありません。予約もお支払いも行われていません。',
    contact: '追加でお知らせいただくことがありましたら、このメールに返信するか、WhatsApp +82 10-8714-0611 までご連絡ください。',
    sign: 'CocoTrip',
  },
  zh: {
    subject: 'CocoTrip 已收到一份报价咨询',
    hello: '您好，这里是 CocoTrip。',
    received: '有人在 cocotripkr.com 使用此邮箱地址提交了报价咨询。',
    request: '咨询类型', date: '出行日期',
    types: { charter: '含司机的专车', bus: '大型巴士', tour_custom: '定制行程' },
    mine: '如果是您本人提交的，目前无需再做任何操作。我们会查看内容，并尽快回复到此邮箱。本邮件不是报价，也不是预订确认。',
    notMine: '如果不是您提交的，请忽略此邮件。没有产生任何预订或付款。',
    contact: '如需补充信息，请直接回复此邮件，或通过 WhatsApp +82 10-8714-0611 联系我们。',
    sign: 'CocoTrip',
  },
};

/** 'YYYY-MM-DD' 이고 진짜 있는 날짜일 때만. 그 밖의 글은 메일에 싣지 않는다. */
function plainDate(value) {
  const text = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const at = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === text ? text : '';
}

export function buildGuestInquiryAckTemplate(inquiry = {}) {
  const language = String(inquiry.language || '').trim().toLowerCase();
  const inquiryType = String(inquiry.vehicle || '').trim();
  const copy = Object.hasOwn(GUEST_COPY, language) ? GUEST_COPY[language] : null;
  if (!copy || !Object.hasOwn(copy.types, inquiryType)) return null;
  const date = plainDate(inquiry.eventDate);
  const facts = [`${copy.request}: ${copy.types[inquiryType]}`, ...(date ? [`${copy.date}: ${date}`] : [])].join('\n');
  return {
    subject: copy.subject,
    body: [copy.hello, copy.received, facts, copy.mine, copy.notMine, copy.contact, copy.sign].join('\n\n'),
    language,
  };
}
