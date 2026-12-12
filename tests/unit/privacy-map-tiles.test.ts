/**
 * Map background lines in the privacy policy (2026-12-17 revision, operator 2026-12-10 "지금 넣기").
 * Every language must say: the browser loads the map tiles directly from CARTO now and from OpenFreeMap once the maps
 * switch to the new background, what they receive (access IP, browser information, the map area; no name or contact
 * details), that OpenFreeMap requests may pass through Cloudflare (USA), the two article 6 rows, maps in the refusal
 * sentence, the upcoming-change notice and the article 12 history. A map tile host in the site (src, public,
 * index.html, vercel.json) that the policy does not name fails here first, and so does a referrer rule that would send
 * them the page address.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const src = readFileSync(join(root, 'src/pages/Privacy.tsx'), 'utf-8');
const count = (needle: string) => src.split(needle).length - 1;
// The upcoming-change notice of the 2026-12-17 revision moved into its frozen version when the must-visit revision went
// on top (#1555); the other lines stay in Privacy.tsx.
const frozen = readFileSync(join(root, 'src/pages/privacy20261217.ts'), 'utf-8');

const LINES = {
  en: {
    footer: 'are loaded by your browser directly from CARTO, and from OpenFreeMap once these maps switch to their new background',
    receive: 'CARTO or OpenFreeMap then receives your access IP, browser information and the map area you are viewing, but not your name or contact details',
    cloudflare: 'OpenFreeMap requests may pass through Cloudflare (USA)',
    carto: "['CartoDB Inc. — CARTO (legal@carto.com)', 'USA'",
    kept: 'CARTO removes the last part of the IP address before storing these records and keeps them for 30 days',
    ofm: "['Hyperknot Software Kft. — OpenFreeMap (info@openfreemap.org)', 'Server country not stated (the company is in Hungary); requests may pass through Cloudflare, Inc. (USA)'",
    refuse: 'sign-in, booking, payment, itinerary planning and showing maps',
    notice: 'from OpenFreeMap (a company in Hungary; its requests may pass through Cloudflare, USA)',
    history: 'added the companies that deliver the map background images (CARTO, and OpenFreeMap for the new background)',
  },
  ko: {
    footer: '손님의 브라우저가 CARTO에서 직접 불러오고, 이 지도들을 새 바탕 그림으로 바꾼 뒤에는 OpenFreeMap에서 불러옵니다',
    receive: '그때 CARTO나 OpenFreeMap은 접속 IP·브라우저 정보·보고 있는 지도 범위를 받고, 이름·연락처는 받지 않습니다',
    cloudflare: 'OpenFreeMap 요청은 Cloudflare(미국)를 거칠 수 있습니다',
    carto: "['CartoDB Inc. — CARTO (legal@carto.com)', '미국'",
    kept: 'CARTO가 IP 주소 끝부분을 지운 뒤 30일 동안 보관',
    ofm: "['Hyperknot Software Kft. — OpenFreeMap (info@openfreemap.org)', '서버 나라를 밝히지 않음(회사는 헝가리) · 요청이 Cloudflare, Inc.(미국)를 거칠 수 있음'",
    refuse: '로그인·예약·결제·일정 작성·지도 표시에 꼭 필요하여',
    notice: 'OpenFreeMap(헝가리 회사, 요청이 Cloudflare(미국)를 거칠 수 있음)에서 불러옵니다',
    history: '제5조와 제6조에 지도 바탕 그림을 보내는 업체(CARTO, 새 바탕 그림은 OpenFreeMap)',
  },
  ja: {
    footer: 'お客様のブラウザがCARTOから直接読み込み、これらの地図を新しい背景に切り替えた後はOpenFreeMapから読み込みます',
    receive: 'その際CARTOまたはOpenFreeMapは、接続IPアドレス・ブラウザ情報・閲覧中の地図の範囲を受け取り、氏名・連絡先は受け取りません',
    cloudflare: 'OpenFreeMapへのリクエストはCloudflare（米国）を経由することがあります',
    carto: "['CartoDB Inc. — CARTO（legal@carto.com）', '米国'",
    kept: 'CARTOがIPアドレスの末尾を削除したうえで30日間保管',
    ofm: "['Hyperknot Software Kft. — OpenFreeMap（info@openfreemap.org）', 'サーバーの国の記載なし（会社はハンガリー）。リクエストがCloudflare, Inc.（米国）を経由することがあります'",
    refuse: 'ログイン・予約・決済・旅行プラン作成・地図の表示に欠かせないため',
    notice: 'OpenFreeMap（ハンガリーの会社。リクエストがCloudflare（米国）を経由することがあります）から読み込みます',
    history: '第5条と第6条に、地図の背景画像を送る事業者（CARTO、新しい背景はOpenFreeMap）',
  },
  zh: {
    footer: '由您的浏览器直接从CARTO加载；这些地图换用新底图后，改从OpenFreeMap加载',
    receive: '届时CARTO或OpenFreeMap会收到您的访问IP、浏览器信息及所浏览的地图范围，但不会收到您的姓名及联系方式',
    cloudflare: '发往OpenFreeMap的请求可能经由Cloudflare（美国）',
    carto: "['CartoDB Inc. — CARTO（legal@carto.com）', '美国'",
    kept: 'CARTO删除IP地址末段后保存30日',
    ofm: "['Hyperknot Software Kft. — OpenFreeMap（info@openfreemap.org）', '未载明服务器所在国家（公司位于匈牙利）；请求可能经由Cloudflare, Inc.（美国）'",
    refuse: '登录、预订、付款、制定行程及显示地图所必需的',
    notice: 'OpenFreeMap（匈牙利公司，请求可能经由Cloudflare（美国））加载',
    history: '并在第五条和第六条中新增提供地图底图图片的企业（CARTO，新底图为OpenFreeMap）',
  },
};

// Map tile and style hosts the screens may load from, and the company the policy names for each. Another map company
// (MapTiler, Stadia, Mapbox, Esri, Thunderforest, OSM tiles) must be added to articles 5 and 6 first. Also catches
// protocol-relative and Leaflet `{s}.` subdomain forms (`//{s}.tile.openstreetmap.org/...`).
const TILE_HOST = /(?:https?:)?\/\/((?:\{[^}]*\}\.)?[a-z0-9.-]*(?:cartocdn|openfreemap|maptiler|stadiamaps|mapbox|arcgisonline|thunderforest|tile\.openstreetmap)[a-z0-9.-]*)/g;
// Everything the browser gets from the site: code, map style JSON, static files, the page shell and response headers.
const SITE = [
  ...['src', 'public'].flatMap((dir) =>
    (readdirSync(join(root, dir), { recursive: true }) as string[])
      .filter((f) => /\.(ts|tsx|js|jsx|mjs|css|html|json)$/.test(f))
      .map((f) => join(dir, f)),
  ),
  'index.html',
  'vercel.json',
].map((f) => readFileSync(join(root, f), 'utf-8'));
const NAMED: Array<[RegExp, string]> = [
  [/(^|\.)cartocdn\.com$/, 'CARTO'],
  [/(^|\.)openfreemap\.(org|com)$/, 'OpenFreeMap'],
];

describe('privacy policy: map background companies', () => {
  it.each(Object.entries(LINES))('%s: CARTO now, OpenFreeMap next, what they receive, Cloudflare, two article 6 rows, refusal, notice, history', (_lang, t) => {
    for (const [key, line] of Object.entries(t)) expect(key === 'notice' ? frozen.split(line).length - 1 : count(line), line).toBe(1);
  });

  it('every map tile host in the site is a company the policy names', () => {
    const hosts = new Set(SITE.flatMap((text) => [...text.matchAll(TILE_HOST)].map((m) => m[1])));
    expect(hosts).toContain('basemaps.cartocdn.com'); // src/lib/basemap.ts — the maps load CARTO today
    for (const host of hosts) {
      const named = NAMED.find(([re]) => re.test(host));
      expect(named, `${host}: name this map company in Privacy.tsx articles 5 and 6 first`).toBeDefined();
      expect(count(named![1])).toBeGreaterThanOrEqual(16);
    }
  });

  it('no referrer rule sends the page address to the map companies', () => {
    // Articles 5 and 6 list what they receive: access IP, browser information, the map area — not the page address.
    // With no site-wide rule the browser default (strict-origin-when-cross-origin) sends only the site address.
    for (const text of SITE) expect(text).not.toMatch(/unsafe-url|no-referrer-when-downgrade/);
  });
});
