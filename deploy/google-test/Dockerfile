# 시험용. 운영은 Vercel 이다. 저장소 맨 위에서: docker build -f deploy/google-test/Dockerfile .
ARG BUILD_BASE=node:22
ARG BASE=node:22-slim

# ── 화면 짓기 ── 큰 바탕(node:22)이어야 한다. slim 에는 프리렌더용 크롬이 쓰는 libsqlite3 가 없어 크롬이 죽는다.
FROM ${BUILD_BASE} AS build
WORKDIR /app
# VERCEL=1: 프리렌더용 크롬(@sparticuz/chromium)과 Sentry 묶기가 Vercel 빌드와 같은 길로 돌게 한다.
ENV VERCEL=1 PRERENDER=1 CI=1 PUPPETEER_SKIP_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY scripts/setup-git-hooks.mjs scripts/
RUN npm ci --no-audit --no-fund
COPY . .
# VITE_ 값은 화면에 그대로 들어가는 공개 값이다. 짓는 곳에서 .env.production.local 로 넣는다.
ARG COMMIT_SHA=local
RUN VERCEL_GIT_COMMIT_SHA=$COMMIT_SHA npm run build
# 사진(약 500MB)은 거의 안 바뀐다. 따로 떼고 날짜를 고정하면 올릴 때마다 다시 보내거나 보관하지 않는다.
RUN mkdir /site-media && cd dist \
 && find . -path ./assets -prune -o -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.avif' -o -iname '*.mp4' -o -iname '*.webm' -o -iname '*.gif' \) -print0 | sort -z > /tmp/media.list \
 && tar c --null -T /tmp/media.list | tar x -C /site-media && xargs -0 rm -f < /tmp/media.list \
 && find /site-media -exec touch -h -d '2020-01-01 00:00:00 UTC' {} +
# api/ 는 src/ 의 글자 파일(js·json·ts)만 쓴다. 사진 원본 190MB 는 뺀다.
RUN mkdir /srctext && find src -type f ! -iname '*.jpg' ! -iname '*.jpeg' ! -iname '*.png' ! -iname '*.webp' ! -iname '*.mp4' -print0 | tar c --null -T - | tar x -C /srctext

FROM ${BASE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ── 돌리기 ── 거의 안 바뀌는 것부터 쌓는다.
FROM ${BASE}
WORKDIR /app
# VERCEL=1: PDF 용 크롬이 필요한 라이브러리를 푸는 조건. NODE_COMPILE_CACHE: 미리 해 둔 번역본으로 처음 켜는 시간을 줄인다.
ENV NODE_ENV=production VERCEL=1 NODE_COMPILE_CACHE=/app/.compile-cache
# PDF 용 크롬은 한국어·일본어·중국어 글꼴을 /var/task/fonts 에서 찾는다(Vercel 의 폴더 이름).
RUN ln -s /app /var/task
COPY --from=deps /app/node_modules node_modules
COPY --from=build /site-media dist
COPY fonts fonts
COPY --from=build /app/package.json /app/vercel.json ./
COPY --from=build /srctext/src src
COPY --from=build /app/api api
COPY --from=build /app/dist dist
COPY deploy/google-test/server.mjs deploy/google-test/server.mjs
RUN node deploy/google-test/server.mjs --warm
USER node
CMD ["node", "deploy/google-test/server.mjs"]
