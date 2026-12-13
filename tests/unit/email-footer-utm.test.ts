/**
 * 2026-10-24 (유입·전환 점검) — 거래 메일 하단 사이트 링크에 UTM(email/footer/transactional).
 *   메일에서 들어온 방문이 GA/PostHog 에서 direct 로 섞이지 않게. 복구 메일(preview-lead-recovery)은 자체 UTM 그대로.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const UTM_LINK = 'href="https://cocotripkr.com/?utm_source=email&utm_medium=footer&utm_campaign=transactional"';

describe('transactional email footer links carry UTM', () => {
  it.each([
    ['api/_email-renderer.js', 2],
  ])('%s: %i footer link(s) with UTM, no bare site link left', (file, count) => {
    const src = read(file);
    expect(src.split(UTM_LINK).length - 1).toBe(count);
    expect(src).not.toContain('href="https://cocotripkr.com"');
  });

  // 2026-12-13 (안 C 틀): 주소를 상수로 두고 href 에 escapeAttr 로 넣는다(& → &amp;) → 만든 HTML 을 본다.
  it('api/_send-email.js: confirmation HTML has 1 footer link with UTM, no bare site link left', async () => {
    const { buildDefaultConfirmationEmail } = await import('../../api/_send-email.js');
    const booking = { bookingRef: 'CT-1', customerName: 'Alex', product: 'tour_seoul_night', tourDate: '2026-12-20', paxCount: 2, amountUSD: '10.00' };
    for (const lang of ['en', 'ko', 'ja', 'zh']) {
      const { html } = buildDefaultConfirmationEmail(booking, null, null, lang);
      expect(html.split(UTM_LINK.replace(/&/g, '&amp;')).length - 1, lang).toBe(1);
      expect(html).not.toContain('href="https://cocotripkr.com"');
    }
    expect(read('api/_send-email.js')).not.toContain('href="https://cocotripkr.com"');
  });

  it('the recovery email keeps its own campaign UTM (untouched)', () => {
    expect(read('api/_crons/preview-lead-recovery.js')).toContain("'https://cocotripkr.com/planner?utm_source=email&utm_medium=recovery&utm_campaign=preview_lead'");
  });
});
