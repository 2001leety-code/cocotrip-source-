# CocoTrip AI Planner — Project Rules

CocoTripKR — 한국 프라이빗 투어 예약 + 유료 AI 플래너. 프로덕션: https://cocotripkr.com (Vercel).
React/Vite 프론트 + `api/` serverless 백엔드 + Firestore.

이 파일은 **항상 로드되는 최소 규칙**만 담는다. 상세 절차는 `.claude/rules/`·관련 Skill 참조.
개인 테스트 계정 등 비공유 값은 gitignore된 `CLAUDE.local.md`에 둔다(있으면).

---

## 🔴 절대 금지 (어기면 prod 장애)

1. **`api/_food_index.json` 삭제·`.gitignore` 추가 금지** — DB matcher 전체 silent fail(에러 없이 매칭 0건).
2. **stop 필드를 `name_ko`/`name_en`/`tip_en`으로 되돌리지 말 것** — Gemini는 `name`/`display_name`/`tip` 반환. 불일치 시 사용자에게 빈칸. (상세 `.claude/rules/planner-schema.md`)
3. **PDF 컨테이너를 `left:-9999px`/`display:none`으로 숨기지 말 것** — html2canvas는 화면 밖 요소 렌더 불가 → PDF 백지. 정답 = `position:absolute; left:0` + overlay로 가림 + `document.fonts.ready` 대기.
4. **Gemini 프롬프트의 `"verified": true` 규칙 제거 금지.**
   - ⚠️ `verified: true`는 "식당이 DB에 존재"라는 뜻일 뿐 — **할랄·비건·알레르기 안전을 보장하지 않는다.**

## 🔴 최상위 안전 경고

- **결제·돈:** 표시가 = 청구가, 서버가 최종 검증, 멱등성 필수. AI는 실결제·실환불·실충전 금지. → Skill `cocotrip-money-safety`.
- **식이(할랄/비건/알레르기):** 잘못 처리 시 고객 건강 위험. **누락 ≠ "없음".** → `.claude/rules/dietary-safety.md`.
- **환경변수:** `FIREBASE_PRIVATE_KEY`·`NCP_CLIENT_ID` 등 손상 시 prod 인증 사망. → `.claude/rules/env-safety.md`.

- **투어 코스(운영자 2026-12-23):** 코스를 새로 만들거나 고칠 때는 순서와 시간만 짜지 않는다. **들르는 곳마다** ① 쉬는 날(요일·공휴일·1월 1일·설과 추석) ② 여는 시각과 마지막 입장 ③ 입장료 ④ 예약·신분증·하루 인원 제한을 **공식 안내**에서 확인하고, 출처와 확인한 날짜를 남긴다. 확인 못 한 곳은 "확인 못 함"으로 적고 운영자에게 묻는다. 쉬는 날은 글로만 적지 않는다: `api/_shared/closed-days.js` 표에 넣어 안내문·예약 달력·차터·서버가 함께 막게 한다. 기사님이 알아야 할 것(주차, 큰 차, 내려 줄 곳, 공사)은 `api/_shared/stop-notes-data.js` 에 넣고 `stop-notes.js` 의 `TOUR_STOPS` 를 맞춘다(배차 글에 붙는다). 공개 저장소이므로 기사 급여와 마진은 적지 않는다.

---

## 핵심 구조 (SSOT — 개수·줄번호는 코드가 진실, 여기 박제 금지)

- **AI 플래너 진입점:** `api/ai-planner-full.js` — request shaping + 응답 작성 + post-response side-effect. 실제 orchestration은 `api/_ai_core/handlerCore.js`. 세부 로직은 `api/_ai_core/*` 모듈로 분해됨(모듈명으로 탐색, 줄번호 참조 금지).
- **Gemini 모델:** 하나로 단정 금지. SSOT = `api/_ai_core/geminiModelResolver.js` + env(`GEMINI_MODEL_OVERRIDE`, `GEMINI_{ROLE}_MODEL`). 모델 ID·temperature는 코드가 진실 — 여기 수치 박제 금지.
- **식당 DB:** `api/_food_index.json` (재생성 = `scripts/build-food-index.js`). `api/_food_helper.js`가 프롬프트에 주입.
- **프론트 플랜 상세:** `src/pages/PlanDetailPage/` (index + `components/` + `pdfGenerator.ts`). 타입 = `src/types/plan.ts`.
- **필드 참조 시 신·구 폴백 유지** (Firestore 기존 플랜 호환). → `.claude/rules/planner-schema.md`.
- **AI 보조 도구:** 서브에이전트 `.claude/agents/`, 코드 지도 `npm run graph:*`(Graft), MCP `codebase-memory-mcp`. 결과는 힌트일 뿐 — 편집 전 파일 직접 확인. `graft init`·벤더 설치 스크립트 실행 금지(전역 설정·훅 주입). → `docs/AI-AGENT-TOOLS.md`.

## 검증 (변경 시)

```bash
npm run build        # tsc -b && vite build — 타입검증은 이것만 신뢰(tsc --noEmit는 solution tsconfig라 no-op)
npm run test:unit    # vitest
npm run plan:test    # 오프라인 플랜 하네스 (키·비용 0)
npm run verify:all   # 실제 build(check:types 별칭) + mojibake + unit
```

표면별(스크린/PDF/이메일/공유·OG) 정밀 검증 → Skill `verify-web`·`verify-surfaces`(규모별 빠른/전체 모드).

**push 전 무거운 검사:** visual·pdf-golden 은 GitHub 이 PR 마다 돌리지 않는다(주 1회 main 만, 운영자 2026-12-21). 화면·PDF 를 바꿨으면 push 하는 세션이 직접 돌린다 → `.claude/rules/pre-push-heavy-checks.md`.

**미검증은 미검증이라 보고한다.** 외부 인증(구글 로그인)·실결제(PayPal)·크롤러 OG·실기기 PWA는 오프라인으로 증명 불가 → "미검증 — 운영자 확인 필요"로 분리. "됐다 가정" 금지.

**배포 전 체크:**
- [ ] 프롬프트 필드명 `name`/`display_name`/`tip`만 (`name_ko`/`name_en`/`tip_en` ❌)
- [ ] `api/_food_index.json` 안 지웠나
- [ ] PDF 컨테이너 `position:absolute; left:0` 유지
- [ ] 새 사용자노출 텍스트 = en/ja/zh 동시 추가 + ko 키도 채움. 손님이 보는 말은 en·ja·zh 3개(운영자 2026-12-20, `src/lib/languageAccess.ts`). 한국어는 어드민·`/mood`·법 문서와 관리자로 확인된 브라우저에서만 보이지만 번역 키는 ko 파일에도 넣는다(키 짝 검사)
- [ ] 모바일 수정이 데스크톱 그리드 안 깨뜨리나

---

## ⚠️ 승인 경계 (실행 전 가정 명시 + 확인)

**PR 합치기(= 배포):** 검토(코드를 쓴 AI 와 다른 새 맥락) 꼭 고칠 것 0 + CI 통과 + 바뀐 화면 실물 확인이면 묻지 않고 합치고, 배포와 운영 화면까지 확인한다(운영자 2026-11-01, 2026-12-21 다시 확정). 돈·개인정보 PR 은 Astra 검토가 끝나고 꼭 고칠 것 0 이어야 한다. 끝나지 않은 검토는 통과가 아니다. 운영자가 날짜나 확인을 건 PR 은 그 뒤에 합친다.
그 밖의 프로덕션·결제·인증·보안 실행, 파괴적 데이터 변경, 비가역 동작(합치기와 별개인 배포·`git push`·secret rotation·prod API 호출)은 **사용자가 현재 작업에서 명시적으로 요청**했을 때만 수행한다. 그 외엔 멈추고 확인. main 직접 push 는 하지 않는다. `AGENTS.md` 5장의 "AI 가 하지 않는 것" 목록은 요청이 있어도 그대로 지킨다.
예외 1개(운영자 승인 2026-12-09, `AGENTS.md` 5장과 같은 줄): Brain OS 웹 검사(web-guard)의 정해진 묶음은 MCP `web_check_run`(인자 없음)·`web_check_results` 로 돌리고 읽어도 된다 — 대상 주소·검색어·한도는 바꾸지 않는다.
검증만 요청받았으면 코드를 자동 수정하지 않는다(특히 돈·식이·인증 코드).
