/**
 * 예비 검사가 함께 볼 파일을 스스로 고른다. 왜 이렇게 고르나: docs/SPARE-REVIEW.md "함께 볼 파일"
 *
 * PR 의 코드는 글자로만 읽는다. git 창고(bare)에 받아 두고 꺼내 읽을 뿐, 파일로 풀거나 실행하지 않는다.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = /\.(js|jsx|mjs|cjs|ts|tsx)$/i;
const READABLE = /\.(js|jsx|mjs|cjs|ts|tsx|kt|rules|sh|ya?ml|json)$/i;
const NOT_OURS = /^(node_modules|dist|public|tmp|fonts)\/|(^|\/)package-lock\.json$/;
const PHRASES = /(^|\/)locales\//; // 번역 글. 바뀐 줄만 보면 되고, 이웃으로 넣으면 자리만 차지한다
const TEST = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./;
const size = (text) => Buffer.byteLength(text);

// 크기는 모두 바이트. 작은 것은 통째로, 큰 것은 필요한 줄만 보낸다.
const WHOLE = { changed: 24_000, used: 20_000, near: 8_000, data: 40_000 };
const PART = 14_000; // 잘라 보낼 때의 넉넉한 크기
const SMALL = { must: 5_000, other: 3_500 }; // 자리가 모자랄 때의 크기. 먼저 모두 이만큼씩 넣고, 남는 자리로 키운다
const SPARE = 60_000; // 그러고도 자리가 남으면 이 크기까지는 통째로, 더 큰 파일은
const WIDE = 40_000; // 이만큼 넓게 잘라서
const HUB = 30; // 이보다 많은 파일이 부르면 어디서나 쓰는 도구라 이웃으로 치지 않는다
const MOST = { callers: 30, twins: 6, alike: 8 };
const RARE = 12; // 이보다 적은 파일에만 나오는 이름이면 서로 이어진 것으로 본다

// ── 저장소를 글자로 읽기 ─────────────────────────────────────────────────────
/** 그 커밋의 코드 글자(tree). 40만 바이트가 넘는 파일은 받지 않고 이름만 남긴다(big). */
export async function readTree(repo, sha) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('bad repo or commit');
  const { OPENAI_API_KEY: _key, GITHUB_TOKEN: _token, ...env } = process.env; // git 은 키를 모르게
  const store = mkdtempSync(join(tmpdir(), 'spare-review-'));
  const git = (args, input) => execFileSync('git', ['-C', store, ...args], {
    env: { ...env, GIT_TERMINAL_PROMPT: '0' }, input, maxBuffer: 1 << 30, timeout: 5 * 60_000, stdio: ['pipe', 'pipe', 'ignore'],
  });
  try {
    git(['init', '--bare', '--quiet']);
    git(['fetch', '--quiet', '--depth=1', '--no-tags', '--filter=blob:limit=400k', `https://github.com/${repo}`, sha]);
    const here = new Set(git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).toString().split('\n'));
    const rows = git(['ls-tree', '-r', '-z', sha]).toString().split('\0')
      .map((row) => row.match(/^100\d{3} blob ([0-9a-f]+)\t([^\p{Cc}]+)$/u)) // 보통 파일만. 바로 가기(symlink)는 뺀다
      .filter((m) => m && READABLE.test(m[2]) && !NOT_OURS.test(m[2]));
    const wanted = rows.filter((m) => here.has(m[1]));
    const all = git(['cat-file', '--batch'], `${wanted.map((m) => m[1]).join('\n')}\n`);
    const tree = new Map();
    let at = 0;
    for (const [, , path] of wanted) {
      const end = all.indexOf(10, at);
      const length = Number(all.subarray(at, end).toString().split(' ')[2]);
      tree.set(path, all.subarray(end + 1, end + 1 + length).toString('utf8'));
      at = end + length + 2;
    }
    return { tree, big: rows.filter((m) => !here.has(m[1])).map((m) => m[2]) };
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
}

// ── 누가 누구를 부르나 ───────────────────────────────────────────────────────
const lastName = (path) => path.split('/').pop().replace(/\.\w+$/, '');

function locate(from, spec, tree) {
  const parts = spec.startsWith('@/') ? ['src'] : from.split('/').slice(0, -1);
  for (const part of spec.replace(/^@\//, '').replace(/\?.*$/, '').split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const path = parts.join('/');
  const tries = [path, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js'].map((end) => path + end)];
  if (path.endsWith('.js')) tries.push(path.replace(/js$/, 'ts'), path.replace(/js$/, 'tsx'));
  return tries.find((name) => tree.has(name));
}

/** 값 자료(json)를 파일 이름으로 찾는다. 서버 코드는 import 대신 readFileSync 로 이름을 적어 읽는다. */
export function dataByName(paths) {
  const all = new Map();
  for (const path of paths) if (path.endsWith('.json')) all.set(path.split('/').pop(), [...(all.get(path.split('/').pop()) || []), path]);
  return (from, name) => {
    const same = all.get(name) || [];
    const near = same.filter((path) => path.split('/')[0] === from.split('/')[0]);
    if (near.length === 1) return near[0];
    return same.length === 1 ? same[0] : undefined;
  };
}

/** 한 파일이 부르는 저장소 안 파일: 경로 → 가져다 쓰는 이름들과 적힌 그대로의 경로. */
export function importsOf(path, tree, dataNamed = dataByName(tree.keys())) {
  const found = new Map();
  const add = (spec, names, to = /^(\.{1,2}|@)\//.test(spec) && locate(path, spec, tree)) => {
    if (!to || to === path) return;
    const one = found.get(to) || { names: new Set([lastName(to)]), specs: new Set() };
    names.forEach((name) => one.names.add(name));
    one.specs.add(spec);
    found.set(to, one);
  };
  const source = tree.get(path).replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const [, clause, spec] of source.matchAll(/\b(?:import|export)\b([^'";]*?)\bfrom\s*['"]([^'"]+)['"]/g)) {
    add(spec, (clause.match(/[A-Za-z_$][\w$]*/g) || []).filter((name) => !['type', 'as', 'default'].includes(name)));
  }
  for (const [, spec] of source.matchAll(/\b(?:import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) add(spec, []);
  for (const [, spec] of source.matchAll(/['"`]([^'"`\s]{1,200}\.json)['"`]/g)) add(spec, [], dataNamed(path, spec.split('/').pop()));
  return found;
}

// ── 필요한 줄만 자르기 ───────────────────────────────────────────────────────
const wordsIn = (text) => new Set(text.match(/[A-Za-z_$][\w$]+/g) || []);
/** 두 파일을 이어 줄 만큼 남다른 이름: 여러 낱말로 된 이름과 따옴표 안의 글. */
function marksIn(text) {
  const names = (text.match(/[A-Za-z_$][\w$]{5,}/g) || []).filter((name) => /[a-z][A-Z]|[A-Za-z0-9]_[A-Za-z0-9]/.test(name));
  const quoted = [...text.matchAll(/'([^'\n]{6,60})'|"([^"\n]{6,60})"|`([^`\n$]{6,60})`/g)].map((m) => m[1] || m[2] || m[3]);
  return new Set([...names, ...quoted.filter((words) => !/^[.@/\s]|\s$/.test(words))]);
}
function linesWith(text, names) {
  const list = [...names].filter(Boolean).slice(0, 400).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!list.length) return [];
  const any = new RegExp(`(?<![\\w$])(?:${list.join('|')})(?![\\w$])`);
  return text.split('\n').flatMap((row, i) => (any.test(row) && !/^\s*import\b/.test(row) ? [[i + 1, i + 1]] : []));
}

/** 고른 줄의 앞뒤와 뼈대(불러오는 줄, 맨 바깥 이름)만 남긴다. 빠진 자리는 몇 줄째인지 적어 둔다. */
export function cut(text, ranges, most, json = false) {
  const rows = text.split('\n').map((row) => (row.length > 400 ? `${row.slice(0, 400)} …(긴 줄 자름)` : row));
  const frame = json ? /^ {0,4}"[^"]+":/ : /^(import|export|(default\s+)?(async\s+)?(function|const|let|class))\b/;
  const draw = (some, pad, bones) => {
    const keep = rows.map((row) => bones && frame.test(row));
    for (const [from, to] of some) keep.fill(true, Math.max(0, from - 1 - pad), Math.min(rows.length, to + pad));
    const out = [];
    for (let i = 0; i < rows.length; i += 1) {
      if (keep[i]) { out.push(`${i + 1}| ${rows[i]}`); continue; }
      const from = i;
      while (i + 1 < rows.length && !keep[i + 1]) i += 1;
      out.push(`…(${from + 1}~${i + 1}줄은 보내지 않음)`);
    }
    return out.join('\n');
  };
  for (const [pad, bones] of [[60, true], [30, true], [15, true], [15, false], [8, false], [4, false]]) {
    const words = draw(ranges, pad, bones);
    if ((ranges.length || bones) && size(words) <= most) return words;
  }
  // 그래도 크면 들어가는 자리만 하나씩. 불러오는 줄만 바뀐 자리는 맨 뒤로 미루고, 한 자리가 너무 길면 앞부분만.
  const onlyImports = ([from, to]) => rows.slice(from - 1, to).every((row) => !row.trim() || /^(import\b|\} from )/.test(row));
  const some = [];
  for (const [from, to] of [...ranges].sort((a, b) => Number(onlyImports(a)) - Number(onlyImports(b))).slice(0, 200)) {
    for (let end = to; end >= from; end = end === from ? 0 : Math.floor((from + end) / 2)) {
      if (size(draw([...some, [from, end]], 4, false)) > most) continue;
      some.push([from, end]);
      break;
    }
  }
  return draw(some, 4, false);
}

// ── 고르기 ───────────────────────────────────────────────────────────────────
function readPatch(file) {
  const rows = String(file.patch || '').split('\n');
  return {
    path: file.filename,
    added: file.status === 'added',
    hunks: [...String(file.patch || '').matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map((m) => [Number(m[1]), Number(m[1]) + Math.max(1, Number(m[2] || 1)) - 1]),
    plus: rows.filter((row) => row.startsWith('+')).map((row) => row.slice(1)).join('\n'),
    lines: rows.filter((row) => /^[+-]/.test(row)).map((row) => row.slice(1)).join('\n'),
  };
}

/** 바뀐 줄이 부르는 같은 파일 안 함수의 글. 그 함수가 쓰는 것까지 봐야 바뀐 줄의 결과를 안다. */
function calledHere(source, touched) {
  const starts = [...source.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)];
  return starts.map((m, i) => [m[1], source.slice(m.index, starts[i + 1] ? starts[i + 1].index : undefined)])
    .filter(([name, body]) => touched.has(name) && body.length <= 6000).map(([, body]) => body).join('\n');
}

/**
 * 함께 볼 파일을 중요한 순서로 고른다.
 * must = 이것까지는 꼭 보여야 하는 것(사람이 고른 것, 바뀐 파일, 바뀐 줄이 쓰는 것).
 * forms 는 보낼 글을 작은 것부터 적은 것이다. 앞은 필요한 줄만, 자리가 있으면 뒤의 것(대개 파일 전체)을 보낸다.
 */
export function pickFiles({ files, tree, big = [], isAside, chosen = [], previous = [] }) {
  const tooBig = new Set(big);
  const usable = (path) => tree.has(path) && !isAside(path) && !PHRASES.test(path);
  const picks = new Map();
  const put = (path, { must = false, limit, ranges = [] }) => {
    if (picks.has(path) || !usable(path)) return false;
    const text = tree.get(path);
    const json = path.endsWith('.json');
    const small = must ? SMALL.must : SMALL.other;
    const forms = size(text) <= limit ? [text] : [cut(text, ranges, PART, json), size(text) <= SPARE ? text : cut(text, ranges, WIDE, json)];
    if (size(forms[0]) > small) forms.unshift(cut(text, ranges, small, json));
    picks.set(path, { path, must, text, forms });
    return true;
  };

  for (const path of chosen) picks.set(path, { path, must: true, text: tree.get(path), forms: [tree.get(path)] });

  const dataNamed = dataByName([...tree.keys(), ...big]);
  const graph = new Map([...tree.keys()].filter((path) => SCRIPT.test(path)).map((path) => [path, importsOf(path, tree, dataNamed)]));
  const callers = new Map();
  for (const [from, uses] of graph) for (const [to, use] of uses) callers.set(to, [...(callers.get(to) || []), { from, names: use.names }]);
  const fan = (path) => (callers.get(path) || []).length;

  const changed = files.filter((f) => f.status !== 'removed' && usable(f.filename)).map(readPatch)
    .sort((a, b) => Number(b.path.startsWith('api/')) - Number(a.path.startsWith('api/')) || b.lines.length - a.lines.length);
  const mine = new Set(files.map((f) => f.filename));
  for (const one of changed) {
    one.touched = wordsIn(one.lines);
    one.marks = marksIn(one.lines);
    const body = calledHere(tree.get(one.path), one.touched);
    one.near = wordsIn(body);
    one.nearMarks = marksIn(body);
  }
  const marks = new Set(changed.flatMap((one) => [...one.marks]));
  const allMarks = new Set([...marks, ...changed.flatMap((one) => [...one.nearMarks])]);

  // 1. 바뀐 파일. 새 파일은 바뀐 부분에 이미 다 있다. 지난 지적이 있던 파일은 고친 곳이 아니어도 본다.
  for (const one of changed) {
    if (one.added) continue;
    const rewritten = one.plus.length >= tree.get(one.path).length / 4;
    put(one.path, { must: true, limit: rewritten ? Infinity : WHOLE.changed, ranges: one.hunks });
  }
  for (const { file, lines } of previous) {
    const at = (String(lines).match(/\d+/g) || []).map(Number).filter((n) => n > 0);
    if (!changed.some((one) => one.added && one.path === file)) put(file, { must: true, limit: WHOLE.changed, ranges: at.map((n) => [n, n]) });
  }

  // 2. 바뀐 줄, 또는 바뀐 줄이 부르는 함수가 쓰는 것. 그것이 읽는 값 자료(json)도 함께.
  const used = new Map();
  const unused = files.map((f) => f.filename).filter((path) => tooBig.has(path));
  const dataOf = (path) => [...(graph.get(path) || new Map()).keys()].filter((to) => to.endsWith('.json'));
  for (const one of changed) for (const [to, { names, specs }] of graph.get(one.path) || []) {
    if (mine.has(to)) continue;
    const direct = [...names].filter((name) => one.touched.has(name));
    const near = [...names].filter((name) => one.near.has(name));
    const now = direct.length > 0 || [...specs].some((spec) => one.lines.includes(spec));
    const isData = to.endsWith('.json') || /(^|\/)data\//.test(to);
    if (!now && (!near.length || (!isData && fan(to) >= HUB))) { unused.push(to); continue; }
    const kept = used.get(to) || { now: false, names: new Set() };
    kept.now ||= now;
    [...direct, ...near, ...(isData ? allMarks : [])].forEach((name) => kept.names.add(name));
    used.set(to, kept);
  }
  const putData = (path, must) => usable(path) && put(path, { must, limit: WHOLE.data, ranges: linesWith(tree.get(path), allMarks) });
  for (const [to, { names }] of [...used].sort((a, b) => Number(b[1].now) - Number(a[1].now))) {
    const json = to.endsWith('.json');
    if (tooBig.has(to)) unused.push(to);
    if (!usable(to) || !put(to, { must: true, limit: json ? WHOLE.data : WHOLE.used, ranges: linesWith(tree.get(to), names) })) continue;
    for (const data of dataOf(to)) if (!putData(data, true)) unused.push(data);
  }
  for (const one of changed) for (const data of dataOf(one.path)) if (!mine.has(data)) putData(data, false);

  // 3. 서로 부르지 않아도 짝인 파일. 화면(src)과 서버(api)에 같은 이름으로 있거나, 새로 넣은 줄에 이름이 적혔거나, 둘이 같은지 보는 시험에 함께 나온다.
  const plain = (path) => lastName(path).replace(/[^a-z0-9]/gi, '').toLowerCase();
  const ours = [...tree.keys()].filter((path) => /^(api|src)\//.test(path) && usable(path));
  const pair = (path, names) => !mine.has(path) && put(path, { limit: WHOLE.used, ranges: linesWith(tree.get(path), names) });
  for (const one of changed) {
    for (const path of ours) if (plain(path) === plain(one.path) && path.split('/')[0] !== one.path.split('/')[0]) pair(path, one.marks);
    for (const [name] of one.plus.matchAll(/[\w./@()[\]-]{1,200}\.(?:js|ts|tsx|json)\b/g)) {
      const same = ours.filter((path) => path === name || path.endsWith(`/${name.replace(/^[./@]+/, '')}`));
      if (same.length === 1) pair(same[0], one.marks);
    }
  }
  const together = new Map();
  for (const [test, uses] of graph) {
    if (!TEST.test(test) || !/parity|contract|single-source|mirror|sync|equals|shown|charged/i.test(test)) continue;
    const named = [...tree.get(test).matchAll(/['"`](?:\.\.\/)*((?:api|src)\/[^'"`]+)['"`]/g)].map((m) => m[1]);
    const group = new Set([...named, ...uses.keys()].filter((path) => /^(api|src)\//.test(path) && usable(path)));
    if (group.size > 5 || !changed.some((one) => group.has(one.path))) continue;
    for (const path of group) if (!mine.has(path) && fan(path) < HUB) together.set(path, (together.get(path) || 0) + 1 / group.size);
  }
  for (const [path] of [...together].sort((a, b) => b[1] - a[1]).slice(0, MOST.twins)) pair(path, marks);

  // 4. 바뀐 파일을 부르는 곳. 바뀐 이름을 쓰는 곳, 많이 바뀐 작은 폴더의 이웃, 부르는 곳이 몇 없는 파일부터.
  const folder = (path) => path.split('/').slice(0, -1).join('/');
  const tally = (paths) => paths.reduce((sum, path) => sum.set(folder(path), (sum.get(folder(path)) || 0) + 1), new Map());
  const [allIn, changedIn] = [tally(ours), tally(changed.map((one) => one.path))];
  const calls = new Map();
  for (const one of changed) {
    const from = (callers.get(one.path) || []).filter((c) => !mine.has(c.from) && /^(api|src)\//.test(c.from) && usable(c.from));
    for (const c of from) {
      const kept = calls.get(c.from) || { names: new Set(), hit: false, times: 0, few: 0 };
      c.names.forEach((name) => kept.names.add(name));
      kept.hit ||= [...c.names].some((name) => one.touched.has(name));
      kept.times += 1;
      kept.few = Math.max(kept.few, 1 / from.length);
      calls.set(c.from, kept);
    }
  }
  const weight = ([path, c]) => (c.hit ? 2 : 0) + (3 * (changedIn.get(folder(path)) || 0)) / (allIn.get(folder(path)) || 1) + c.few + Math.min(c.times, 5) / 10;
  const ranked = [...calls].sort((a, b) => weight(b) - weight(a)).filter(([path]) => !picks.has(path));
  for (const [path, c] of ranked.slice(0, MOST.callers)) put(path, { limit: WHOLE.near, ranges: linesWith(tree.get(path), c.names) });

  // 5. 드문 이름을 둘 이상 같이 쓰는 파일. 부르지 않고 같은 값을 따로 계산하거나, 바뀐 줄이 읽는 칸을 채우는 곳이 여기서 나온다.
  const own = new Map(ours.filter((path) => SCRIPT.test(path)).map((path) => [path, marksIn(tree.get(path))]));
  const spread = new Map();
  for (const names of own.values()) for (const name of names) if (allMarks.has(name)) spread.set(name, (spread.get(name) || 0) + 1);
  const alike = [...own].filter(([path]) => !mine.has(path) && !picks.has(path)).map(([path, names]) => {
    const shared = [...allMarks].filter((name) => names.has(name) && spread.get(name) >= 2 && spread.get(name) <= RARE);
    return { path, shared, score: shared.reduce((sum, name) => sum + (marks.has(name) ? 1 : 0.5) / spread.get(name), 0) };
  }).filter((one) => one.shared.length >= 2).sort((a, b) => b.score - a.score);
  for (const { path, shared } of alike.slice(0, MOST.alike)) put(path, { limit: WHOLE.near, ranges: linesWith(tree.get(path), shared) });

  const others = [...new Set([...unused.filter((path) => tooBig.has(path)), ...ranked.slice(MOST.callers).map(([path]) => path), ...unused])]
    .filter((path) => !picks.has(path) && !isAside(path) && !PHRASES.test(path));
  return { picks: [...picks.values()], others };
}

/** 자리에 맞춰 넣는다. 먼저 순서대로 가장 작은 글을 넣고, 남는 자리로 앞에서부터 한 단계씩 키운다. 꼭 볼 것이 안 들어가면 null. */
export function fitFiles(picks, room) {
  let left = room;
  const context = [];
  for (const { path, must, text, forms } of picks) {
    const fits = size(forms[0]) + 80 <= left;
    if (!fits && must) return null;
    if (fits) left -= size(forms[0]) + 80;
    context.push({ path, source: fits ? forms[0] : '', forms, text });
  }
  for (const step of [1, 2]) for (const one of context) {
    const next = one.source && one.forms[step];
    if (!next || size(next) - size(one.source) > left) continue;
    left -= size(next) - size(one.source);
    one.source = next;
  }
  return context.map(({ path, source, forms, text }) => ({ path, source, whole: source === text, most: source === forms.at(-1) }));
}
