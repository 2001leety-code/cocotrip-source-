/**
 * pre-push 훅 계약 — 여러 작업트리가 같은 PC 에서 동시에 push 할 때의 기본값 잠금.
 *
 * 배경(2026-12-12): 두 작업트리의 push 훅 vitest 가 겹쳐 한쪽 push 가 시간 초과로
 * 34분 늦어졌다. 그래서 훅이
 *   1) vitest 일꾼 수를 6(또는 검사한 VITEST_MAX_WORKERS)으로 묶고 export 한다
 *      (vitest 4 는 VITEST_MAX_WORKERS 를 스스로 읽어 CLI 값을 덮는다),
 *   2) 기록 파일을 작업트리별 폴더·이름으로 남긴다,
 *   3) git-common-dir 아래 자물쇠 폴더로 한 번에 한 훅만 돌게 한다.
 *
 * 이 파일은 훅 글자만 본다. 실제 동작(겹침 없음, 실패·TERM 뒤 놓기, 오래된 자물쇠
 * 치우기, 상한 exit 1)은 `bash scripts/test-prepush-lock.sh` 가 임시 저장소에서 잰다.
 * 그 대본이 기대는 타이머 줄(LOCK_*=값 + 빈칸)도 여기서 잠근다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HOOK_PATH = fileURLToPath(new URL('../../scripts/git-hooks/pre-push', import.meta.url));
const hook = readFileSync(HOOK_PATH, 'utf8');
const lines = hook.split('\n');

function lineOf(needle: string): number {
  return lines.findIndex((l) => l.includes(needle));
}

describe('pre-push 훅: 검사 5개와 건너뛰기 줄은 그대로', () => {
  it('5단계 run_step 이 모두 있고 순서가 1~5 다', () => {
    const steps = lines.filter((l) => /^run_step [1-5] /.test(l)).map((l) => l.slice(9, 10));
    expect(steps).toEqual(['1', '2', '3', '4', '5']);
    expect(hook).toContain('run_step 1 "npm run build (= tsc -b && vite build)" npm run build');
    expect(hook).toContain('npx --no-install vitest run --maxWorkers="$PREPUSH_WORKERS"');
    expect(hook).toContain('run_step 3 "npx size-limit" npx --no-install size-limit');
    expect(hook).toContain('node scripts/lint-mistake-patterns.mjs origin/main');
    expect(hook).toContain('node scripts/check-hooks-rule.mjs origin/main');
  });

  it('CI 건너뛰기와 SKIP_PREPUSH 줄이 남아 있다', () => {
    expect(hook).toContain(
      'if [ "$CI" = "true" ] || [ "$GITHUB_ACTIONS" = "true" ] || [ "$VERCEL" = "1" ]; then',
    );
    expect(hook).toContain('if [ "$SKIP_PREPUSH" = "1" ]; then');
  });
});

describe('pre-push 훅: vitest 일꾼 수', () => {
  it('VITEST_MAX_WORKERS 를 검사하고 기본 6 이다', () => {
    expect(hook).toContain('PREPUSH_WORKERS="${VITEST_MAX_WORKERS:-6}"');
    expect(hook).toContain("''|*[!0-9]*|0*)");
    expect(hook).toContain('PREPUSH_WORKERS=6');
  });

  it('고른 값을 2단계보다 먼저 export 한다 (vitest 가 이 환경 변수로 CLI 값을 덮기 때문)', () => {
    const assign = lineOf('VITEST_MAX_WORKERS="$PREPUSH_WORKERS"');
    const exported = lineOf('export VITEST_MAX_WORKERS');
    const step2 = lineOf('run_step 2 ');
    expect(assign).toBeGreaterThan(-1);
    expect(exported).toBeGreaterThan(assign);
    expect(step2).toBeGreaterThan(exported);
    expect(lines[step2]).toContain('--maxWorkers="$PREPUSH_WORKERS"');
  });
});

describe('pre-push 훅: 작업트리별 기록', () => {
  it('기록 폴더와 파일 이름에 작업트리 이름이 들어간다', () => {
    expect(hook).toContain('LOGDIR="$LOGBASE/cocotrip-prepush-$WT_NAME-$WT_SUM"');
    expect(hook).toContain('log="$LOGDIR/cocotrip-prepush-$WT_NAME-step-$step_num.log"');
    expect(hook).not.toMatch(/cocotrip-prepush-step-/);
  });

  it('1단계 전에 일꾼 수·기록 폴더 알림 줄을 찍는다', () => {
    const notice = lineOf('echo "[pre-push] vitest workers=$PREPUSH_WORKERS | logs=$LOGDIR"');
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(lineOf('run_step 1 '));
  });
});

describe('pre-push 훅: push 자물쇠', () => {
  it('자리 = git-common-dir 아래 cocotrip-prepush-hook-lock, -p 없는 mkdir 로 잡는다', () => {
    expect(hook).toContain('--git-common-dir');
    expect(hook).toContain('LOCK_DIR="$LOCK_COMMON/cocotrip-prepush-hook-lock"');
    expect(hook).toContain('if mkdir "$LOCK_DIR" 2>/dev/null; then');
    expect(hook).not.toMatch(/mkdir\s+-p\s+"\$LOCK_DIR"/);
  });

  it('자물쇠는 건너뛰기 줄 뒤, 1단계 앞에서 잡는다', () => {
    const skip = lineOf('if [ "$SKIP_PREPUSH" = "1" ]; then');
    const acquire = lineOf('lock_try || lock_rc=$?');
    expect(skip).toBeGreaterThan(-1);
    expect(acquire).toBeGreaterThan(skip);
    expect(lineOf('run_step 1 ')).toBeGreaterThan(acquire);
  });

  it('trap 은 잡은 뒤에만 건다 (EXIT 놓기, INT 130, TERM/HUP 143)', () => {
    const trapLines = lines
      .map((l, i) => ({ l: l.trim(), i }))
      .filter(({ l }) => l.startsWith('trap '));
    expect(trapLines.map(({ l }) => l)).toEqual([
      "trap 'lock_release' EXIT",
      "trap 'exit 130' INT",
      "trap 'exit 143' TERM HUP",
    ]);
    const held = lineOf('LOCK_HELD=1');
    expect(held).toBeGreaterThan(lineOf('lock_try || lock_rc=$?'));
    for (const { i } of trapLines) expect(i).toBeGreaterThan(held);
  });

  it('오래됨 60분·기다림 상한 60분·10초마다·1분마다 (시험 대본이 이 줄 꼴에 기댐)', () => {
    expect(hook).toMatch(/^LOCK_MAX_AGE=3600 /m);
    expect(hook).toMatch(/^LOCK_WAIT_MAX=3600 /m);
    expect(hook).toMatch(/^LOCK_POLL=10 /m);
    expect(hook).toMatch(/^LOCK_NOTE=60 /m);
    expect(hook).toMatch(/^LOCK_PID_MIN_AGE=30 /m);
  });

  it('놓기·치우기는 token 이 맞을 때만 owner 파일과 빈 폴더를 지운다', () => {
    expect(hook).toContain('if [ "$lock_cur" = "$LOCK_TOKEN" ]; then');
    expect(hook).toContain('if [ "$lock_cur" = "$1" ]');
    expect(hook).toContain('rmdir "$LOCK_DIR"');
  });

  // Astra 검토(12/12) 1번: 옛 판은 자물쇠 폴더를 mv 로 옮긴 뒤 token 을 봐서, 그 사이
  // 새 주인의 자물쇠를 옮기거나 지울 수 있었다.
  it('치우기·놓기는 작은 두 번째 자물쇠(.steal) 안에서 token 을 다시 읽고 지운다', () => {
    expect(hook).toContain('if mkdir "$LOCK_DIR.steal" 2>/dev/null; then');
    for (const fn of ['lock_steal() {', 'lock_release() {']) {
      const start = lineOf(fn);
      const end = lines.findIndex((l, i) => i > start && l === '}');
      const body = lines.slice(start, end);
      const guard = body.findIndex((l) => l.includes('lock_guard_take'));
      const read = body.findIndex((l) => l.includes('lock_cur=$(lock_read "$LOCK_DIR/owner" token'));
      const del = body.findIndex((l) => l.includes('rm -f "$LOCK_DIR/owner"'));
      expect(start).toBeGreaterThan(-1);
      expect(guard).toBeGreaterThan(-1);
      expect(read).toBeGreaterThan(guard);
      expect(del).toBeGreaterThan(read);
    }
    // 자물쇠 폴더 자체를 옮기지 않는다 (owner.tmp -> owner 이름 바꾸기만 남음)
    expect(hook).not.toMatch(/\bmv\b[^\n]*"\$LOCK_DIR"(\s|$)/m);
  });

  // Astra 검토(12/12) 2번: 상한에 닿은 회차에는 남의 자물쇠를 치우지 않고 끝낸다.
  it('기다림 상한 확인이 오래된 자물쇠 치우기보다 먼저다', () => {
    const cap = lineOf('if [ "$lock_waited" -ge "$LOCK_WAIT_MAX" ]; then');
    const steal = lineOf('if lock_steal "$o_token"; then');
    expect(cap).toBeGreaterThan(-1);
    expect(steal).toBeGreaterThan(cap);
  });

  it('통째 지우기(rm -r) 0건, 자물쇠 길이 빈 값이면 아무것도 안 지운다', () => {
    expect(hook).not.toMatch(/\brm\s+-[a-zA-Z]*[rR]/);
    expect(hook).not.toMatch(/\brm\s+--recursive/);
    const emptyGuards = lines.filter((l) => l.trim() === 'if [ -z "$LOCK_DIR" ]; then');
    expect(emptyGuards.length).toBeGreaterThanOrEqual(3);
    expect(hook).toContain('if [ "$LOCK_HELD" = "1" ] && [ -n "$LOCK_DIR" ] && [ -n "$LOCK_TOKEN" ]; then');
  });

  it('owner 파일을 셸로 불러들이지 않는다', () => {
    expect(hook).not.toMatch(/^\s*(\.|source)\s+"?\$(LOCK_DIR|lock_grave)/m);
    expect(hook).not.toMatch(/\beval\b/);
  });
});

describe('pre-push 훅: 파일 꼴', () => {
  it('줄 끝은 LF 만, 깨진 글자 없음', () => {
    expect(hook.includes('\r')).toBe(false);
    expect(hook.includes(String.fromCharCode(0xfffd))).toBe(false);
  });

  it('새 echo 글자는 ASCII 만 (옛 SKIP_PREPUSH 안내 줄만 예외)', () => {
    const nonAscii = lines.filter(
      (l) => /^\s*echo /.test(l) && /[^\x00-\x7F]/.test(l) && !l.includes('SKIP_PREPUSH=1'),
    );
    expect(nonAscii).toEqual([]);
  });
});
