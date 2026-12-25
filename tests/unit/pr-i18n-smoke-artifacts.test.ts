import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/pr-i18n-smoke.yml'), 'utf8');

describe('PR i18n smoke artifact isolation', () => {
  it('retains distinct HTML and test output folders for each sequential Playwright call', () => {
    const stepNames = [
      'Run i18n locale smoke (3 viewports)',
      'Run SPA nav smoke (3 viewports)',
      'Run analytics guard + charter entry friction (3 viewports)',
    ];
    const htmlFolders: string[] = [];
    const testFolders: string[] = [];

    for (const name of stepNames) {
      const step = workflow.split(`- name: ${name}`)[1].split('\n      - name: ')[0];
      const htmlFolder = step.match(/PLAYWRIGHT_HTML_OUTPUT_DIR:\s*(\S+)/)?.[1];
      const testFolder = step.match(/--output\s+(\S+)/)?.[1];
      expect(htmlFolder, `${name} must isolate its HTML report`).toBeTruthy();
      expect(testFolder, `${name} must isolate traces and test artifacts`).toBeTruthy();
      expect(htmlFolder?.startsWith('tests/report/'), `${name} HTML report must stay under the upload root`).toBe(true);
      htmlFolders.push(htmlFolder || '');
      testFolders.push(testFolder || '');
    }

    expect(new Set(htmlFolders).size).toBe(3);
    expect(new Set(testFolders).size).toBe(3);
  });

  it('always uploads isolated HTML reports containing failed-test attachments', () => {
    const upload = workflow.split('- name: Upload Playwright report')[1];

    expect(workflow).toContain("if: always() && env.SITE != ''");
    expect(upload).toContain('path: tests/report/');
    expect(upload).not.toContain('test-results/');
    expect(upload).not.toMatch(/(?:^|\s)auth(?:\/|\s|$)/i);
    expect(upload).not.toContain('**');
    expect(upload).not.toMatch(/path:\s*\|/);
    expect(upload).toContain('retention-days: 14');
  });

  // 필수 검사는 이름으로만 판정된다 → 화면을 안 본 실행이 `smoke` 라는 이름을 쓰면 안 본 PR 이 합쳐진다.
  const scope = workflow.split('\n  scope:\n')[1].split('\n  smoke:\n')[0];
  const smoke = workflow.split('\n  smoke:\n')[1];
  const step = (name: string) => smoke.split(`- name: ${name}`)[1].split('\n      - name: ')[0];

  it('uses the required check name only after pages were opened or when there is no page to look at', () => {
    expect(smoke).toContain('needs: scope');
    const preview = "github.event.deployment_status.state == 'success' && github.event.deployment.environment == 'Preview' && github.event.deployment.creator.login == 'vercel[bot]'";
    const onGithub = "needs.scope.outputs.mode == 'github' && needs.scope.outputs.run == 'true'";
    expect(smoke.match(/^ {4}name: (.+)$/m)?.[1]).toBe(
      `\${{ ((${preview}) || needs.scope.outputs.mode == 'none' || (${onGithub})) && 'smoke' || (needs.scope.outputs.mode == 'github' && 'smoke-after-ready' || 'smoke-needs-preview') }}`,
    );
    // 이름이 `smoke` 인데 job 이 건너뛰어지면 GitHub 가 통과로 센다 → 실행 조건도 같은 배포만 받는다.
    expect(smoke.split('\n    runs-on:')[0].replace(/\s+/g, ' ')).toContain(
      `(github.event_name == 'deployment_status' && ${preview}))`,
    );
    // run == 'true' 면 반드시 화면을 연다.
    expect(smoke).toContain("(needs.scope.outputs.run == 'true' && 'github')");
    expect(scope).toContain('SMOKE_HEAD_MESSAGE="$message" bash scripts/vercel-ignore.sh --smoke-mode');
    // 목록을 못 읽으면 가장 엄한 쪽.
    expect(scope).toMatch(/^ {10}mode=preview\n {10}run=false$/m);
  });

  it('starts on every pull request, also when a draft becomes ready', () => {
    const on = workflow.split('\non:\n')[1].split('\nconcurrency:')[0];
    expect(on).toContain('deployment_status:');
    expect(on).toContain('types: [opened, synchronize, reopened, ready_for_review]');
    // 필터에 걸려 실행이 없으면 `smoke` 가 영영 안 생겨 합치기가 막힌다.
    expect(on).not.toMatch(/^\s*(paths|paths-ignore):/m);
  });

  it('gives no secret to the site built on GitHub', () => {
    const lines = workflow.split('\n').filter((line) => !line.trim().startsWith('#') && line.includes('secrets.'));
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.trim()).toBe(
        "VERCEL_AUTOMATION_BYPASS_SECRET: ${{ github.event_name == 'deployment_status' && secrets.VERCEL_AUTOMATION_BYPASS_SECRET || '' }}",
      );
    }
    const site = readFileSync(resolve(process.cwd(), 'scripts/ci/smoke-site.sh'), 'utf8');
    expect(site).toContain('VITE_FIREBASE_API_KEY=offline-dummy-key');
    expect(site).toContain('scripts/ci/static-serve.mjs');
    const code = site.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
    // vite dev·preview 서버는 /api 를 운영으로 넘긴다.
    expect(code).not.toMatch(/vite (?:preview|dev)\b|cocotripkr\.com/);
    // 미리보기 빌드가 하던 타입 검사를 이 길에서도 한다.
    expect(code).toMatch(/npx tsc -b/);
  });

  it('looks at the same pages on GitHub and on a preview', () => {
    const specs = [...smoke.matchAll(/tests\/e2e\/([a-z0-9-]+)\.spec\.ts/g)].map((m) => m[1]);
    expect(new Set(specs)).toEqual(new Set([
      'i18n-locale-smoke', 'nav-link-transitions', 'analytics-guard', 'charter-entry-friction', 'charter-funnel-probe',
    ]));
    for (const name of [
      'Run i18n locale smoke (3 viewports)',
      'Run SPA nav smoke (3 viewports)',
      'Run analytics guard + charter entry friction (3 viewports)',
    ]) {
      expect(step(name)).toContain("if: env.SITE != ''");
      expect(step(name)).toContain("BASE_URL: ${{ github.event.deployment_status.target_url || 'http://127.0.0.1:4173' }}");
    }
  });

  it('proves on a broken copy that the check can fail, when the check itself changes', () => {
    expect(step('Prove the check fails on a broken page')).toContain("needs.scope.outputs.self == 'true'");
    expect(scope).toContain('if [ "$self" = "true" ]; then run=true; fi');
    const proof = readFileSync(resolve(process.cwd(), 'scripts/ci/smoke-proof.sh'), 'utf8');
    // 멀쩡한 쪽 통과 → 망가진 쪽 실패를 짝으로 본다. 한쪽만 보면 "검사 0개"도 실패라 가짜 증거가 된다.
    expect(proof).toMatch(/expect_result pass "\$GOOD"[^\n]*\n\s*expect_result fail "\$BAD"/);
    // 증거에 쓰는 시험 이름이 실제 spec 에 있다.
    for (const m of proof.matchAll(/^check (\S+) '([^']+)'/gm)) {
      const spec = readFileSync(resolve(process.cwd(), `tests/e2e/${m[1]}.spec.ts`), 'utf8');
      const title = m[2].replace(/^i18n: ko /, '');
      expect(spec, m[2]).toContain(title);
    }
  });
});
