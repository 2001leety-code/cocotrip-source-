// 5단계에서 아직 안 채운 필수 칸 — "다음" 단추가 왜 안 눌리는지 손님에게 알려 준다.
// 🔴 조건은 CharterWizard canAdvance 의 case 5 와 같아야 한다(마감 초과는 화면에 따로 안내가 있다).
import { isValidInternationalPhone } from '@/lib/phone-validation';
import { cleanContactEmail } from '../../../api/_shared/booking-contact.js';
import { pickupAgainstArrival } from './pickupAfterArrival';
import type { WizardState } from './types';

/** 화면의 영문 성·이름 두 칸이 모두 찼는가. 가입 프로필의 합친 이름(customerName)만으로는 두 칸이 비어 예약자 이름이 빈 채로 간다. */
export const charterHasGuestName = (state: WizardState): boolean =>
  !!(state.customerLastName || '').trim() && !!(state.customerFirstName || '').trim();

export type Step5Field = 'date' | 'time' | 'timeBeforeArrival' | 'terminal' | 'returnDate' | 'lodging' | 'name' | 'phone' | 'email' | 'address' | 'terms';

type Lang = 'ko' | 'en' | 'ja' | 'zh';

export const STEP5_MISSING_TITLE: Record<Lang, string> = {
  ko: '아직 안 채운 항목이 있습니다',
  en: 'Still needed before you continue',
  ja: 'まだ入力されていない項目があります',
  zh: '还有未填写的项目',
};

// 'address' 는 화면 이름표(호텔·픽업)를 그대로 쓰므로 여기 없다.
export const STEP5_FIELD_LABEL: Record<Exclude<Step5Field, 'address'>, Record<Lang, string>> = {
  date: { ko: '날짜', en: 'Date', ja: '日付', zh: '日期' },
  time: { ko: '픽업 시각', en: 'Pickup time', ja: 'ピックアップ時刻', zh: '接送时间' },
  timeBeforeArrival: { ko: '비행기 도착 뒤의 픽업 시각', en: 'Pickup time after your flight arrives', ja: '飛行機の到着後のピックアップ時刻', zh: '航班到达后的接送时间' },
  returnDate: { ko: '돌아오는 날짜', en: 'Return date', ja: '帰りの日付', zh: '返回日期' },
  lodging: { ko: '숙소 위치', en: 'Where you stay', ja: '宿泊場所', zh: '住宿地点' },
  terminal: { ko: '터미널', en: 'Terminal', ja: 'ターミナル', zh: '航站楼' },
  name: { ko: '이름', en: 'First and last name', ja: 'お名前', zh: '姓名' },
  phone: { ko: '휴대폰 번호', en: 'Mobile number', ja: '携帯電話番号', zh: '手机号码' },
  email: { ko: '이메일 주소', en: 'Email address', ja: 'メールアドレス', zh: '电子邮箱' },
  terms: { ko: '필수 약관 동의', en: 'Required agreements', ja: '必須の同意項目', zh: '必选同意项' },
};

export function charterStep5Missing(state: WizardState, termsAgreed: boolean): Step5Field[] {
  const airport = state.service === 'airport_transfer';
  const multi = state.service === 'multi_day';
  const checks: Array<[Step5Field, boolean]> = [
    ['date', !state.startDate],
    ['time', !state.pickupTime && !state.startTime],
    ['timeBeforeArrival', pickupAgainstArrival(state) === 'before'],
    ['returnDate', multi && (!state.endDate || (!!state.startDate && state.endDate < state.startDate))],
    ['lodging', multi && !state.lodgingLocation],
    ['terminal', airport && state.origin === 'ICN' && !(state.airport && state.airport.terminal)],
    ['name', !charterHasGuestName(state)],
    ['phone', !isValidInternationalPhone(state.customerPhone || '')],
    ['email', !cleanContactEmail(state.customerEmail)],
    ['address', !(state.meetingPlace || '').trim()],
    ['terms', !termsAgreed],
  ];
  return checks.filter(([, missing]) => missing).map(([field]) => field);
}
