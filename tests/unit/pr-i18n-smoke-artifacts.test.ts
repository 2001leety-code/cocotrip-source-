import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/pr-i18n-smoke.yml'), 'utf8');

describe('PR i18n smoke artifact isolation', () => {
  it('retains distinct HTML and test output folders for each sequential Playwright call', () => {
    const stepNames = [
      'Run i18n locale smoke against preview URL (3 viewports)',
      'Run SPA nav smoke against preview URL (3 viewports)',
      'Run analytics guard + charter entry friction against preview URL (3 viewports)',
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

    expect(workflow).toContain("if: always() && github.event_name == 'deployment_status'");
    expect(upload).toContain('path: tests/report/');
    expect(upload).not.toContain('test-results/');
    expect(upload).not.toMatch(/(?:^|\s)auth(?:\/|\s|$)/i);
    expect(upload).not.toContain('**');
    expect(upload).not.toMatch(/path:\s*\|/);
    expect(upload).toContain('retention-days: 14');
  });

  // 2026-12-23: 미리보기는 [preview] 커밋에만 생긴다 → 섞인 PR 의 빈 통과가 필수 검사 이름을 쓰면
  // 미리보기 검사 없이 합칠 수 있게 된다.
  it('uses the required check name only after a real preview run or when no preview is needed', () => {
    const smoke = workflow.split('\n  smoke:\n')[1];
    expect(smoke).toContain('needs: scope');
    expect(smoke.match(/^ {4}name: (.+)$/m)?.[1]).toBe(
      "${{ (github.event.deployment_status.state == 'success' || needs.scope.outputs.preview_needed == 'false') && 'smoke' || 'smoke-needs-preview' }}",
    );
    const scope = workflow.split('\n  scope:\n')[1].split('\n  smoke:\n')[0];
    expect(scope).toContain('bash scripts/vercel-ignore.sh --classify');
    expect(scope).toMatch(/^ {10}needed=true$/m);
  });
});
