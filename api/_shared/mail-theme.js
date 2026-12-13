// Booking email colours and fonts (2026-12-13, design C v2).
// Emails cannot read CSS variables, so these are hex copies of src/styles/editorial.css tokens.
// tests/unit/booking-mail-ticket-c-20261213.test.ts checks every value against editorial.css.
export const MAIL_COLOR = {
  paper50: '#FBFAF7', // --ecp-paper-50  sheet
  paper100: '#F3F1EC', // --ecp-paper-100 outer ground
  ink900: '#14141A', // --ecp-ink-900   text, filled button
  ink600: '#4E4E59', // --ecp-ink-600   labels
  ink500: '#63636E', // --ecp-ink-500   small print
  ink400: '#7B7B86', // --ecp-ink-400   filled-button rim (mid grey stays visible after dark-mode inversion)
  line200: '#DFDACF', // --ecp-line-200  hairlines
  line400: '#C9C3B6', // --ecp-line-400  ticket border, outline buttons
  amber700: '#8A5A00', // --ecp-amber-700 reconciliation title
};

// System fonts only (no web fonts in mail). Order per language so Japanese kanji do not fall back to a Chinese face.
export const MAIL_FONT = {
  en: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
  ko: "-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif",
  ja: "-apple-system,BlinkMacSystemFont,'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic',Meiryo,'Noto Sans JP',sans-serif",
  zh: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif",
};
export const MAIL_FONT_MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace";
