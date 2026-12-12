#!/usr/bin/env bash
# Test for scripts/git-hooks/pre-push: push lock + vitest workers + per-worktree logs.
# Runs the REAL hook file inside a throwaway git repo (2 worktrees: one name with a
# space, one Korean name) with fake npm/npx/node first on PATH. Takes ~130 s and
# never touches this repo's .git (the lock is created in the throwaway repo's .git).
# Only the wait/timeout cases use a sed copy (pre-push-fast) with shorter timers.
# The race cases put fake cat/mv/sed first on PATH to force one exact order.
# 실행: bash scripts/test-prepush-lock.sh
# 옛 훅으로 돌려 보기: PREPUSH_HOOK=/path/to/old/pre-push bash scripts/test-prepush-lock.sh

set -u
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
HOOK="${PREPUSH_HOOK:-$SCRIPT_DIR/git-hooks/pre-push}"
PASS=0
FAIL=0
LAST_OUT=""
CASE=init
unset CI GITHUB_ACTIONS VERCEL SKIP_PREPUSH VITEST_MAX_WORKERS GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_PREFIX

# t "<name>" '<shell test>'  -- the test is eval'ed; on failure the last hook output is shown
t() {
  if eval "$2"; then
    PASS=$((PASS + 1))
    echo "  PASS: $1"
  else
    FAIL=$((FAIL + 1))
    echo "  FAIL: $1"
    if [ -n "$LAST_OUT" ] && [ -f "$LAST_OUT" ]; then
      sed 's/^/      | /' "$LAST_OUT"
    fi
  fi
}

ROOT=$(mktemp -d 2>/dev/null) || { echo "mktemp -d failed"; exit 1; }
# repo path with a space + Korean, like the real repo, so the lock path is quoted-tested too
REPO="$ROOT/본 저장소 repo"
WT_A="$ROOT/wt space a"
WT_B="$ROOT/작업 트리 b"
LOCK="$REPO/.git/cocotrip-prepush-hook-lock"
BIN="$ROOT/bin"
FAST="$ROOT/pre-push-fast"
mkdir -p "$BIN" "$ROOT/logs" "$ROOT/nogit"

git init -q -b main "$REPO" || { echo "git init failed"; exit 1; }
git -C "$REPO" config user.email t@t
git -C "$REPO" config user.name t
git -C "$REPO" commit -q --allow-empty --no-verify -m init || { echo "git commit failed"; exit 1; }
git -C "$REPO" worktree add -q "$WT_A" -b wt-a || { echo "worktree A failed"; exit 1; }
git -C "$REPO" worktree add -q "$WT_B" -b wt-b || { echo "worktree B failed"; exit 1; }

# fake npm: logs "start", then fails (FAKE_MODE=fail) or sleeps FAKE_SLEEP seconds
cat > "$BIN/npm" <<'EOF'
#!/bin/sh
echo "start ${FAKE_ID:-x} $(date +%s%N)" >> "$FAKE_TRACE"
if [ "${FAKE_MODE:-}" = "fail" ]; then
  echo "fake build failed"
  exit 1
fi
echo "$$" > "$FAKE_TRACE.npmpid"
exec sleep "${FAKE_SLEEP:-0}"
EOF
# fake npx: records the vitest command line and the VITEST_MAX_WORKERS it sees
cat > "$BIN/npx" <<'EOF'
#!/bin/sh
if [ "$2" = "vitest" ]; then
  echo "$* | env=${VITEST_MAX_WORKERS:-unset}" >> "$FAKE_TRACE.npx"
fi
exit 0
EOF
# fake node: the last step (check-hooks-rule) logs "end"
cat > "$BIN/node" <<'EOF'
#!/bin/sh
case "$*" in
  *check-hooks-rule*) echo "end ${FAKE_ID:-x} $(date +%s%N)" >> "$FAKE_TRACE" ;;
esac
exit 0
EOF
chmod +x "$BIN/npm" "$BIN/npx" "$BIN/node"

# copy with short timers: poll 1 s, note 1 s, give up after 6 s, dead-PID min age 1 s.
# (6 s, not 3: the third "no owner file" check lands near 3 s on a slow Windows PC,
# and the give-up check now comes first.) LOCK_MAX_AGE (60 min) stays the real value.
sed -e 's/^LOCK_WAIT_MAX=3600 /LOCK_WAIT_MAX=6 /' \
    -e 's/^LOCK_POLL=10 /LOCK_POLL=1 /' \
    -e 's/^LOCK_NOTE=60 /LOCK_NOTE=1 /' \
    -e 's/^LOCK_PID_MIN_AGE=30 /LOCK_PID_MIN_AGE=1 /' "$HOOK" > "$FAST"
# copy that has already waited the max on its first check (give-up boundary case)
sed -e 's/^LOCK_WAIT_MAX=3600 /LOCK_WAIT_MAX=0 /' "$HOOK" > "$ROOT/pre-push-cap0"
if [ "$(grep -c -E '^LOCK_(WAIT_MAX=6|POLL=1|NOTE=1|PID_MIN_AGE=1) ' "$FAST")" != 4 ] \
    || ! grep -q -E '^LOCK_WAIT_MAX=0 ' "$ROOT/pre-push-cap0" \
    || ! grep -q -E '^LOCK_MAX_AGE=3600 ' "$FAST"; then
  echo "  FAIL: could not make the short-timer copy (timer lines in the hook changed)"
  echo "   kept for debugging: $ROOT"
  exit 1
fi

# run_hook <dir> <hook file> <output file> [VAR=value ...]  -> exit code of the hook
run_hook() {
  local dir="$1" hook="$2" out="$3"
  shift 3
  ( cd "$dir" && exec env PATH="$BIN:$PATH" TMPDIR="$ROOT/logs" FAKE_TRACE="$ROOT/trace-$CASE" "$@" sh "$hook" </dev/null >"$out" 2>&1 )
}
# make_lock <started epoch> <pid> <token>  -- a lock owned by "another worktree"
make_lock() {
  mkdir "$LOCK" && printf 'token=%s\npid=%s\nwinpid=\nstarted=%s\nworktree=/fake/other worktree\nbranch=other\nmsys_root=%s\nhost=%s\n' \
    "$3" "$2" "$1" "$(cygpath -m / 2>/dev/null || true)" "$(hostname 2>/dev/null || uname -n 2>/dev/null || true)" > "$LOCK/owner"
}
drop_lock() {
  rm -f "$LOCK/owner"
  rmdir "$LOCK" 2>/dev/null
  true
}
lock_token() {
  sed -n 's/^token=//p' "$LOCK/owner" 2>/dev/null | head -n 1
}
wait_owner() {
  local i=0
  while [ ! -s "$LOCK/owner" ] && [ "$i" -lt 100 ]; do
    sleep 0.1
    i=$((i + 1))
  done
  [ -s "$LOCK/owner" ]
}

echo "== pre-push hook: lock / workers / logs tests =="
echo "   temp: $ROOT"

REAL_OLD="${TMPDIR:-/tmp}/cocotrip-prepush-step-1.log"
OLD_MTIME=$(stat -c %Y "$REAL_OLD" 2>/dev/null || echo none)

# Case 1: two worktrees at once -> runs do not overlap; workers 6 exported (abc -> 6)
CASE=parallel
run_hook "$WT_A" "$HOOK" "$ROOT/out-par-a" FAKE_ID=A FAKE_SLEEP=2 &
PID_A=$!
sleep 0.5
run_hook "$WT_B" "$HOOK" "$ROOT/out-par-b" FAKE_ID=B FAKE_SLEEP=2 VITEST_MAX_WORKERS=abc &
PID_B=$!
wait "$PID_A"; RC_A=$?
wait "$PID_B"; RC_B=$?
LAST_OUT="$ROOT/out-par-b"
ORDER=$(sort -k3,3n "$ROOT/trace-parallel" 2>/dev/null | awk '{printf "%s%s,", $1, $2}')
t "parallel: both hooks pass (A=$RC_A B=$RC_B)" '[ "$RC_A$RC_B" = 00 ]'
t "parallel: runs do not overlap (order $ORDER)" 'case "$ORDER" in startA,endA,startB,endB,|startB,endB,startA,endA,) true ;; *) false ;; esac'
t "parallel: the later hook printed a waiting note and then got the lock" 'grep -qF "waiting for push lock" "$ROOT/out-par-a" "$ROOT/out-par-b" && grep -qF "push lock acquired after waiting" "$ROOT/out-par-a" "$ROOT/out-par-b"'
t "parallel: vitest got --maxWorkers=6 and env 6 in both runs (B had abc)" '[ "$(grep -c -F -- "--maxWorkers=6 | env=6" "$ROOT/trace-parallel.npx" 2>/dev/null)" = 2 ]'
t "parallel: warning line for VITEST_MAX_WORKERS=abc" 'grep -qF "VITEST_MAX_WORKERS='"'"'abc'"'"' is not an integer >= 1 - using 6" "$ROOT/out-par-b"'
t "parallel: lock released" '[ ! -e "$LOCK" ]'

# Case 2: workers table (step 1 fails fast, the notice line is printed before it)
CASE=workers
LAST_OUT="$ROOT/out-w"
for pair in "unset:6" "3:3" "abc:6" "0:6" "50%:6"; do
  val="${pair%%:*}"
  want="${pair##*:}"
  if [ "$val" = unset ]; then
    run_hook "$WT_A" "$HOOK" "$ROOT/out-w" FAKE_MODE=fail; rc=$?
  else
    run_hook "$WT_A" "$HOOK" "$ROOT/out-w" FAKE_MODE=fail "VITEST_MAX_WORKERS=$val"; rc=$?
  fi
  got=$(sed -n 's/.*vitest workers=\([0-9]*\) .*/\1/p' "$ROOT/out-w" | head -n 1)
  t "workers: VITEST_MAX_WORKERS=$val -> workers=$got (want $want), exit $rc" '[ "$got" = "$want" ] && [ "$rc" = 1 ]'
done
t "workers: 50% prints the warning line" 'grep -qF "VITEST_MAX_WORKERS='"'"'50%'"'"' is not an integer" "$ROOT/out-w"'

# Case 3: STEP 1 failure -> new per-worktree log path, file exists, lock released
FAILLOG=$(sed -n 's/.* tail of \(.*\):$/\1/p' "$ROOT/out-w" | head -n 1)
t "fail: tail path is the per-worktree log ($FAILLOG)" 'case "$FAILLOG" in "$ROOT/logs/cocotrip-prepush-wt_space_a-"*/cocotrip-prepush-wt_space_a-step-1.log) [ -f "$FAILLOG" ] ;; *) false ;; esac'
t "fail: lock released after STEP 1 failure" '[ ! -e "$LOCK" ]'
LOGS_A=$(sed -n 's/.*| logs=//p' "$ROOT/out-w" | head -n 1)
LAST_OUT="$ROOT/out-wb"
run_hook "$WT_B" "$HOOK" "$ROOT/out-wb" FAKE_MODE=fail
LOGS_B=$(sed -n 's/.*| logs=//p' "$ROOT/out-wb" | head -n 1)
t "logs: worktree folders differ (A=$LOGS_A | B=$LOGS_B)" '[ -n "$LOGS_A" ] && [ -n "$LOGS_B" ] && [ "$LOGS_A" != "$LOGS_B" ] && [ -d "$LOGS_A" ] && [ -d "$LOGS_B" ]'
t "logs: old shared file name not written" '[ ! -e "$ROOT/logs/cocotrip-prepush-step-1.log" ]'
t "logs: real $REAL_OLD untouched (mtime $OLD_MTIME)" '[ "$(stat -c %Y "$REAL_OLD" 2>/dev/null || echo none)" = "$OLD_MTIME" ]'

# Case 4: literally no npm on PATH (Git for Windows only)
CASE=nonpm
if [ -x /mingw64/bin/git.exe ] && ! env PATH="/usr/bin:/mingw64/bin" sh -c 'command -v npm' >/dev/null 2>&1; then
  LAST_OUT="$ROOT/out-nonpm"
  ( cd "$WT_A" && exec env PATH="/usr/bin:/mingw64/bin" TMPDIR="$ROOT/logs" sh "$HOOK" </dev/null >"$ROOT/out-nonpm" 2>&1 ); rc=$?
  t "no npm on PATH: workers=6 line, STEP 1 FAILED, exit $rc, lock released" '[ "$rc" = 1 ] && grep -qF "vitest workers=6 | logs=" "$ROOT/out-nonpm" && grep -qF "STEP 1 FAILED" "$ROOT/out-nonpm" && [ ! -e "$LOCK" ]'
else
  echo "  SKIP: no-npm PATH case (not Git for Windows, or npm found in /usr/bin)"
fi

# Case 5: TERM while a step runs -> exit 143 and the lock is gone
CASE=term
LAST_OUT="$ROOT/out-term"
run_hook "$WT_A" "$HOOK" "$ROOT/out-term" FAKE_ID=T FAKE_SLEEP=3 &
PID_T=$!
if wait_owner; then
  OPID=$(sed -n 's/^pid=//p' "$LOCK/owner" | head -n 1)
  sleep 0.5
  kill -TERM "$OPID" 2>/dev/null
fi
wait "$PID_T"; rc=$?
t "TERM: hook exits 143 and releases the lock (exit $rc)" '[ "$rc" = 143 ] && [ ! -e "$LOCK" ]'

# Case 6: kill -9 (no trap) -> lock left; next hook sees the dead PID twice and removes it
CASE=kill9
LAST_OUT="$ROOT/out-k-a"
run_hook "$WT_A" "$HOOK" "$ROOT/out-k-a" FAKE_ID=K FAKE_SLEEP=30 &
PID_K=$!
DEADPID=""
if wait_owner; then
  DEADPID=$(sed -n 's/^pid=//p' "$LOCK/owner" | head -n 1)
  sleep 0.5
  kill -9 "$DEADPID" 2>/dev/null
  sleep 0.3
  # the fake npm step is stopped too: the hook checks only its own PID, so a step
  # left running after a hook-only kill -9 is a known limit (see lock_pid_dead)
  NPMPID=$(cat "$ROOT/trace-kill9.npmpid" 2>/dev/null)
  if [ -n "$NPMPID" ]; then kill "$NPMPID" 2>/dev/null; fi
fi
wait "$PID_K" 2>/dev/null
ALIVE=yes
kill -0 "$DEADPID" 2>/dev/null || ALIVE=no
t "kill -9: lock left behind, owner pid $DEADPID alive=$ALIVE" '[ -n "$DEADPID" ] && [ -d "$LOCK" ] && [ "$ALIVE" = no ]'
sleep 2
LAST_OUT="$ROOT/out-k-b"
run_hook "$WT_B" "$FAST" "$ROOT/out-k-b" FAKE_ID=K2; rc=$?
t "kill -9: next hook removes the dead owner lock and passes (exit $rc)" '[ "$rc" = 0 ] && grep -qF "is not running" "$ROOT/out-k-b" && [ ! -e "$LOCK" ]'

# Case 7: lock started 61 min ago (owner PID alive) -> removed by age, hook passes
CASE=age61
LAST_OUT="$ROOT/out-61"
NOW=$(date +%s)
make_lock $((NOW - 3660)) $$ old61
run_hook "$WT_A" "$HOOK" "$ROOT/out-61" FAKE_ID=S; rc=$?
t "age 61 min: stale lock removed, hook passes (exit $rc)" '[ "$rc" = 0 ] && grep -qF "removing stale push lock (started" "$ROOT/out-61" && [ ! -e "$LOCK" ]'

# Case 8: lock started 58 min ago (owner PID alive) -> waits, gives up with exit 1, lock kept
CASE=age58
LAST_OUT="$ROOT/out-58"
make_lock $((NOW - 3480)) $$ keep58
run_hook "$WT_A" "$FAST" "$ROOT/out-58" FAKE_ID=W; rc=$?
t "age 58 min: waits then exit 1 (exit $rc)" '[ "$rc" = 1 ] && grep -qF "waiting for push lock" "$ROOT/out-58" && grep -qF "still busy after waiting" "$ROOT/out-58"'
t "age 58 min: the other lock is left as is, no step ran" '[ "$(lock_token)" = keep58 ] && [ ! -s "$ROOT/trace-age58" ]'
drop_lock

# Case 9: SKIP_PREPUSH=1 and CI=true leave a busy lock alone and exit 0 at once
CASE=skip
LAST_OUT="$ROOT/out-skip"
make_lock "$(date +%s)" $$ skipme
run_hook "$WT_A" "$FAST" "$ROOT/out-skip" SKIP_PREPUSH=1; rc1=$?
run_hook "$WT_A" "$FAST" "$ROOT/out-ci" CI=true; rc2=$?
t "SKIP_PREPUSH=1 / CI=true: exit 0, lock untouched (exit $rc1/$rc2)" '[ "$rc1$rc2" = 00 ] && [ "$(lock_token)" = skipme ] && ! grep -qF "push lock" "$ROOT/out-skip" "$ROOT/out-ci" && [ ! -s "$ROOT/trace-skip" ]'
drop_lock

# Case 10: lock folder without owner file -> kept while it is fresh (someone may be
# writing the owner file right now), removed after 3 checks once untouched 1+ min
CASE=half
LAST_OUT="$ROOT/out-half0"
mkdir "$LOCK"
run_hook "$WT_A" "$FAST" "$ROOT/out-half0" FAKE_ID=H; rc=$?
t "no owner file, folder made just now: kept, waits then exit 1 (exit $rc)" '[ "$rc" = 1 ] && [ -d "$LOCK" ] && [ ! -s "$ROOT/trace-half" ]'
LAST_OUT="$ROOT/out-half"
mkdir "$LOCK" 2>/dev/null
touch -c -d '5 minutes ago' "$LOCK"
run_hook "$WT_A" "$FAST" "$ROOT/out-half" FAKE_ID=H; rc=$?
t "no owner file, folder 5 min old: removed after 3 checks, hook passes (exit $rc)" '[ "$rc" = 0 ] && grep -qF "owner file missing" "$ROOT/out-half" && [ ! -e "$LOCK" ]'

# Case 11: not inside a git repo -> lock path empty -> runs without lock, deletes nothing
CASE=nogit
LAST_OUT="$ROOT/out-nogit"
echo keep > "$ROOT/nogit/keep.txt"
run_hook "$ROOT/nogit" "$HOOK" "$ROOT/out-nogit" FAKE_ID=N GIT_CEILING_DIRECTORIES="$ROOT"; rc=$?
t "no git dir: warns, runs without lock, deletes nothing (exit $rc)" '[ "$rc" = 0 ] && grep -qF "without the push lock" "$ROOT/out-nogit" && [ -f "$ROOT/nogit/keep.txt" ]'

# Case 12: hook started by git itself (real `git push` to a temp bare repo):
# the owner PID it records must be visible to kill -0 from another shell
CASE=gitpush
LAST_OUT="$ROOT/out-gitpush"
mkdir -p "$ROOT/hooks"
cp "$HOOK" "$ROOT/hooks/pre-push"
git init -q --bare "$ROOT/remote.git"
HOOKS_ARG=$(cygpath -m "$ROOT/hooks" 2>/dev/null || echo "$ROOT/hooks")
REMOTE_ARG=$(cygpath -m "$ROOT/remote.git" 2>/dev/null || echo "$ROOT/remote.git")
( cd "$WT_A" && exec env PATH="$BIN:$PATH" TMPDIR="$ROOT/logs" FAKE_TRACE="$ROOT/trace-$CASE" FAKE_ID=G FAKE_SLEEP=3 \
    git -c core.hooksPath="$HOOKS_ARG" push -q "$REMOTE_ARG" wt-a </dev/null >"$ROOT/out-gitpush" 2>&1 ) &
PID_G=$!
GPID=""
GALIVE=no
if wait_owner; then
  GPID=$(sed -n 's/^pid=//p' "$LOCK/owner" | head -n 1)
  if kill -0 "$GPID" 2>/dev/null; then GALIVE=yes; fi
fi
wait "$PID_G"; rc=$?
t "git push: hook run by git holds the lock, owner pid $GPID alive to kill -0 = $GALIVE, push exit $rc, lock released" '[ -n "$GPID" ] && [ "$GALIVE" = yes ] && [ "$rc" = 0 ] && [ ! -e "$LOCK" ] && grep -q "^end G " "$ROOT/trace-gitpush"'

# Case 13: give-up time reached on the same check that finds a stale lock ->
# exit 1 and the other lock is kept (the give-up check comes before removal)
CASE=cap0
LAST_OUT="$ROOT/out-cap0"
make_lock $(( $(date +%s) - 3660 )) $$ oldcap0
run_hook "$WT_A" "$ROOT/pre-push-cap0" "$ROOT/out-cap0" FAKE_ID=C0; rc=$?
t "give-up time + stale lock on the same check: exit 1, lock kept, no step ran (exit $rc)" '[ "$rc" = 1 ] && grep -qF "still busy after waiting" "$ROOT/out-cap0" && [ "$(lock_token)" = oldcap0 ] && [ ! -s "$ROOT/trace-cap0" ]'
drop_lock

# Race cases: fake cat / mv / sed (first on PATH) pass through to the real ones and,
# once each while a trigger file exists, play "another hook" at one exact moment.
RACEBIN="$ROOT/racebin"
RACE_DIR="$ROOT/race"
mkdir -p "$RACEBIN" "$RACE_DIR"
REAL_CAT=$(command -v cat)
REAL_MV=$(command -v mv)
REAL_SED=$(command -v sed)
RACE_LOCK="$LOCK"
RACE_PID=$$
RACE_MSYS=$(cygpath -m / 2>/dev/null || true)
RACE_HOST=$(hostname 2>/dev/null || uname -n 2>/dev/null || true)
export RACE_DIR RACE_LOCK RACE_PID RACE_MSYS RACE_HOST REAL_CAT REAL_MV REAL_SED
# race_owner <token>: write a live, brand-new owner (pid = this test shell)
cat > "$RACEBIN/race_owner" <<'EOF'
#!/bin/sh
printf 'token=%s\npid=%s\nwinpid=\nstarted=%s\nworktree=/fake/racer\nbranch=racer\nmsys_root=%s\nhost=%s\n' \
  "$1" "$RACE_PID" "$(date +%s)" "$RACE_MSYS" "$RACE_HOST" > "$RACE_LOCK/owner"
EOF
# cat: right after the hook read the owner, another hook replaces the lock (A-new)
cat > "$RACEBIN/cat" <<'EOF'
#!/bin/sh
"$REAL_CAT" "$@"
rc=$?
case "$1" in
  */cocotrip-prepush-hook-lock/owner)
    if [ -f "$RACE_DIR/cat-trigger" ]; then
      rm -f "$RACE_DIR/cat-trigger"
      race_owner A-new
    fi ;;
esac
exit $rc
EOF
# mv: right after the lock folder is moved away, a third hook takes the empty spot (C-new)
cat > "$RACEBIN/mv" <<'EOF'
#!/bin/sh
"$REAL_MV" "$@"
rc=$?
case "$1" in
  */cocotrip-prepush-hook-lock)
    if [ "$rc" = 0 ] && [ -f "$RACE_DIR/mv-trigger" ]; then
      rm -f "$RACE_DIR/mv-trigger"
      mkdir "$RACE_LOCK" && race_owner C-new
    fi ;;
esac
exit $rc
EOF
# sed: right after a token read, a remover that takes the .steal guard first
# swaps in a new owner (B-new); with the guard busy it must stay out
cat > "$RACEBIN/sed" <<'EOF'
#!/bin/sh
"$REAL_SED" "$@"
rc=$?
case "$2:$3" in
  's/^token=//p':*/cocotrip-prepush-hook-lock/owner)
    if [ -f "$RACE_DIR/sed-trigger" ]; then
      rm -f "$RACE_DIR/sed-trigger"
      if mkdir "$RACE_LOCK.steal" 2>/dev/null; then
        race_owner B-new
        rmdir "$RACE_LOCK.steal"
        : > "$RACE_DIR/swapped"
      else
        : > "$RACE_DIR/guard-busy"
      fi
    fi ;;
esac
exit $rc
EOF
chmod +x "$RACEBIN/race_owner" "$RACEBIN/cat" "$RACEBIN/mv" "$RACEBIN/sed"

# Case 14: removal race. Hook B reads a stale lock (T-old); right after that read
# another hook removes it and takes a new lock (A-new); if B then moves the lock
# folder, a third hook takes the empty spot. B must leave A-new where it is.
CASE=stealrace
LAST_OUT="$ROOT/out-stealrace"
make_lock $(( $(date +%s) - 3660 )) $$ T-old
: > "$RACE_DIR/cat-trigger"
: > "$RACE_DIR/mv-trigger"
run_hook "$WT_B" "$FAST" "$ROOT/out-stealrace" FAKE_ID=R "PATH=$RACEBIN:$BIN:$PATH"; rc=$?
t "steal race: new owner A-new kept, nothing moved aside, no step ran (exit $rc, token $(lock_token))" '[ "$rc" = 1 ] && [ ! -f "$RACE_DIR/cat-trigger" ] && [ "$(lock_token)" = A-new ] && ! grep -qF "moved a live push lock" "$ROOT/out-stealrace" && [ -z "$(ls -d "$LOCK".stale.* 2>/dev/null)" ] && [ ! -s "$ROOT/trace-stealrace" ]'
drop_lock
rm -f "$RACE_DIR/mv-trigger"

# Case 15: release race. Right after hook A read its own token to release, a
# remover that follows the guard rule tries to swap in B-new. A holds the guard,
# so it must stay out (without the guard, A then deleted B-new's lock).
CASE=relrace
LAST_OUT="$ROOT/out-relrace"
: > "$RACE_DIR/sed-trigger"
run_hook "$WT_A" "$HOOK" "$ROOT/out-relrace" FAKE_ID=L "PATH=$RACEBIN:$BIN:$PATH"; rc=$?
t "release race: remover ran, B-new's lock not deleted by A (exit $rc, swapped=$([ -f "$RACE_DIR/swapped" ] && echo yes || echo no))" '[ "$rc" = 0 ] && [ ! -f "$RACE_DIR/sed-trigger" ] && { [ ! -f "$RACE_DIR/swapped" ] || [ "$(lock_token)" = B-new ]; }'
drop_lock

# Case 16: a .steal guard left by a killed hook (10 min old) is removed, release works
CASE=oldguard
LAST_OUT="$ROOT/out-oldguard"
mkdir "$LOCK.steal" && touch -d '10 minutes ago' "$LOCK.steal"
run_hook "$WT_A" "$HOOK" "$ROOT/out-oldguard" FAKE_ID=O; rc=$?
t "old .steal guard: removed, hook passes and releases its lock (exit $rc)" '[ "$rc" = 0 ] && [ ! -e "$LOCK" ] && [ ! -e "$LOCK.steal" ]'
rmdir "$LOCK.steal" 2>/dev/null

LAST_OUT=""
t "no moved-aside lock folders and no .steal guard left in .git" '[ -z "$(ls -d "$LOCK".stale.* "$LOCK".steal 2>/dev/null)" ]'

echo "== $PASS passed, $FAIL failed =="
if [ "$FAIL" = 0 ]; then
  case "$ROOT" in
    */tmp.*) rm -rf "$ROOT" ;;
  esac
  exit 0
fi
echo "   kept for debugging: $ROOT"
exit 1
