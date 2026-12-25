import type { Language } from '@/i18n';

/** 운영 앱 공통 머리글과 아래 메뉴 문구. */
export const adminNavCopy = {
  ko: { nav: '운영 앱 메뉴', today: '오늘', calendar: '예약', inquiries: '문의', payments: '결제', numbers: '숫자', all: '전체', back: '뒤로', refresh: '새로고침' },
  en: { nav: 'Operations app menu', today: 'Today', calendar: 'Bookings', inquiries: 'Inquiries', payments: 'Payments', numbers: 'Numbers', all: 'Menu', back: 'Back', refresh: 'Refresh' },
  ja: { nav: '運営アプリのメニュー', today: '今日', calendar: '予約', inquiries: '問い合わせ', payments: '決済', numbers: '数字', all: 'メニュー', back: '戻る', refresh: '更新' },
  zh: { nav: '运营应用菜单', today: '今天', calendar: '预订', inquiries: '咨询', payments: '付款', numbers: '数据', all: '全部', back: '返回', refresh: '刷新' },
} satisfies Record<Language, Record<string, string>>;
