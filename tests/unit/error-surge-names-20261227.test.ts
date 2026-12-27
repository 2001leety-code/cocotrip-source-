import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { surgeName } from '../../api/_shared/error-surge-names.js';

/** 쉬운 이름을 붙여 둔 오류가 코드에서 이름이 바뀌면, 화면에는 "이름을 모르는 오류"만 남는다. 그때 여기서 걸린다. */
describe('자주 난 오류의 쉬운 이름', () => {
  it.each([
    ['push-vapid-auth-failed', 'api/_send-push.js'],
    ['pdf-capture-cutoff', 'api/alert-pdf-cutoff.js'],
    ['plan-quality-local-tag-low', 'api/_ai_core/geminiPipeline.js'],
    ['llm-switch-claude-unavailable', 'api/_shared/llm/index.js'],
  ])('%s 는 아직 %s 가 남기는 이름이고, 쉬운 말로 나온다', (key, file) => {
    expect(readFileSync(file, 'utf8')).toContain(key);
    expect(surgeName(`에러 폭증 — ${key}`)).not.toBe('이름을 모르는 오류');
    expect(surgeName(`에러 폭증 — ${key}`)).not.toMatch(/[a-z]{4,}/);
  });

  it('모르는 이름이거나 비어 있으면 코드용 이름을 보이지 않는다', () => {
    expect(surgeName('에러 폭증 — something-new')).toBe('이름을 모르는 오류');
    expect(surgeName(undefined)).toBe('이름을 모르는 오류');
  });
});
