import '@/styles/home-dope.css';
import '@/styles/home-dope-static.css';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { customerThemeClass } from '@/lib/customerNight';
import { PageHead } from '@/components/page-head/PageHead';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-info.css';
import { Header } from '@/sections/Header';
import { Footer } from '@/sections/Footer';
import { CookieSettings } from '@/components/CookieSettings';
import { useLanguage } from '@/hooks/useLanguage';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePageMeta } from '@/hooks/usePageMeta';
import { PREVIOUS_VERSIONS, PRIVACY_EFFECTIVE_DATE, formatPolicyDate, isRevisionPending, type PolicyLang } from './privacyVersions';

type PolicyTableData = { head: string[]; rows: string[][] };
type PolicyArticle = {
  title: string;
  body: string;
  list?: string[];
  table?: PolicyTableData;
  contacts?: { label: string; value: string }[];
  footer?: string;
  footerList?: string[];
  seeAlso?: { text: string; href: string };
};

// 시행일은 privacyVersions.ts 한 곳에만 둔다 — 제12조·개정 예정 안내·이전 판이 같은 날을 쓴다.
const DATE: Record<PolicyLang, string> = {
  en: formatPolicyDate(PRIVACY_EFFECTIVE_DATE, 'en'),
  ko: formatPolicyDate(PRIVACY_EFFECTIVE_DATE, 'ko'),
  ja: formatPolicyDate(PRIVACY_EFFECTIVE_DATE, 'ja'),
  zh: formatPolicyDate(PRIVACY_EFFECTIVE_DATE, 'zh'),
};

// ── 다국어 콘텐츠 ──────────────────────────────────────
// 2026-11-20 운영자 결정(질문 21개)을 반영. 아래 문장 중 식단 따로 동의·보호자 동의·한 달 자동 파기는
// 그 코드가 운영에 먼저 들어가야 사실이 된다 — 이 판은 그 뒤에 올린다.
// 제3조 표의 견적 문의·사이트 채팅·후기와 커뮤니티 글·협력사 포털 예약·자동 수집 기록 줄 = 운영자 확정(2026-11-21 "다 권장대로").
// 🔴 제3조 AI 일정 신청 목록 줄은 시트 Leads 에 이메일·이름·일정 번호를 적지 않고 있던 줄은 1개월 뒤 비우는 코드(자동 삭제 작업)가
//    운영에 먼저 나가야 사실이 된다.
// 🔴 제3조 비회원 AI 일정 두 줄(돈 안 낸 일정 = 여행 끝 + 1개월, 돈 낸 일정 = 만든 날 + 180일과 여행 끝 + 1개월 중 늦은 날)과
//    입금이 확인되지 않은 PayPal QR 신청 줄(신청 + 1개월, pending_bookings) = 운영자 확정(2026-11-21 "Both as recommended").
//    자동 삭제 코드가 같은 기준으로 지워야 사실이 된다. 처리 중인 불만 신고(plan_complaints)가 걸린 일정은 지우지 않는다.
// 🔴 제3조 소비자 불만·분쟁 처리 기록 줄 = 3년, 3년이 지나도 처리 중인 불만·분쟁은 처리를 마칠 때까지(운영자 확정 2026-11-22).
//    제3조 본문·문의함 줄·제4조는 기간을 되풀이하지 않고 이 줄·이 표를 가리킨다. 자동 삭제 코드가 처리 중인 기록을 3년이 지나도 지우지 않아야 사실이 된다.
// 🔴 제3조 무료 AI 일정 신청·결제하지 않은 장바구니·'회사' 서버 기록 두 줄·협력사 예약 변경 요청 기록 = 운영자 확정(2026-11-22 "추천으로").
//    자동 삭제 코드(feat/privacy-retention-sweep ffb57f24, 요청 횟수 제한 표 16곳 전부는 25bdf56d)가 같은 기준으로 지워야 사실이 된다.
//    협력사 포털 줄의 직원 이메일은 변경 감사 기록(mood_booking_change_events·mood_notification_outbox)에도 남고 아직 지우지 않는다(운영자 결정 대기).
//    무료 AI 일정 신청 양식은 #255(2026-05-05)에서 화면에서 뺐다 — 예전 신청과 영수증 파일이 남아 있어 제1조·제3조에 적는다.
// 🔴 제3조 여행 준비 정보 줄의 "돈을 내고 받은 AI 여행 일정의 예약" 기준(결제한 날 + 180일과 여행 끝 + 1개월 중 늦은 날,
//    날짜 없으면 결제한 날 + 180일) = 운영자 확정(2026-11-24 "가", 2026-12-03 "넣어"). 자동 삭제 코드 = #1533
//    bookingRetentionState(예약 문서·결제 사본·시트 장부·QR 신청 원본이 같은 기준). AI 플래너 예약 문서엔 보통 여행 날짜가
//    없어서(tourDate '') 글은 "결제한 날 + 180일"을 앞에 둔다. 11/30 판은 privacy20261130.ts.
// 🔴 제3조 "'회사'가 지운 AI 여행 일정의 복구용 사본" 줄(지운 날 + 30일, 처리 중인 불만 신고가 걸린 일정은 남김) = 운영자 확정
//    (2026-12-03 "추천대로해", 2026-12-04 "30일 줄은 넣어"). 자동 삭제 코드 = PR #1538 privacy-retention-sweep.js admin_delete_audit.
//    "삭제 요구(제8조)로 지우는 일정은 사본 없음" = 어드민 화면 AdminPlans 의 "손님이 삭제를 요구함" 칸(keepCopy:false →
//    api/admin-plan-lookup.js 가 planSnapshot 을 안 씀). 그 칸을 없애거나 다른 삭제 길을 만들면 이 줄부터 고친다.
// 🔴 제4조 "백업" 줄(데이터베이스 전체 매일 백업, 백업마다 7일) = 운영자 확정(2026-12-04 "넣어"). 사실의 근거 = Firestore 백업 일정
//    projects/planning-with-ai-a0801/databases/(default)/backupSchedules(daily, retention 604800s, 2026-12-03 만듦). 일정·보관 기간을
//    바꾸면 이 줄부터 고친다. 백업을 되살리면(장애 복구) "다시 지운다" 약속 = ① 보관 정리 작업
//    (api/_crons/privacy-retention-sweep.js)을 지우기 모드로 다시 돌림 — 되살아난 문서는 날짜 칸이 그대로라 다시 잡힌다.
//    하루 200건 상한(DAILY_WRITE_CAP)이라 due 가 0 이 될 때까지 매일 결과를 본다.
//    ② 삭제 요구로 지운 것(일정·회원 탈퇴) = 백업 시각 뒤에 처리한 삭제 요구 메일(문의함, 종료 + 30일 > 백업 7일)대로 다시 지움.
//    🔴 admin_delete_audit 의 'subject_request' 기록은 되살린 데이터베이스에는 없다(백업 시각 뒤에 쓴 기록이라 같이 사라진다).
//    되살리기 전 데이터베이스가 아직 읽히면, 되살리기 전에 거기서 백업 시각 뒤의 admin_delete_audit(planId)를 먼저 뽑아 둔다.
//    ③ 회원이 화면에서 스스로 지운 것(저장한 일정·후기 등)과 기록 없이 손으로 지운 것은 다시 찾을 기록이 없다 —
//    그래서 제4조 글은 "보관 기간이 끝났거나 삭제를 요구해 지운 정보"만 약속한다. 이 범위를 넓히려면 삭제 기록부터 만든다.
//    제3조 복구용 사본 줄과 제4조 백업 줄을 더하며 시행일을 2026-12-10 → 2026-12-14 로 미뤘다(제12조 "시행 7일 전부터 알림" — 이 줄들을 올리는 배포일 + 7일 이상).
// 🔴 제4조 백업 항목의 "손님이 올린 파일, 지운 뒤 7일" = 저장소 버킷 planning-with-ai-a0801.firebasestorage.app 의 softDeletePolicy
//    604800s(2026-04-20부터; 2026-12-04 보기만 확인 — 프로젝트 버킷은 이것 하나, versioning·lifecycle 없음). 손님 파일 = storage.rules 의
//    free_claims/(무료 일정 신청 영수증)·reviews/{uid}/·community/{uid}/. 버킷 설정을 바꾸거나 버킷을 늘리면 이 항목과 제6조 표 첫 줄(구글)부터 고친다.
//    지운 파일 되살리기 = 파일 하나씩, 실수·장애로 지워진 것만. free_claims/(자동 정리가 신청 문서로만 찾아서 되살리면 다시 못 지움)와
//    삭제 요구로 지운 reviews/{uid}/·community/{uid}/ 는 되살리지 않는다(글 약속 "되살리지 않습니다").
//    제4조 "파기 방법" 줄의 괄호(백업과 손님이 올린 파일은 아래 항목의 7일이 지난 뒤) = 운영자 확정(2026-12-04 "붙여").
//    삭제 요구(제8조)는 받은 날부터 3일 안에 지운다 — 지운 뒤 7일(백업·지운 파일)이 지나야 되살릴 수 없으므로 제8조 "10일 안에 조치"에 맞추려면 3 + 7.
// 🔴 구글 지갑(api/_create-wallet-pass.js)은 운영에서 아직 꺼져 있다(설정 2개 없음) — 켜는 것을 전제로 썼다(운영자 2026-11-21 "켜기").
//    구글이 받은 정보를 자기 서비스에도 쓰므로 위탁(제5조)이 아니라 제공(제7조)·국외 이전(제6조)으로 썼다(검토 3회차).
//    켜기 전에 메일의 지갑 버튼 옆에 "누르면 이 정보가 구글(미국)로 감 — 제6조" 안내(4개 언어)가 먼저 나가야 한다.
//    카드에 넣는 칸이 바뀌면 제6조 구글 지갑 줄의 항목도 고친다. 항목은 QR·카드 번호에 주문 번호를 쓰는 지금 코드와
//    QR = 예약 번호·카드 번호 = 주문 번호의 해시로 바꾸는 켜기 준비 코드 둘 다에 맞게 썼다.
//    링크가 길어 카드를 '회사' 서버에서 미리 만드는 길(REST)로 바꾸면 손님이 누르기 전에 구글로 간다 →
//    제6조 시기·방법, 제7조 구글 지갑 줄, 제6조 거부 안내가 틀려지므로 처리방침부터 고친다.
// 🔴 알림을 디스코드로도 보내는 길(api/_shared/notify.js, DISCORD_WEBHOOK_URL) = 제5·6·12조에 4개 언어로 넣었다(이 판, 2026-12-27 시행).
//    이 길은 이 판 시행일 뒤에 켠다. 손님을 알 수 있는 값(이름·연락처·이메일·주소·요청사항)은 빼고 보낸다(api/_shared/notify.js).
// 🔴 WhatsApp 상담 받은편지함(api/whatsapp-inbox-webhook.js) = 제1·3·5·6·12조에 4개 언어로 넣었다(2026-12-08, 2026-12-17 판).
//    사실의 근거(코드): 시작·끝 낱말 = whatsapp-support-sessions.js supportCommand(정확히 'COCOTRIP SUPPORT START' /
//    'COCOTRIP SUPPORT STOP' 또는 'STOP'), 시작 글 자체·같은 초의 글은 저장 안 함. 글이 아닌 메시지 = whatsapp-inbox.js 가
//    kind 만 남기고 text '' (파일·사진 설명·위치는 저장 안 함). 상담 글·보낸 답장 = external-inbox-retention.js
//    INBOX_CLOSED_RETENTION_DAYS(닫은 뒤 30일, 증거 보관 'protected' 는 안 지움), 안 보낸 초안 = external-inbox-reply-workflow.js
//    EXTERNAL_INBOX_DRAFT_RETENTION_MS(7일). 상담 진행·제외 기록(whatsapp_inbox_sessions)은 자동 삭제 코드가 없다
//    (docs/WHATSAPP-PRIVATE-CHAT-GUARD-2026-09-08.md "저장과 보호의 한계") — 글도 "자동으로 지우는 기간이 없다"고 쓴다.
//    🔴 상담 시간 24시간 = 운영자 결정 2026-12-08. 코드(SESSION_DURATION_MS)는 아직 2시간이고 봇 본체 PR 이 24시간으로 바꾼다 —
//    그 PR 이 운영에 나가기 전에는 이 글이 실제(2시간)보다 길게 적힌 상태다. 시간을 바꾸면 제1조 상담 안내 줄과 changeSummary 부터 고친다.
//    Meta(WhatsApp)는 '회사' 대신 글을 주고받는 일만 하므로 텔레그램과 같이 위탁(제5조)·국외 이전(제6조)으로 썼다(구글 지갑처럼
//    자기 서비스에 쓴다고 밝힌 근거를 보지 못함). AI 에 넘기는 항목 = 글 원문과 같은 상담의 앞선 글(전화번호를 넘기면 제6조부터 고친다).
//    운영자 알림(텔레그램·디스코드 복사)에는 글·전화번호를 넣지 않는다 — 넣으면 제6조 텔레그램·디스코드 줄부터 고친다.
// 🔴 제5·6조 "문의·메일 분류와 답장 초안 작성" = Brain(로컬)이 AI 에 보내는 칸 기준. 운영자 확정 2026-12-07.
//    문의 분석·답장 초안 = 문의 글 전체 · 메일 분류·메일 답장 초안 = 보낸 사람(이름·이메일 주소)·제목·내용 앞부분 ·
//    CS 초안 = 고객 이름(없으면 이메일)·문의 내용·메모 · 여러 언어 틀 = 문의 원문. Brain 에는 자동 발송 길이 없다(답장은 사람이 단추로 보냄).
//    Brain 이 보내는 칸이 바뀌면 이 줄부터 고친다. 시행일은 "올리는 날(한국 날짜) + 7일"로 올리는 날에 다시 맞춘다.
// 🔴 지도 바탕 그림(지도 조각) = 제5조 길찾기·지도 줄, 제6조 표 두 줄, 제6조 거부 안내, 제12조에 4개 언어로 넣었다
//    (운영자 2026-12-10 "지금 넣기", 2026-12-17 판). 사실의 근거: 지금 = src/lib/basemap.ts 의 CARTO(basemaps.cartocdn.com) 래스터 조각,
//    그 조각을 쓰는 지도 = DayRouteMap(여행 일정·/map)·CourseMiniMap(플래너·공유받은 코스 /s/:id, TourStopMap 투어가 다시 씀)·MoodShareRouteMap(협력사 포털의 예약 공유 카드).
//    CARTO 지도 약관(2026-09-29 판) 1.p·10.b·10.f = 요청 정보(IP·referer·브라우저·API 키·시각)를 '회사' 대신 처리하는 처리자,
//    IP 끝자리를 지운 기록을 30일 동안 미국에 보관. 새 바탕 그림 = OpenFreeMap(이용 약관 2026-11-24 판: 운영 회사 헝가리,
//    Cloudflare 를 거칠 수 있음, 서버 나라·보관 기간은 밝히지 않음). 새 지도 코드는 이 판의 시행일 뒤에 켠다(다른 세션).
//    referer 는 브라우저 기본값(strict-origin-when-cross-origin)이라 사이트 주소만 가고 보고 있는 화면 주소는 안 간다 —
//    사이트 전체 Referrer-Policy 를 바꾸거나 지도 업체를 바꾸거나 더하면 이 줄들부터 고친다(tests/unit/privacy-map-tiles.test.ts).
// 🔴 꼭 갈 곳(손님이 붙여 넣은 링크·가게 이름 → 장소) = 제1·5·6·12조에 4개 언어로 넣었다(2026-12-09, 이 판). 링크 칸은 이 판 발효일에 켜진다.
//    이 판 = 2026-12-17 판: 운영자 2026-12-13 "그냥 당겨도 된다" — 아래 12/9·12/12 줄을 따로 개정으로 미루지 않고 12/17 판에 합쳤다(7일 전 알림이 짧은 것을 알고).
//    사실의 근거(코드): api/link-places.js — 붙여 넣은 글(영상 제목·설명·가게 이름)은 AI(createLlmModel, Claude 먼저·Gemini 예비)에만 넘기고,
//    AI 가 뽑은 장소 이름만 네이버 지역 검색(naverLocalSearch.js)에 보낸다. 링크 미리보기 = api/_shared/linkSource.js(TikTok·YouTube oEmbed,
//    구글 짧은 주소 maps.app.goo.gl, Instagram oEmbed 는 INSTAGRAM_OEMBED_TOKEN 이 있을 때만 — 그래서 글은 "요청할 수 있고").
//    링크·글은 저장하지 않는다(LLM 장부는 하루 횟수만). 횟수 제한 = link_places_rate_limits(제3조 요청 횟수 제한 줄, 자동 삭제 목록에 있음).
//    고른 장소 = 일정 문서 input.planner_intent_v1.mustVisitPlaces(9칸, 5곳까지) + 일정 만든 뒤 Inngest 워커 이벤트(api/_ai_core/inngestDispatch.js
//    plannerIntent = 제6조 Inngest 줄, 운영자 확인 2026-12-09). 이 길에 이름·연락처·식이를 넘기면 제6조 Anthropic 줄부터 고친다.
// 🔴 숙소 소개 코드(?stay=, #1563) = 제1조·제12조·changeSummary 에 4개 언어로 넣었다(2026-12-12, 이 판). 근거(코드): src/lib/stayCode.ts(메모리만, 기기 저장 0),
//    api/_shared/stay-code.js·api/capturePaypalOrder.js(예약 문서 stayCode + 결제 시도 기록 used_paypal_orders intent.body.stayCode, processorPayload·메일·장부·텔레그램에는 없음),
//    api/_shared/stay-referral-report.js(숙소에는 건수만). 보관 = 예약·결제 기록과 함께(운영자 12/9 결정 3, privacy-retention 이 지우지 않음) → 제3조 계약·결제 기록과 같은 기간.
//    운영 저장은 FEATURE_STAY_REFERRAL 을 이 판 시행일 뒤에 켤 때부터. 코드를 다른 곳(메일·장부·기기·숙소 보고)에 넣으면 이 줄부터 고친다.
//    제2조 소개비 정산 줄(운영자 12/12 "넣음") = #1563 월말 표의 "한국 의심" 표시가 예약의 화면 언어와 전화번호 앞자리를 본다(표에 전화번호는 안 나감).
//    그 확인을 바꾸거나 다른 항목을 보면 이 줄부터 고친다.
// 🔴 제9조 내부관리계획·관리자 구글 로그인 2단계 인증(운영자 12/12 승인, 이 판). 근거: 내부관리계획 승인본 2026-12-12(총괄 작업트리 reports/),
//    관리자 = firestore.rules isAdminEmail + api/_shared/admin-auth.js(ADMIN_EMAIL·admin 클레임). 2026-12-12 Firebase Auth 확인: 관리자 계정 2개 모두
//    로그인 방법 google.com 하나(비밀번호 없음), admin_actions set_claims 0건, 화면에 이메일·비밀번호 로그인 없음.
//    그래도 관리자 문(firestore.rules·admin-auth.js·AdminRoute)은 이메일·클레임만 보고 로그인 방법은 안 보며, scripts/qa-pdf-download.mjs 는 서버 키로
//    맞춤 토큰을 만들어 관리자 계정 세션을 연다(Firebase 기록 customAuth). 그래서 제9조는 "구글로만"이 아니라 "로그인에 쓰는 구글 계정의 2단계 인증"만 적는다
//    (Astra 2026-12-13, 총괄 OK). 맞춤 토큰 길 없애기 = 내부관리계획 할 일 3번. 관리자 계정에 비밀번호·다른 로그인을 붙이거나 2단계 인증을 끄면 이 줄부터 고친다.
//    자동 검사 계정(이메일·비밀번호, 역할 health-check, 2026-11-21)은 관리자 화면(AdminRoute 의 VITE_ADMIN_EMAIL·firestore.rules)에 못 들어가고,
//    읽기 관리자 API 2곳만 쓴다(admin-ai-ops-center = 원본 상태만, admin-quality-summary = 지역별 집계·오류 항목, 플랜 id 목록은 비움). 이 역할에 화면·개인정보를 열면 제9조부터 고친다.
// 2026-12-27 판에 더함(12/20): 쿠키를 쓰지 않는 방문 수 세기(Vercel Web Analytics)를 제5·6·10·12조에 넣었다. 사실의 근거 = src/lib/visitCount.ts (시작일·동의·유럽 시간대 규칙).
// 🔴 visitCount.ts 의 규칙이나 보내는 항목을 바꾸면 제5·6·10조 글부터 먼저 고친다. VISIT_COUNT_START = 2026-12-27 판의 시행일.
// 2026-12-27 판에 더함(12/21): 제3조 결제하지 않은 공연 전용 밴 주문의 호텔 이름·주소·전화번호·회원 이메일 줄 = 공연 날부터 1개월(대표님 12/21 결정, 낸 주문과 같은 날). 사실의 근거 = api/_crons/privacy-retention-sweep.js paypal_order_snapshots·used_paypal_orders(공연 날 dateEnd·tourDate + 1개월, 결제 확인 중이면 남김).
// 2026-12-27 판에 더함(12/26, 대표님 12/25 "12월 27일로 준비해", 알리는 기간이 7일보다 짧은 것을 알고): 제1·5·6·12조 WhatsApp 자동 답장. 사실의 근거 =
//    api/_shared/whatsapp-auto-reply.js(시행일 0시 뒤에 시작한 상담만, AI 는 매뉴얼 번호만 고름, 사람을 찾으면 멈춤). 7일보다 늦게 알린 것을 화면에도 그대로 적었다.
// 2026-12-27 판에 더함(12/27): 제1조 시작 글 없이 온 글에 보내는 안내와 시작 단추. 사실의 근거 = api/_shared/whatsapp-start-guide.js, whatsapp-start-button.js(질문은 단추 id 에만 담김, 저장 0).
// 2026-12-27 판에 더함(12/23, 대표님 12/23 "12월 27일부터 받기", 알리는 기간이 7일보다 짧은 것을 알고): 제1·3·6조 WhatsApp 사용자 번호(BSUID, 예 KR.1349…). 사실의 근거 = api/_shared/whatsapp-inbox.js USERNAME_SENDERS_OPEN_DATE(이 판 시행일). 사용자 이름·프로필 이름은 저장하지 않는다.
// 🔴 배차 화면(/driver) = 제1·2·3·5·6·7·10·12조에 4개 언어로 넣었다(12/25 초안, 시행일은 privacyVersions.ts). 사실의 근거(코드): 동의 = src/pages/driver/Consent.tsx +
//    api/driver-home.js(동의 전에는 이름·이메일 말고 적지 않음), 초대 1년·알림 주소·사장님 배차 바로 지우기 = api/_shared/dispatch-members.js removeMember·sweepMembers,
//    같은 분인지 알아보는 값 = dispatch-members.js whoOf, 수락 전에 보이는 것(공연 밴은 공연장 이름도) = driver-offer.js offerSummary, 손님 이름·연락처 = offerDetails(운영자가 고른 글만),
//    사장님 초대가 끝난 뒤의 확정 운행 = partner-dispatch.js goneAt, 알림 주소 = dispatch-members.js addPhone·dropPhones,
//    링크 기록 7일 = driver-offer.js, 협력 회사 배차 7일·30일 = partner-dispatch.js keepUntil, 금액 기록 = driver-offer.js payYearDone. 기간을 바꾸면 이 줄부터 고친다.
// 🔴 메일·견적 문의 자동 답(운영자 2026-12-26 "처리방침에 함께 넣기") = 제1·3·5·6·12조와 changeSummary 에 4개 언어로 넣었다(이 판). 사실의 근거(코드, #1732) =
//    api/_shared/email-auto-reply.js(처음 온 손님 메일만, AI 는 매뉴얼 번호만 고름, 답장하면 사람이 답함)·inquiry-auto-answer.js(접수 메일 안에 함께),
//    지우기 = external-inbox-retention-sweep.js(메일·번역·자동 답장 함께)·auto-reply-center.js clearUnsentReplies(7일).
//    이 판의 시행일을 auto-reply-center.js AUTO_CHANNELS 의 email·inquiry openDate 에 글자로 적어야 열린다. 시행일이 바뀌면 둘을 함께 고친다.
//    인스타그램 쪽지는 연결하지 않아 적지 않았다.
// 🔴 후기 번역(운영자 2026-12-27, 컨트롤에서 손님 글을 모두 한국어로 보기) = 제5·6조 번역 목록·항목과 changeSummary. 운영자가 읽을 때만 쓴다.
//    컨트롤의 후기 번역은 이 판이 시행된 뒤에 켠다. 번역을 저장하면 후기를 지울 때 함께 지우고 제3조 후기 줄에 더한다.
// 🔴 손님께 알리는 기사님 번호(운영자 2026-12-27) = 제1·2·3·6·7·10·12조와 changeSummary. 사실의 근거(코드) = api/_shared/driver-offer.js
//    (안내를 보고 수락한 번호만 저장, sweepDriverPhones 가 마지막 날 3시간 뒤나 배차가 바뀐 뒤 한 시간 안에 지움)·api/_crons/guest-day-before.js(메일),
//    등록한 기사님 = telegram-webhook-admin.js 기사추가·기사연락처·기사삭제. 스위치 guest_day_before_enabled 는 이 판이 시행된 뒤에 켠다.
// 🔴 시작 글 없이 온 WhatsApp 글(운영자 2026-12-27): 시작 단추 글은 12월 27일 판에 이미 있다(#1757, main 80c4bedf 에서 다시 얼림). 이 판에 새로 더한 것 =
//    "단추 없이 바로 답할 수 있다"(제1·3·6조) = 시행일부터 열 수 있는 일이고, 코드는 아직 없다. 만들 때 지킬 것: 첫 답장에 AI·24시간·STOP 안내, 건강·장애·식사·종교로 알아본 글(민감정보는 따로 동의)과 지난 상담을 STOP 으로 끝낸 분께는 단추 안내만.
const CONTENT: Record<PolicyLang, { pageTitle: string; changeSummary: string; articles: PolicyArticle[] }> = {
  en: {
    pageTitle: 'Privacy Policy',
    changeSummary: "With the new dispatch page for invited drivers and partner companies, Articles 1, 2, 3, 5, 6, 7 and 10 now state the information that page collects, why it is used, how long it is kept and the providers that deliver its alerts (Google, Apple). Article 3 now states how long records of drivers who answer through a dispatch link and records of the pay drivers agreed to are kept. Article 7 now states that the customer's name and contact details may be given to the driver who accepts the dispatch, and what a driver sees before accepting. No new information is collected from customers' bookings. Articles 1, 2, 3, 6, 7 and 10: added that the driver's name, mobile phone number and vehicle are emailed to the customer from the evening before the trip, when the driver's number itself is stored, and when it is deleted. Articles 1, 3, 5 and 6: added automatic replies to questions sent by email or written in a quote inquiry on the website, for which AI picks an answer that the 'Company' has prepared, and the Korean translation of those emails. No additional company receives information for this. Articles 5 and 6: added reviews to the texts that AI translates, so that the 'Company' operator can read them in Korean. Articles 1, 3 and 6: added that, from this date, a message sent to WhatsApp support without the start message may be received, stored, read by AI and answered right away, before you tap the start button.",
    articles: [
      {
        title: 'Article 1 (Collected Personal Information)',
        body: "주식회사 코코트립 (COCOTRIP, hereinafter referred to as the 'Company') collects the following personal information to provide smooth customer consultation and services.",
        list: [
          'Required Items: Full name, contact number (phone number), email address',
          'Optional Items: Messenger app and ID (WhatsApp, KakaoTalk, LINE, WeChat), (for airport pickup) flight number, terminal, arrival time and number of bags, other additional requests',
          'When planning or booking a trip: Travel dates and cities, number of travelers and who you travel with, accommodation address, pickup or meeting place, flight arrival and departure times, dietary requirements (halal, vegan, vegetarian, allergies) and food preferences, travel preferences, must-visit places you add (place name, address and map location), the text you type to ask for changes to an AI itinerary',
          'When signing in: Name, email address and profile photo of your Google or LINE account; your phone number if you sign in with it',
          "When paying: Payment amount, PayPal transaction ID, payer's name and email address (payment details such as card numbers are entered directly with PayPal; the 'Company' does not receive them)",
          'When applying for a free AI itinerary (for those who had already booked their flights and hotel): Email address, flight and hotel booking numbers, travel dates, receipt files',
          "When writing reviews or community posts, chatting or sending inquiries: Review text and photos, community posts (title, text, photos, display name, the author's account email address), AI chat and website chat conversations, inquiry details (including quote requests)",
          'When using WhatsApp support: Your WhatsApp phone number (if you use a WhatsApp username and your phone number is not passed on to us, the user ID that WhatsApp assigns to you instead), the messages you send, and when they were sent and received. For messages that are not text, such as photos, files and locations, only the type is kept; the file, photo caption or location itself is not stored',
          "When you book, or try to pay for a booking, after opening the site from a partner accommodation's QR card or a link the accommodation gave you: the accommodation code in the card or link. The code contains nothing that identifies you. It is saved with that booking and its payment record whether or not you accept cookies, kept for the same period as the contract and payment records in Article 3, and used only to settle the referral fee with that accommodation. The accommodation is told only how many bookings came through its code. The 'Company' does not store the code on your device.",
          "When using the dispatch page (invited drivers): Name, Google account email address and account number, a value that identifies the browser you signed in with, when you agreed to this processing, if you turn on alerts the address that receives them and browser information, when you accept or decline a dispatch, when you press the ride status buttons (departed, arrived, on board, finished), and the pay you agreed to",
          "Drivers who receive a dispatch (both those who answer through a link and invited drivers): Name, a value made from the mobile phone number that cannot be turned back (used only to check that it is the same person and whether the registered number has changed; the number itself is stored only in the cases in the next item, and no such value is stored for dispatches a partner company sends to an invited driver), when a partner company's dispatch was first opened (that partner company can also see this), when the dispatch was accepted or declined, a value that identifies the phone that accepted it, and the pay agreed to",
          "Drivers whose mobile phone number itself is stored: For a driver who accepts through a dispatch link sent by the 'Company' after the page has said that the number will be stored and given to the customer, the number the driver entered. For a driver the 'Company' has registered, the name, vehicle, mobile phone number, KakaoTalk ID and Telegram number",
          "Staff of partner companies who post dispatches: Name, Google account email address and account number, company name, a value that identifies the browser they signed in with, when they agreed to this processing, if they turn on alerts the address that receives them and browser information, and the dispatches they post",
          'Automatically Collected: Service use record, access log, device and browser information, cookie, access IP information',
        ],
        footer: 'Please also note:',
        footerList: [
          "Sensitive information: Dietary requirements (such as allergies, halal and vegetarian) can reveal health or beliefs, so the 'Company' treats them as sensitive information and processes them only with your separate consent.",
          "Children under 14: Children under 14 cannot sign up or book by themselves. For a booking that includes a child, the parent or guardian enters the child's information and gives consent.",
          "Partner portal: In the booking portal used by staff of partner companies (advertising agencies), the 'Company' collects the staff member's sign-in email address, the booking details (date, time, departure, destination, stops, airport, notes), the name of the influencer who travels with them, and the schedule text the staff member pastes in.",
          `WhatsApp support: If you agree on the support page (/whatsapp-support) and then send the start message 'COCOTRIP SUPPORT START' exactly as written, the 'Company' keeps only the messages you send in the 24 hours after it. The start message itself, messages sent without it (except as stated below), and messages sent after the 24 hours or after the support chat has ended are not stored. Sending 'STOP' or 'COCOTRIP SUPPORT STOP' exactly as written ends the support chat; to talk again, send the start message again. If you write without the start message, the 'Company' automatically sends a guide with a start button. Your message is not stored: it is sent back to you inside that button. If you tap it, this counts as sending the start message, and that message is received again as the first message of the support chat, stored and answered. If a support chat is already open, the message is added to it and the end of that chat does not change. A long text, a photo or anything else that does not fit in the button is not kept, so please send your question again after you tap. From ${DATE.en}, the 'Company' may also receive and answer a message sent without the start message right away, without waiting for you to tap the button. In that case the message counts as the start message: the message itself and the messages you send in the 24 hours after it are stored and may be read by AI as described here, and the first reply tells you this and how to stop. If our system recognizes the message as being about health, disability, diet or religion, or if you ended your last support chat with either of the two stop messages above, only the guide with the start button is sent. In support chats started on or after ${formatPolicyDate('2026-12-27', 'en')}, AI picks a matching answer from answers the 'Company' has prepared and the reply is sent automatically. All other replies are sent after the 'Company' operator has read and checked them, and AI may be used to draft them (Articles 5 and 6). For this and for the translation, AI receives the messages as you write them, including any name, hotel or contact details in them. Messages that our system recognizes as being about health, disability, diet or religion, or as giving contact details, are kept from AI and read by the operator, but it may not recognize every one, so please write only what your question needs. Send 'HUMAN' to stop automatic replies in that support chat and have a person answer. When a new support message arrives, the operator is notified, but the notification does not include the message, your phone number or your user ID.`,
          `Email and quote inquiries: From ${DATE.en}, when a first email to the 'Company' or a question written in a quote inquiry on the website can be answered with guidance the 'Company' has prepared, AI may pick the matching guidance and the answer may be sent automatically. Such an answer says that AI chose it. Every other reply is sent after the 'Company' operator has read and checked it, and AI may be used to draft it (Articles 5 and 6). For this and for the translation, AI receives the subject of the email and the text you wrote, including any name or hotel in it. Text that our system recognizes as being about health, disability, diet or religion, or as giving contact details, is kept from AI for automatic replies and read by the operator, but it may not recognize every one, so please write only what your question needs. If you reply to an automatic email, a person reads it and answers.`,
          "Dispatch page: The 'Company' enters the name and email address, and the company name of partner company staff, when it sends an invitation. The account number, the value that identifies the browser and the address that receives alerts are collected only after the driver or staff member signs in for the first time and agrees. The 'Company' or a partner company enters the driver's name and mobile phone number when it sends a dispatch, so the name and the value made from the number are stored even before the driver answers. When a partner company sends a dispatch to an invited driver, no number is entered and only the name is stored. Drivers who do not agree receive dispatches as links through a messenger such as KakaoTalk. Location is not collected.",
          "Dispatches posted by partner companies: The pickup and drop-off places and driver names that a partner company enters are information the 'Company' holds on behalf of that company. Customer names and phone numbers are not collected. You can ask either the company that posted the dispatch or the 'Company' to show or delete this information.",
        ],
      },
      {
        title: 'Article 2 (Purpose of Processing Personal Information)',
        body: "The 'Company' uses the collected personal information for the following purposes:",
        list: [
          'Implementation of contracts related to providing travel services and payment settlement',
          'Securing smooth communication channels such as customer consultation and complaint handling',
          'Developing new services, providing customized services, and guidance on event information',
          'Usage trend statistics (using only the month, region, travel preferences and number of travelers, without email addresses or names)',
          "Settling referral fees with partner accommodations (using the accommodation code in Article 1; to check whether a booking qualifies for the fee, the 'Company' looks at that booking's site language and the first digits of its phone number)",
          "Sending dispatches to drivers and receiving their answers, and exchanging ride schedules and status",
          "Emailing the customer who booked the ride the driver's name, mobile phone number and vehicle from the evening before the trip, and sending a corrected email if they change",
          "Providing a page on which partner companies send their own dispatches to their own drivers",
        ],
      },
      {
        title: 'Article 3 (Retention and Use Period of Personal Information)',
        body: "The 'Company' keeps personal information only for the periods in the table below and destroys it without delay under Article 4 when the period ends. Information that the law requires to be kept is kept for the period in the table below, under the Act on Consumer Protection in Electronic Commerce, etc. (the 'E-Commerce Act') and the Framework Act on National Taxes.",
        table: {
          head: ['Information', 'Retention period'],
          rows: [
            ['Trip preparation details (pickup and drop-off places, flights, dietary requirements, requests and notes, messages exchanged with drivers)', '1 month after the trip ends. Bookings of paid AI itineraries: 180 days after payment (if the booking records a trip date, until that or 1 month after the trip ends, whichever is later; used as evidence of what was provided if a payment dispute arises; the PayPal dispute period)'],
            ['Contact details left for an itinerary preview by people who did not book', '1 month after they were left'],
            ['Email address, name and itinerary number still in the AI itinerary request list (Google Sheets)', '1 month after the request (after that, only the month, region, travel preferences and number of travelers, without the email address, name or itinerary number, are kept as usage trend statistics)'],
            ['Member account and saved itineraries', 'Until you delete your account'],
            ['AI itineraries created without an account and not paid for', '1 month after the trip ends (itineraries with a complaint still being handled: until it is handled)'],
            ['AI itineraries created without an account and paid for (PayPal payment or PayPal QR payment)', 'Until 180 days after creation or 1 month after the trip ends, whichever is later (used as evidence of what was provided if a payment dispute arises; the PayPal dispute period). Itineraries with a complaint still being handled: until it is handled'],
            ["Recovery copies of AI itineraries deleted by the 'Company' (kept so an itinerary deleted by mistake can be restored)", '30 days after deletion (copies of itineraries with a complaint still being handled: until it is handled). No recovery copy is kept of an itinerary deleted because its retention period ended or because you asked for its deletion (Article 8). Database backups are described in Article 4'],
            ['Free AI itinerary applications (email address, flight and hotel booking numbers, travel dates, receipt files)', '1 month after the application is approved or rejected (applications not yet handled: until they are handled)'],
            ['Requests reporting a PayPal QR payment that was not confirmed as received (email address, phone number and booking details)', '1 month after the request'],
            ['Cart orders that were not paid for (booking details entered at checkout)', '1 month after the order was created (orders whose payment is still being checked: until the check is finished)'],
            ['Concert Private Van orders that were not paid for: the hotel name and address, the phone number and the member email', '1 month after the show date (orders whose payment is still being checked: until the check is finished)'],
            ["Contract and payment records (booking number, product, amount, dates, booker's name and email address)", '5 years (Article 6 of the Enforcement Decree of the E-Commerce Act)'],
            ['Records of consumer complaints or dispute handling', '3 years (Article 6 of the Enforcement Decree of the E-Commerce Act). Complaints or disputes still being handled: until they are handled'],
            ['Records of labeling and advertising', '6 months (Article 6 of the Enforcement Decree of the E-Commerce Act)'],
            ['Tax books and supporting documents', '5 years (Article 85-3 of the Framework Act on National Taxes)'],
            ["Name, email address, account number (including a value made from it to recognize the same person), company name and time of consent to this processing, for drivers and partner company staff invited to the dispatch page", "Until the invitation ends (deleted after 1 year without a visit; for people who chose KakaoTalk links, the name, email address, company name and the value made from the account number are kept for 1 year after that choice, and if they had agreed before, the account number and the time of consent are deleted as soon as they choose)"],
            ["Sign-in marks for the dispatch page (a value that recognizes the browser you signed in with)", "Usable for up to 30 days, extended to 30 days again while you keep using the page; deleted when you sign out, choose KakaoTalk links, or the invitation ends"],
            ["Address that receives alerts turned on from the dispatch page, and browser information", "Until alerts are turned off or you sign out (deleted together when the invitation ends or the person chooses KakaoTalk links; an address that no longer works, or whose sign-in has expired, gets no alert and is deleted when the next alert is sent)"],
            ["Link records of the 'Company' dispatches (driver name, value made from the phone number, time of the answer; the time a dispatch was accepted also stays in the pay record below)", "7 days after the trip ends (up to 30 days from the first day of the trip if its last day is not known)"],
            ["Mobile phone number of a driver who accepted through a dispatch link after seeing the notice (the copy in the dispatch record)", "Until the day after the last day of the ride at the latest (deleted within one day if the booking is cancelled or the ride passes to another driver; for emails already sent to the customer, see Articles 6 and 7)"],
            ["Name, vehicle, mobile phone number, KakaoTalk ID and Telegram number of a driver the 'Company' has registered (in the list of registered drivers)", "Until the registration ends"],
            ["Name, booking number, ride date, agreed pay, time of acceptance and time the ride passed to another driver, for drivers who accepted a 'Company' dispatch", "5 years from the tax filing deadline for the year of the ride (the year of its last day, if it lasts several days) (Article 85-3 of the Framework Act on National Taxes)"],
            ["Pickup and drop-off places of dispatches posted by partner companies", "7 days after the day of the ride (when that company's invitation ends, as in the row below)"],
            ["Other records of dispatches posted by partner companies (company name, driver name, value made from the phone number, date, area, pay, times it was opened and answered, times the ride status buttons were pressed)", "30 days after the day of the ride (when that company's invitation ends, deleted at once; a confirmed ride is deleted when the driver presses that it has ended, or, if the button is not pressed, when the day of the ride is over or 12 hours after departure, whichever is later)"],
            ["Inquiries received in the email inbox of the 'Company', their Korean translation, and automatic replies the 'Company' sent", '30 days after the inquiry is closed (inquiries kept as evidence in a dispute: the same period as records of consumer complaints or dispute handling). Automatic replies whose sending could not be confirmed: 7 days after they were made'],
            ["WhatsApp support messages (messages you sent and their Korean translation, and replies the 'Company' sent)", '30 days after the support chat is closed (chats kept as evidence in a dispute: the same period as records of consumer complaints or dispute handling). Reply drafts that were not sent: 7 days after they were made'],
            ["WhatsApp support status records (phone number or user ID, whether a support chat is open or ended, start and end times) and records of numbers or user IDs whose support messages the 'Company' has chosen not to accept (they contain no message text)", 'There is no automatic deletion period. They are kept because they are needed to tell which messages belong to a support chat and to keep a support chat you have ended from reopening; they are deleted if you ask for deletion (Article 8). Records of numbers or user IDs whose messages are not accepted remain until that setting is removed'],
            ['Quote requests sent through the website form, and automatic answers sent with their confirmation', '30 days after the request is closed'],
            ['Website chat conversations (including AI chat)', '1 month after the last message'],
            ['Reviews and community posts (text and photos)', 'Until you delete your account'],
            ['Partner portal bookings (influencer name, staff email address, date and route)', '1 month after the ride ends (booking change request records: 1 month after the change is completed)'],
            ['Information provided to rental car companies and drivers (Article 7)', '1 month after the ride ends'],
            ["Error records and AI itinerary change request records (including the text you typed) kept on the 'Company' servers", '1 month after they are recorded'],
            ["Request limit and auto-reply duplicate check records kept on the 'Company' servers (identifiers such as hashed IP addresses and email addresses and member IDs)", '1 to 2 days after they were last recorded'],
            ['Automatically collected records kept by recipients (access records, error reports, visit analytics)', "The period set by each recipient's policy and settings (Article 6)"],
          ],
        },
      },
      {
        title: 'Article 4 (Procedure and Method of Destroying Personal Information)',
        body: "When the retention period ends or the purpose of processing is achieved and personal information is no longer needed, the 'Company' destroys it without delay.",
        list: [
          'Procedure: Personal information whose period in the Article 3 table has ended is selected and deleted without delay.',
          'Retention required by law: Information that the law requires to be kept in the Article 3 table (contract and payment records, records of complaints and disputes, records of labeling and advertising, tax books) is stored separately from other personal information only for the period in that table and then destroyed.',
          "Method: Electronic files are deleted so that they cannot be restored (for backups and files you uploaded, after the 7 days in the next item). The 'Company' does not keep personal information on paper.",
          "Backups: To recover from system failures, the 'Company' backs up its whole database every day and keeps each backup for 7 days. Information deleted under this Policy may stay in a backup until that backup is deleted (at most 7 days). Backups are used only to recover from failures; if a backup has to be restored, information that was already deleted because its retention period ended or because you asked for its deletion (Article 8) is deleted again. Files you uploaded (receipt files from free AI itinerary applications, review photos and photos in community posts) also remain restorable for 7 days after they are deleted, and after that they can no longer be restored. A deleted file is restored only to bring back a file that was deleted by mistake or because of a failure; a file deleted because its retention period ended or because you asked for its deletion (Article 8) is not restored.",
        ],
      },
      {
        title: 'Article 5 (Entrustment of Personal Information Processing)',
        body: "To provide its services smoothly, the 'Company' entrusts the processing of personal information as follows. If the entrusted work or the entrusted companies change, the 'Company' will announce it through this Privacy Policy.",
        list: [
          'Google LLC: Member sign-in, storage of booking and itinerary information and review photos, booking emails, booking records and usage trend statistics (Google Sheets), AI itinerary planning and editing, translation (inquiries, emails, WhatsApp support messages, reviews and community posts), chat, reading partner portal schedules, drafting replies to WhatsApp support messages and choosing the prepared answer for automatic replies, sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies, finding the places named in links or shop names you paste (Gemini, when Claude is unavailable), visit analytics (with consent), dispatch page sign-in and storage of dispatch records, delivery of dispatch alerts received in Chrome and similar browsers',
          'Anthropic PBC: AI itinerary planning and editing, translation (inquiries, emails, WhatsApp support messages, reviews and community posts), chat, reading partner portal schedules, drafting replies to WhatsApp support messages and choosing the prepared answer for automatic replies, sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies, finding the places named in links or shop names you paste (Claude, used first)',
          'Vercel Inc.: Operation of the website and servers, counting visits without cookies',
          'PayPal Pte. Ltd.: Payment processing and refunds',
          'Inngest Inc.: Finishing work after AI itinerary planning',
          'Functional Software, Inc. (Sentry): Checking service errors',
          "Telegram Messenger Inc.: Sending booking, dispatch, payment, inquiry and community post review notifications to the 'Company' operator, relaying website chat consultations, and sending dispatch requests to rental car companies and drivers",
          "Discord Inc.: Sending booking, dispatch, payment and inquiry notifications to the 'Company' operator (names, contact details, email addresses, addresses and requests are not sent)",
          "Apple Inc.: Delivery of dispatch alerts received on iPhone, iPad and Safari",
          'WhatsApp LLC (a Meta company): Receiving WhatsApp support messages and sending replies (WhatsApp Business Platform)',
          'PostHog Inc.: Visit analytics (with consent)',
          'Plus Five Five, Inc. (Resend): Sending automatic emails such as booking emails',
          "Namecheap, Inc.: Forwarding emails sent to the 'Company' domain addresses (@cocotripkr.com) to the 'Company' Gmail",
        ],
        footer: 'Route search and maps: Naver Cloud, TMAP and ODsay receive only the addresses and coordinates needed to find routes, not names or contact details. Naver maps are loaded by your browser directly from Naver, so Naver then receives your access IP, browser information and the address of the page you are viewing. The background images (map tiles) of the maps on tour, itinerary, trip planner, shared route and partner portal pages are loaded by your browser directly from CARTO, and from OpenFreeMap once these maps switch to their new background. CARTO or OpenFreeMap then receives your access IP, browser information and the map area you are viewing, but not your name or contact details. OpenFreeMap requests may pass through Cloudflare (USA). These companies are listed in Article 6. Google Wallet: when you press the Google Wallet button in the booking confirmation email, your browser sends the pass details to Google. Google also uses them for its own services, so this is not entrustment; see Articles 6 and 7. Must-visit places: to read a link you paste, the \'Company\' servers may request the public link-preview addresses of TikTok, YouTube, Google Maps and Instagram (Meta), and search Naver for the place names found. Your name and contact details are not sent, and the link and text you paste are not stored; only the places you add are saved with your itinerary. Dispatch page: When a driver presses the KakaoMap or Naver Map button on the dispatch page, the place text shown on the screen goes straight from the driver\'s browser to Kakao or Naver. Nothing is sent if the button is not pressed, and names and contact details are not included. If dispatch alerts are turned on in another browser such as Edge or Firefox, they pass through the servers of that browser\'s company.',
      },
      {
        title: 'Article 6 (Overseas Transfer of Personal Information)',
        body: "To provide its services, the 'Company' transfers personal information overseas as follows. Transfers needed to carry out your contract are made by disclosing them in this Privacy Policy under Article 28-8 (1) 3 (a) of the Personal Information Protection Act. Visit analytics (Google Analytics, PostHog) are transferred only if you consent in the cookie notice. The Google Wallet pass is transferred only when you press its button in the booking confirmation email. Visit counting without cookies (Vercel) is done by the company that runs our website; if you dismiss the cookie notice or do not allow it in the settings, it is no longer transferred, and if your device's time zone is in Europe, it is transferred only after you consent.",
        table: {
          head: ['Recipient (contact)', 'Country', 'When and how', 'Items', 'Purpose', 'Retention and use period'],
          rows: [
            ['Google LLC (googlekrsupport@google.com)', 'USA', 'Sent over the network when you use the service', 'All personal information in Article 1', 'Sign-in, data storage, emails, booking records and usage trend statistics (Google Sheets), visit analytics (with consent), dispatch page sign-in and storage of dispatch records, delivery of dispatch alerts received in Chrome and similar browsers (the address that receives alerts, the time sent and the encrypted alert text)', 'The periods in Article 3 (database backups and deleted uploaded files remain up to 7 days longer under Article 4)'],
            ['Anthropic PBC (privacy@anthropic.com)', 'USA', 'Sent over the network when AI features are used', 'Name, trip details (dates, cities, number of travelers, accommodation address, flight times, dietary requirements, requests), AI chat conversations, inquiry text, reviews and community posts to be translated, partner portal schedule text, inquiries and emails to be sorted, answered automatically or with a draft reply, or translated into Korean (sender name and email address, subject and content, including customer support requests and their notes), WhatsApp support messages to be answered automatically or with a draft reply, or translated into Korean (the message you sent, and earlier messages and replies in the same support chat), the links and text you paste (video titles, descriptions and captions) and shop names you type','AI itinerary planning and editing, translation (inquiries, emails, WhatsApp support messages, reviews and community posts), chat, reading partner portal schedules, drafting replies to WhatsApp support messages and choosing the prepared answer for automatic replies, sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies, finding the places named in links or shop names you paste (Claude, used first). Customer information is not used to train AI.', "After processing, as set in the recipient's own policy"],
            ['Google LLC — Gemini (googlekrsupport@google.com)', 'USA', 'Sent over the network when Claude is unavailable', 'The same items as Claude', 'AI itinerary planning and editing, translation (inquiries, emails, WhatsApp support messages, reviews and community posts), chat, reading partner portal schedules, drafting replies to WhatsApp support messages and choosing the prepared answer for automatic replies, sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies, finding the places named in links or shop names you paste (paid connection). Customer information is not used to train AI.', "After processing, as set in the recipient's own policy"],
            ['Google LLC — Google Wallet (googlekrsupport@google.com)', 'USA (Google states only that it processes data on servers in many countries)', "Sent from your browser over the network when you press 'Add to Google Wallet' in the booking confirmation email (the 'Company' servers do not send it to Google Wallet)", 'Name, booking number, product name, number of travelers, travel date, pickup or start time (if chosen), the estimate-based pricing reconciliation notice (estimate-priced bookings only), and the QR code and pass ID made from the booking number or the PayPal order number', 'Saving and showing the mobile booking pass in your Google Wallet. Under the Google Wallet API terms of service, Google may also use the information it receives to provide and improve its services.', "As set in the recipient's own policy"],
            ['Vercel Inc. (privacy@vercel.com)', 'USA (servers in Washington, D.C.)', 'Sent over the network when you use the service', 'Personal information exchanged while using the service, access records (IP address, etc.), visit counting items (Article 10)', 'Operation of the website and servers, counting visits without cookies', "After processing, as set in the recipient's own policy"],
            ['PayPal Pte. Ltd. (agent in Korea: PayPal Korea Services LLC, 27F & 30F Trade Tower, 511 Yeongdong-daero, Gangnam-gu, Seoul, +82-2-737-5775, skrprivacy@paypal.com)', 'Singapore', 'Sent over the network when you pay or get a refund', 'Payment amount, order details (product, dates, number of travelers), refund details', 'Payment processing and refunds', "The periods in Article 3 (records PayPal keeps under its own legal duties follow PayPal's policy)"],
            ['Inngest Inc. (600 California St, Suite 1200, San Francisco, CA 94109, USA · hello@inngest.com)', 'USA', 'Sent over the network after an AI itinerary is created', 'Name, email address, member ID, trip details (dates, cities, number of travelers, accommodation address, arrival and departure airports, flight times, dietary requirements, travel preferences, requests), must-visit places you add (place name, address and map location), the AI itinerary, PayPal order number, coupon code', 'Finishing work after AI itinerary planning', "After processing, as set in the recipient's own policy"],
            ['Functional Software, Inc. (Sentry) (compliance@sentry.io)', 'Stored in Germany (Frankfurt); the company is in the USA', 'Sent over the network when an error occurs', 'Error details, address of the page where the error occurred, device and browser information, access IP information, member ID and account email address in some error reports', 'Checking service errors', "As set in the recipient's own policy"],
            ['Telegram Messenger Inc. (EU representative EDPO request form: edpo.com/telegram-gdpr-data-request)', 'Not stated in its privacy policy', 'Sent over the network when a notification or chat message is sent', 'Name, email address, phone number, WhatsApp ID, booking number and details (product, date, number of travelers, vehicle), pickup and drop-off places, flight number, terminal and number of bags, notes and requests, payment amount, coupon and PayPal transaction ID, quote inquiries (original and translation), website chat conversations, partner portal bookings (booker email address, date and route), title and author email address of community posts held for review', "Sending booking, dispatch, payment, inquiry and community post review notifications to the 'Company' operator, relaying website chat consultations, and sending dispatch requests to rental car companies and drivers", 'The periods in Article 3'],
            ['Discord Inc. (privacy@discord.com)', 'USA', 'Sent over the network when a notification is created', 'Booking number, PayPal order number, product, date and time of use, number of travelers, vehicle type, payment and refund amounts, booking and payment status', "Sending booking, dispatch, payment and inquiry notifications to the 'Company' operator", 'The periods in Article 3'],
            ["Apple Inc. (apple.com/legal/privacy/contact)", "USA", "Sent over the network when an alert is sent, after a driver or partner company staff member turns on dispatch alerts on an iPhone, iPad or Safari", "The address that receives alerts, the time sent, and the encrypted alert text (Apple cannot read it)", "Delivery of dispatch alerts", "Period set by the provider's policy"],
            ['WhatsApp LLC (a Meta company) (privacy contact: whatsapp.com/legal/privacy-policy)', 'USA', "Sent over the network through WhatsApp (Meta) servers when you send a WhatsApp support message and when the 'Company' sends a reply", 'WhatsApp phone number or user ID, support messages and replies, time sent', 'Receiving WhatsApp support messages and sending replies (WhatsApp Business Platform)', "After processing, as set in the recipient's own policy"],
            ['PostHog Inc. (privacy@posthog.com)', 'USA', 'Sent over the network when you visit, after you consent in the cookie notice', 'Pages visited, buttons pressed and steps reached, device and browser information, cookie ID, access IP information', 'Visit analytics', "As set in the recipient's own policy"],
            ['CartoDB Inc. — CARTO (legal@carto.com)', 'USA', "Sent from your browser over the network when a map on a tour, itinerary, trip planner, shared route or partner portal page is shown (the 'Company' servers do not send it)", 'Access IP address, browser information, the map area you are viewing', 'Showing the map background images (map tiles)', 'CARTO removes the last part of the IP address before storing these records and keeps them for 30 days'],
            ['Hyperknot Software Kft. — OpenFreeMap (info@openfreemap.org)', 'Server country not stated (the company is in Hungary); requests may pass through Cloudflare, Inc. (USA)', "Sent from your browser over the network when the same maps are shown, once they switch to OpenFreeMap (the 'Company' servers do not send it)", 'Access IP address, browser information, the map area you are viewing', 'Showing the new map background images (map tiles) of the same maps', 'As set by the recipient (its terms of service state no period)'],
            ['Plus Five Five, Inc. — Resend (support@resend.com)', 'USA', 'Sent over the network when an email is sent', 'Your email address (the address the email is sent to) and the email content (name, phone number, booking number, payment transaction number, product, date, party size, pickup and drop-off locations, vehicle, driver\'s name and mobile phone number, amount paid, flight number, terminal and luggage count (airport bookings), requests you wrote, itinerary, voucher file, booking management and Google Wallet links, change, cancellation and refund notices, settlement details, replies to inquiries, etc.)', 'Sending automatic emails such as booking emails', "Sending records are kept for 30 days on the free plan (otherwise for the period set in Resend's own policy)"],
            ['Namecheap, Inc. — Email forwarding (dpo@namecheap.com)', 'USA', "Sent over the network when you email a 'Company' domain address (@cocotripkr.com)", 'Your email address and name (if shown in the email), the email content and attachments', "Forwarding emails sent to the 'Company' domain addresses to the 'Company' Gmail", "For the period set in Namecheap's privacy policy (no separate retention period is stated for free email forwarding)"],
          ],
        },
        contacts: [
          { label: 'How to refuse and its effect', value: "You can refuse the overseas transfer by emailing the Protection Officer in Article 11. However, the companies above are essential for sign-in, booking, payment, itinerary planning and showing maps, so if you refuse, you cannot use those services. Google Wallet data is not transferred unless you press the button in the email, and not pressing it does not limit your use of the service. WhatsApp support data is not transferred unless you message us on WhatsApp. A message sent without the start message still passes through WhatsApp (Meta) servers and reaches the 'Company' server, but it is not stored unless you tap the start button or it is received and answered right away (Article 1). You can also contact us by email. You can refuse visit analytics (Google Analytics, PostHog) at any time in 'Cookie & analytics settings', and refusing does not limit your use of the service. You can refuse visit counting without cookies in the same settings. Data goes to Namecheap only if you email a 'Company' domain address (@cocotripkr.com). You can email the 'Company' Gmail address (cocotripkr@gmail.com) instead, and doing so does not limit your use of the service. Dispatch alerts are not transferred unless they are turned on from the dispatch page, and dispatches can be received without them." },
        ],
        footer: "Messengers: The 'Company' contacts you through the messenger you choose. Your conversations stay on that messenger company's servers, and that company's privacy policy applies.",
        footerList: [
          'WhatsApp: WhatsApp LLC (a Meta company, USA)',
          'KakaoTalk: Kakao Corp. (Republic of Korea)',
          'LINE: LY Corporation (Japan)',
          'WeChat: WeChat International Pte. Ltd. (a Tencent company, Singapore). Weixin in mainland China: Shenzhen Tencent Computer Systems Company Limited (China)',
        ],
      },
      {
        title: 'Article 7 (Provision of Personal Information to Third Parties)',
        body: "The 'Company' provides personal information to third parties only when you consent or when the law specifically allows it. When you book a vehicle, the 'Company' asks for your consent and provides personal information as follows.",
        list: [
          'Recipients: The rental car companies that receive the dispatch request for your booking, and their drivers. A dispatch request can be sent to one or several rental car companies, and the company that accepts it handles the booking. Contact us to learn the name of the company assigned to your booking.',
          'Purpose: Providing the vehicle service you booked, such as pickup and transfers',
          'Items: Booking number, product, vehicle type, date and time of use, number of travelers, pickup and drop-off places, (for airport transfers) flight number, terminal and number of bags, (when the driver holds a name sign) the name on the sign, given only to the driver who takes the booking, (when the \'Company\' considers it necessary for the ride) the customer\'s name and contact details (phone number, messenger ID), given only to the driver who accepts the dispatch, requests',
          "Retention and use period: 1 month after the ride ends. A dispatch request is sent through a messenger such as KakaoTalk, and the 'Company' asks the receiving company and driver to delete the booking details within 1 month after the ride ends. The conversation may also remain on that messenger company's servers. Invited drivers also receive the request on the 'Company' dispatch page. Before accepting, a driver sees only the date and time, number of travelers and area names, and for a Concert Private Van also the name of the venue. Other exact places and the customer's contact details are shown only to the driver who accepts it.",
          'You may refuse to consent, but if you refuse, you cannot book a vehicle.',
          "Driver contact details: When a driver whose mobile phone number is stored under Article 1 accepts a dispatch, the 'Company' may email the driver's name, mobile phone number and vehicle to the customer who booked that ride, from the evening before the trip until pickup, so that the customer can reach the driver they will meet. The email stays in the customer's mailbox until the customer deletes it. A driver who does not want this may choose not to accept the dispatch.",
        ],
        footer: "Google Wallet pass: provided to Google LLC (USA) only if you press 'Add to Google Wallet' in the booking confirmation email. Google may also use this information to provide and improve its own services, so this is a provision rather than entrustment; the items, purpose and period are those in the Google Wallet row of the Article 6 table. Not pressing it does not limit your use of the service.",
      },
      {
        title: 'Article 8 (Rights and Obligations of Data Subjects and How to Exercise Them)',
        body: "You may at any time ask the 'Company' to let you view, correct, delete or stop processing your personal information, or withdraw your consent.",
        list: [
          "Viewing: You can see the personal information the 'Company' holds about you and how it is processed.",
          'Correction and deletion: You can ask for wrong personal information to be corrected or for your personal information to be deleted. However, you cannot ask for the deletion of personal information that other laws require to be kept.',
          "Suspension and withdrawal of consent: You can ask the 'Company' to stop processing your personal information or withdraw your consent. The 'Company' may refuse in cases set by law, and will tell you the reason.",
        ],
        footer: 'You can exercise these rights as follows:',
        footerList: [
          "Email the Personal Information Protection Officer in Article 11 (cocotripkr@gmail.com). The 'Company' will act within 10 days and tell you the result.",
          'You can also make a request through a representative, such as a legal representative or a person you have authorized. In that case, please send a power of attorney with the request.',
          "The 'Company' checks that the person making the request is you or your rightful representative.",
          "Please enter your own personal information accurately and do not enter other people's personal information. When you enter details of people traveling with you, please get their consent first.",
        ],
      },
      {
        title: 'Article 9 (Measures to Ensure the Safety of Personal Information)',
        body: "The 'Company' takes the following measures to process personal information safely.",
        list: [
          "Administrative: The 'Company' has established and carries out an internal management plan for personal information and checks it at least once a year. One person, the representative, handles customer personal information. When an itinerary is created, the information is passed to AI (Claude, or Gemini when Claude is unavailable), and these providers do not use customer information to train AI (Article 6).",
          'Technical: All communication between the website and the servers is encrypted (HTTPS); database access rules let members reach only their own information; administrator functions are limited to designated accounts. The Google accounts used to sign in to the administrator screens have 2-step verification turned on.',
          "No storage of payment details or passwords: Payment details such as card numbers are handled directly by PayPal, and sign-in uses Google, LINE or phone number verification, so the 'Company' does not keep this information or any passwords.",
          "Physical: Personal information is mainly stored in the data centers of the entrusted company (Google), which control physical access and encrypt stored data. The 'Company' does not keep personal information on paper.",
        ],
      },
      {
        title: 'Article 10 (Installation, Operation and Refusal of Cookies and Other Automatic Collection Tools)',
        body: "The 'Company' uses cookies and browser storage to remember information needed for the service and to measure visits. A cookie is a small piece of information that a website sends to your browser and that is stored on your device.",
        list: [
          'Essential storage: Remembers your sign-in, the itinerary and cart you are working on, and your language and cookie settings. It is needed to use the service, so it is used regardless of your cookie settings. If you agree and sign in to the dispatch page, a cookie that identifies that browser is kept for 30 days (extended to 30 days again while you keep using the page) and removed when you sign out. On the phone of a driver who answers through a dispatch link, the driver\'s own name and number and a value that identifies the phone that accepted are kept so that the number need not be typed again. The number is removed the next time the page is opened after 30 days without use, and the \'Company\' stores the number itself only in the cases in Article 1.',
          "Visit analytics (Google Analytics, PostHog): Collects the pages you visit, how you arrived, the buttons you press and the steps you reach, and device and browser information to improve the service. It is used only if you choose 'Accept' in the cookie notice.",
          "Visit counting (Vercel Web Analytics): Counts the time and page of a visit, where you came from (the address of the other site, the name of a promotion link), country, region and city, the type of device, the type and version of the operating system and browser, and presses of the contact, quote and booking buttons (on which page and where on it). It uses no cookies and stores nothing on your device. Visits are told apart by a value made from the request, and the provider automatically discards this visitor session after 24 hours. Names, contact details, booking contents and itinerary numbers are not sent. If you dismiss the cookie notice or do not allow it in the settings, visits are no longer counted, and if your device's time zone is in Europe, they are counted only after you consent.",
        ],
        footer: 'How to refuse:',
        footerList: [
          "Use 'Cookie & analytics settings' at the top of this page to allow or refuse visit analytics and visit counting, or to withdraw your consent, at any time.",
          'You can refuse or delete cookies in your web browser settings. If you also block essential storage, some features such as sign-in may not work.',
        ],
        seeAlso: { text: 'The companies that run visit analytics and their countries are listed in Article 6 (Overseas Transfer of Personal Information).', href: '#article-6' },
      },
      {
        title: 'Article 11 (Personal Information Protection Officer)',
        body: "The 'Company' has designated relevant departments and personal information protection officers as follows to protect customers' personal information and handle complaints related to personal information.",
        contacts: [
          { label: 'Protection Officer', value: 'Kim Hyemi' },
          { label: 'Email', value: 'cocotripkr@gmail.com' },
        ],
        footer: 'If you need advice or report other privacy infringements, please contact the following organizations:',
        footerList: [
          'Privacy Infringement Reporting Center (privacy.kisa.or.kr / 118)',
          "Cyber Investigation Department of the Supreme Prosecutor's Office (www.spo.go.kr / 1301)",
          'Cyber Safety Bureau of the National Police Agency (cyberbureau.police.go.kr / 182)',
        ],
      },
      {
        title: 'Article 12 (Changes to This Privacy Policy)',
        body: `This Privacy Policy applies from ${DATE.en}. If it changes, the change will be announced on this page from 7 days before it takes effect, and the previous version will remain available on this page.`,
        list: [
          `${DATE.en}: With the new dispatch page for invited drivers and partner companies, Articles 1, 2, 3, 5, 6, 7 and 10 now state the information that page collects, why it is used, how long it is kept and the providers that deliver its alerts (Google, Apple). Article 3 now states how long records of drivers who answer through a dispatch link and records of the pay drivers agreed to are kept. Article 7 now states that the customer's name and contact details may be given to the driver who accepts the dispatch, and what a driver sees before accepting. No new information is collected from customers' bookings. Articles 1, 2, 3, 6, 7 and 10: added that the driver's name, mobile phone number and vehicle are emailed to the customer from the evening before the trip, when the driver's number itself is stored, and when it is deleted. Articles 1, 3, 5 and 6: added automatic replies to questions sent by email or written in a quote inquiry on the website, for which AI picks an answer that the 'Company' has prepared, and the Korean translation of those emails. No additional company receives information for this. Articles 5 and 6: added reviews to the texts that AI translates, so that the 'Company' operator can read them in Korean. Articles 1, 3 and 6: added that, from this date, a message sent to WhatsApp support without the start message may be received, stored, read by AI and answered right away, before you tap the start button.`,
          `${formatPolicyDate('2026-12-27', 'en')}: Articles 5 and 6 — added Discord Inc., which receives booking, dispatch, payment and inquiry notifications for the 'Company' operator (names, contact details, email addresses, addresses and requests are not sent). Article 7 — a dispatch request can be sent to one or several rental car companies; the items provided now include the vehicle type, the time of use, for airport transfers, the flight number, terminal and number of bags, and, when the driver holds a name sign, the name on it; dispatch requests are sent through a messenger such as KakaoTalk, and the receiving company and driver are asked to delete the booking details within 1 month after the ride ends. The sentence saying that booking details are removed from the driver's chat when the driver accepts or declines has been taken out, and the policy now says the conversation may also remain on that messenger company's servers. Articles 5, 6 and 10: added visit counting without cookies (Vercel Web Analytics). It counts the pages you visit, where you came from, country, region and city, the type of device and browser, and presses of the contact, quote and booking buttons. If you dismiss the cookie notice or do not allow it in the settings, visits are no longer counted, and if your device's time zone is in Europe, they are counted only after you consent. Articles 6 and 10: the items collected for visit analytics, when you consent, now name the buttons you press and the steps you reach. Article 3: added a row for the hotel name and address, the phone number and the member email in Concert Private Van orders that were not paid for (kept 1 month after the show date; orders whose payment is still being checked: until the check is finished). Articles 1, 3 and 6: for people who use a WhatsApp username and whose phone number is not passed on to us, added the user ID that WhatsApp assigns, which WhatsApp support keeps in place of the phone number. Articles 1, 3, 5 and 6: added the Korean translation of WhatsApp support messages, and automatic replies for which AI picks an answer that the 'Company' has prepared (support chats started on or after ${formatPolicyDate('2026-12-27', 'en')}).`,
          `${formatPolicyDate('2026-12-17', 'en')}: Article 3 — added the retention periods for trip preparation details in bookings of paid AI itineraries and for recovery copies of AI itineraries deleted by the 'Company'; Article 4 — added how long database backups and deleted files are kept; Article 6 — the Google LLC row now refers to these periods. Articles 5 and 6 — added the use of AI to sort inquiries and emails and to draft replies, and the items passed for it. Articles 1, 3, 5 and 6 — added WhatsApp support (messages received in the 24 hours after the start message): the items collected, the retention periods, the company that carries the messages (USA) and the use of AI to draft replies. Articles 5 and 6 — added the companies that deliver the map background images (CARTO, and OpenFreeMap for the new background) and what they receive. Articles 1, 5 and 6 — added how the links and shop names you paste are used to find must-visit places. Added to Articles 5 and 6 the company that sends automatic emails such as booking emails (Resend, USA), the company that forwards emails sent to the 'Company' domain addresses (Namecheap, USA), and the items each receives. Article 6 — added the pickup or start time (if chosen) and the estimate-based pricing reconciliation notice (estimate-priced bookings only) to the Google Wallet pass items. Articles 1 and 2 — added the accommodation code from a partner accommodation's QR card or link (saved with a booking and its payment record and used only to settle the referral fee). Article 9 — added the internal management plan for personal information, and that the Google accounts used to sign in to the administrator screens have 2-step verification turned on.`,
          `${formatPolicyDate('2026-11-30', 'en')}: Added the articles on destruction, entrustment, overseas transfer, provision to third parties, data subject rights, safety measures, cookies and changes to this policy, and completed the collected items, purposes and retention periods. The Protection Officer article moved from Article 4 to Article 11.`,
          "Previous version: Open 'View the previous Privacy Policy' at the bottom of this page.",
        ],
      },
    ],
  },
  ko: {
    pageTitle: '개인정보처리방침',
    changeSummary: "초대받은 기사와 협력 회사가 쓰는 배차 화면을 새로 열면서 제1조, 제2조, 제3조, 제5조, 제6조, 제7조, 제10조에 그 화면에서 받는 정보, 쓰는 까닭, 보관 기간, 알림을 전달하는 업체(Google, Apple)를 더했습니다. 제3조에 배차 링크로 답한 기사의 기록과 기사가 받기로 한 금액 기록의 보관 기간을 적었습니다. 제7조에 배차를 수락한 기사에게 손님 이름과 연락처를 제공하는 경우가 있다는 것과, 수락하기 전에 기사에게 보이는 것을 적었습니다. 손님의 예약에서 새로 받는 정보는 없습니다. 제1·2·3·6·7·10조: 떠나기 전날 저녁부터 손님께 기사의 이름, 휴대폰 번호, 차를 메일로 알려 드리는 일과, 기사의 번호를 그대로 저장하는 경우와 지우는 때를 더했습니다. 제1·3·5·6조: 메일과 홈페이지 견적 문의의 질문에 AI가 '회사'가 미리 정해 둔 안내를 골라 자동으로 답하는 일과 그 메일의 한국어 번역을 더했습니다. 이 일로 정보를 받는 업체는 늘지 않습니다. 제5조, 제6조: AI로 번역하는 글에 후기를 더했습니다. '회사' 운영자가 한국어로 읽기 위해서입니다. 제1조, 제3조, 제6조: 이 날부터는 WhatsApp 상담에 시작 글 없이 보내신 글을 시작 단추를 누르시기 전에도 바로 받아 저장하고, AI가 읽고 답할 수 있다는 것을 더했습니다.",
    articles: [
      {
        title: '제1조 (수집하는 개인정보 항목)',
        body: "주식회사 코코트립(이하 '회사')은 원활한 고객 상담 및 서비스 제공을 위해 아래와 같은 개인정보를 수집하고 있습니다.",
        list: [
          '필수항목: 성명, 연락처(전화번호), 이메일 주소',
          '선택항목: 메신저 종류와 아이디(WhatsApp·카카오톡·LINE·WeChat), (공항 픽업 시) 항공편명·터미널·도착 시각·짐 개수, 기타 추가 요청사항',
          '여행 일정 작성·예약 시: 여행 날짜와 도시, 인원과 동행 유형, 숙소 주소, 픽업·만남 장소, 항공편 도착·출발 시각, 식이 조건(할랄·비건·채식·알레르기)과 음식 취향, 여행 취향, 꼭 갈 곳으로 넣은 장소(이름·주소·지도 위치), AI 일정 수정을 요청하며 쓴 글',
          '로그인 시: Google·LINE 계정의 이름·이메일·프로필 사진, 전화번호로 로그인하는 경우 전화번호',
          "결제 시: 결제 금액, PayPal 거래 번호, 결제자 이름·이메일(카드 번호 등 결제 수단 정보는 PayPal이 직접 받으며 '회사'는 받지 않습니다)",
          '무료 AI 일정 신청 시(항공·호텔을 이미 예약한 분): 이메일, 항공·호텔 예약 번호, 여행 날짜, 영수증 파일',
          '후기·커뮤니티 글·상담·문의 이용 시: 후기 내용과 사진, 커뮤니티 글(제목·내용·사진·표시 이름, 작성자 계정 이메일), AI 상담과 사이트 채팅 대화 내용, 문의 내용(견적 문의 포함)',
          'WhatsApp 상담 이용 시: WhatsApp 전화번호(WhatsApp 사용자 이름을 쓰셔서 전화번호가 전달되지 않을 때는 그 대신 WhatsApp이 정한 사용자 번호), 손님이 보낸 글, 보낸 시각과 받은 시각. 사진·파일·위치처럼 글이 아닌 메시지는 그 종류만 남기고, 파일·사진 설명·위치 같은 내용은 저장하지 않습니다',
          '제휴 숙소의 QR 카드나 숙소가 알려 준 링크로 사이트를 열어 예약하거나 결제를 시도한 경우: 카드나 링크에 들어 있는 숙소 코드. 이 코드에는 손님을 알아볼 수 있는 정보가 들어 있지 않습니다. 쿠키 동의와 관계없이 그 예약·결제 기록과 함께 저장되어 제3조의 계약·결제 기록과 같은 기간 동안 보관하며, 그 숙소와 소개비를 정산하는 데에만 씁니다. 숙소에는 그 코드로 들어온 예약 건수만 알립니다. 코드는 손님 기기에 저장하지 않습니다.',
          "배차 화면 이용 시(초대받은 기사): 이름, 구글 계정 이메일과 계정 번호, 로그인한 브라우저를 알아보는 값, 이 정보의 처리에 동의한 때, 알림을 켠 경우 알림을 받을 주소와 브라우저 정보, 배차를 받거나 거절한 때, 운행 상황 단추(출발, 도착, 탑승, 완료)를 누른 때, 받기로 한 금액",
          "배차를 받는 기사(링크로 답하는 기사, 초대받은 기사 모두): 이름, 휴대폰 번호를 되돌려 볼 수 없게 바꾼 값(본인이 맞는지 견주고 등록한 번호가 바뀌었는지 보는 데만 쓰고, 번호 그대로는 다음 항목의 경우에만 저장합니다. 협력 회사가 초대받은 기사에게 보낸 배차에는 저장하지 않습니다), 협력 회사의 배차를 처음 연 때(그 협력 회사도 볼 수 있습니다), 배차를 받거나 거절한 때, 수락한 휴대폰을 알아보는 값, 받기로 한 금액",
          "휴대폰 번호를 그대로 저장하는 기사: '회사'가 보낸 배차 링크에서 번호를 저장하고 손님께 알린다는 안내를 보고 수락한 기사는 그때 적은 휴대폰 번호, '회사'가 등록해 둔 기사는 이름, 차, 휴대폰 번호, 카카오톡 아이디, 텔레그램 번호",
          "배차를 올리는 협력 회사의 담당자: 이름, 구글 계정 이메일과 계정 번호, 회사 이름, 로그인한 브라우저를 알아보는 값, 이 정보의 처리에 동의한 때, 알림을 켠 경우 알림을 받을 주소와 브라우저 정보, 올린 배차",
          '자동 수집: 서비스 이용기록, 접속 로그, 기기·브라우저 정보, 쿠키, 접속 IP 정보',
        ],
        footer: '따로 알려 드리는 점:',
        footerList: [
          '민감정보: 식이 조건(알레르기·할랄·채식 등)은 건강이나 신념을 알 수 있는 민감정보로 보고, 따로 동의를 받아 처리합니다.',
          '만 14세 미만 아동: 만 14세 미만은 직접 가입하거나 예약할 수 없습니다. 아이와 함께 가는 예약은 보호자가 아이의 정보를 넣고 동의합니다.',
          '협력사 포털: 협력사(광고사) 직원이 쓰는 예약 포털에서는 직원의 로그인 이메일, 예약 내용(날짜·시간·출발지·도착지·경유지·공항·메모), 함께 이동하는 인플루언서의 이름, 직원이 붙여 넣은 일정 글을 받습니다.',
          `WhatsApp 상담: 상담 안내 화면(/whatsapp-support)에서 동의한 뒤 상담 시작 글 'COCOTRIP SUPPORT START'를 그대로 보내면, 그때부터 24시간 동안 보낸 글만 받아 둡니다. 시작 글 자체, 시작 글 없이 보낸 글(아래에 적은 경우는 빼고), 24시간이 지난 뒤나 상담이 끝난 뒤에 보낸 글은 저장하지 않습니다. 'STOP' 또는 'COCOTRIP SUPPORT STOP'을 그대로 보내면 상담이 끝나며, 다시 상담하려면 시작 글을 다시 보내 주십시오. 시작 글 없이 글을 보내시면 '회사'가 시작 단추가 든 안내를 자동으로 보냅니다. 보내신 글은 저장하지 않고 그 단추에 담아 돌려보냅니다. 단추를 누르시면 시작 글을 보낸 것과 같이 보고, 그 글을 상담의 첫 글로 다시 받아 저장하고 답합니다. 이미 상담 중이면 그 글이 진행 중인 상담에 더해지고, 상담이 끝나는 시각은 바뀌지 않습니다. 긴 글이나 사진처럼 단추에 담기지 않는 것은 남지 않으니, 단추를 누른 뒤 질문을 다시 보내 주십시오. ${DATE.ko}부터는 시작 글 없이 보내신 글도 단추를 누르시기를 기다리지 않고 바로 받아 답할 수 있습니다. 이때는 그 글을 시작 글로 보아, 그 글과 그 뒤 24시간 동안 보내신 글을 이 항목에 적은 대로 저장하고 AI가 읽을 수 있으며, 첫 답장에서 이 사실과 멈추는 방법을 알려 드립니다. 건강, 장애, 식사, 종교 이야기로 알아본 글이거나 지난 상담을 위의 두 가지 끝내는 글 가운데 하나로 끝내신 분의 글이면 시작 단추가 든 안내만 보냅니다. ${formatPolicyDate('2026-12-27', 'ko')}부터 새로 시작한 상담에서는 '회사'가 미리 정해 둔 안내 중 질문에 맞는 것을 AI가 골라 자동으로 답장합니다. 그 밖의 답장은 '회사' 운영자가 읽고 직접 확인한 뒤에 보내며, 초안을 쓸 때 AI를 쓸 수 있습니다(제5조·제6조). 이 일과 번역을 위해 AI는 이용자가 적은 글을 그대로 받으며, 글에 적힌 이름, 숙소, 연락처도 들어갑니다. 건강, 장애, 식사, 종교 이야기나 연락처를 남기는 글로 알아본 것은 AI에 보내지 않고 담당자가 읽지만 모두 알아보지는 못할 수 있으니, 질문에 필요한 내용만 적어 주세요. '담당자'라고 보내시면 그 상담에서는 자동 답장을 멈추고 사람이 답합니다. 새 상담 글이 오면 운영자에게 알리지만, 그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다.`,
          `메일과 견적 문의: ${DATE.ko}부터, '회사' 메일로 처음 보내신 문의와 홈페이지 견적 문의에 적으신 질문 가운데 '회사'가 미리 정해 둔 안내로 답할 수 있는 것은 AI가 맞는 안내를 골라 자동으로 답할 수 있습니다. 그런 답에는 AI가 골랐다고 적습니다. 그 밖의 답장은 '회사' 운영자가 읽고 직접 확인한 뒤에 보내며, 초안을 쓰는 데 AI를 쓸 수 있습니다(제5조, 제6조). 이 일과 번역을 위해 AI는 메일 제목과 적으신 글을 받으며, 글에 적힌 이름이나 숙소가 들어갈 수 있습니다. 건강, 장애, 식사, 종교 이야기나 연락처를 남기는 글로 알아본 것은 자동 답장을 위해 AI에 보내지 않고 운영자가 읽지만 모두 알아보지는 못할 수 있으니, 질문에 필요한 내용만 적어 주세요. 자동으로 온 메일에 답장하시면 사람이 읽고 답합니다.`,
          "배차 화면: 이름과 이메일, 협력 회사 담당자의 회사 이름은 '회사'가 초대할 때 넣습니다. 계정 번호와 로그인한 브라우저를 알아보는 값, 알림을 받을 주소는 기사나 담당자가 처음 로그인해 동의한 뒤에만 받습니다. 기사의 이름과 휴대폰 번호는 '회사'나 협력 회사가 배차를 보낼 때 넣으므로, 기사가 답하기 전에도 이름과 번호를 바꾼 값이 저장됩니다. 협력 회사가 초대받은 기사에게 보낼 때는 번호를 넣지 않아 이름만 저장됩니다. 동의하지 않은 기사에게는 카카오톡 같은 메신저의 링크로 배차를 보냅니다. 위치는 받지 않습니다.",
          "협력 회사가 올린 배차: 협력 회사가 적은 타는 곳과 내리는 곳, 기사 이름은 그 회사의 부탁을 받아 '회사'가 맡아서 보관하는 정보입니다. 손님 이름과 전화번호는 받지 않습니다. 이 정보의 열람이나 삭제는 배차를 올린 회사와 '회사' 어느 쪽에 요청하셔도 됩니다.",
        ],
      },
      {
        title: '제2조 (개인정보 처리 목적)',
        body: "'회사'는 수집한 개인정보를 다음 목적으로 사용합니다:",
        list: [
          '여행 서비스 제공에 따른 계약 이행 및 대금 정산',
          '고객 상담 및 민원 처리 등 원활한 의사소통 경로 확보',
          '신규 서비스 개발, 맞춤형 서비스 제공 및 이벤트 정보 안내',
          '서비스 이용 동향 통계(이메일·이름 없이 달·지역·여행 취향·인원만 사용)',
          '제휴 숙소 소개비 정산(제1조의 숙소 코드를 쓰며, 소개비 대상 예약인지 확인하려고 그 예약의 화면 언어와 전화번호 앞자리를 봅니다)',
          "기사에게 배차를 알리고 답을 받으며, 운행 일정과 상황을 주고받기",
          "떠나기 전날 저녁부터 예약한 손님께 기사의 이름, 휴대폰 번호, 차를 메일로 알려 드리고, 바뀌면 고친 메일 보내기",
          "협력 회사가 자기 배차를 자기 기사에게 보낼 수 있게 화면 제공하기",
        ],
      },
      {
        title: '제3조 (개인정보 보유 및 이용 기간)',
        body: "'회사'는 개인정보를 아래 표의 기간 동안만 보관하고, 기간이 지나면 제4조에 따라 지체 없이 파기합니다. 법령이 보관을 정한 정보는 「전자상거래 등에서의 소비자보호에 관한 법률」(이하 '전자상거래법')과 「국세기본법」에 따라 아래 표에 적은 기간 동안 보관합니다.",
        table: {
          head: ['정보', '보관 기간'],
          rows: [
            ['여행 준비 정보(픽업·하차 장소, 항공편, 식이 조건, 요청사항·메모, 기사와 주고받은 내용)', '여행이 끝난 날부터 1개월. 돈을 내고 받은 AI 여행 일정의 예약은 결제한 날부터 180일 (예약에 여행 날짜가 적혀 있으면 여행이 끝난 날부터 1개월과 견주어 늦은 날까지. 결제 분쟁이 생기면 제공한 내용의 증거로 씀 — PayPal 분쟁 신청 기간)'],
            ['예약하지 않은 분이 일정 미리보기에 남긴 연락처', '남긴 날부터 1개월'],
            ['AI 일정 신청 목록(구글 시트)에 남아 있는 이메일·이름·일정 번호', '신청한 날부터 1개월 (그 뒤에는 이메일·이름·일정 번호를 뺀 달·지역·여행 취향·인원만 이용 동향 통계로 남깁니다)'],
            ['회원 계정과 저장한 여행 일정', '회원 탈퇴 시까지'],
            ['회원이 아닌 분이 만든 AI 여행 일정 중 돈을 내지 않은 일정', '여행이 끝난 날부터 1개월 (처리 중인 불만 신고가 있는 일정은 처리를 마칠 때까지)'],
            ['회원이 아닌 분이 돈을 내고 받은 AI 여행 일정(PayPal 결제·PayPal QR 결제)', '만든 날부터 180일과 여행이 끝난 날부터 1개월 중 늦은 날까지 (결제 분쟁이 생기면 제공한 내용의 증거로 씀 — PayPal 분쟁 신청 기간). 처리 중인 불만 신고가 있는 일정은 처리를 마칠 때까지'],
            ["'회사'가 지운 AI 여행 일정의 복구용 사본(잘못 지운 일정을 되살리기 위해 보관)", '지운 날부터 30일 (처리 중인 불만 신고가 있는 일정의 사본은 처리를 마칠 때까지). 보관 기간이 끝났거나 정보주체가 삭제를 요구해(제8조) 지우는 일정은 복구용 사본을 남기지 않습니다(데이터베이스 백업은 제4조)'],
            ['무료 AI 일정 신청(이메일, 항공·호텔 예약 번호, 여행 날짜, 영수증 파일)', '승인·거절한 날부터 1개월 (처리 전인 신청은 처리를 마칠 때까지)'],
            ['PayPal QR로 결제했다고 알린 신청 중 입금이 확인되지 않은 것(이메일·전화번호·예약 내용)', '신청한 날부터 1개월'],
            ['결제하지 않은 장바구니 주문(결제 화면에 넣은 예약 내용)', '만든 날부터 1개월 (결제가 되었는지 확인하는 중인 주문은 확인을 마칠 때까지)'],
            ['결제하지 않은 공연 전용 밴 주문의 호텔 이름·주소, 전화번호, 회원 이메일', '공연 날부터 1개월 (결제가 되었는지 확인하는 중인 주문은 확인을 마칠 때까지)'],
            ['계약·결제 기록(예약 번호, 상품, 금액, 날짜, 예약자 이름·이메일)', '5년 (전자상거래법 시행령 제6조)'],
            ['소비자 불만 또는 분쟁 처리 기록', '3년 (전자상거래법 시행령 제6조). 처리 중인 불만·분쟁은 처리를 마칠 때까지'],
            ['표시·광고에 관한 기록', '6개월 (전자상거래법 시행령 제6조)'],
            ['세금 관련 장부와 증빙 서류', '5년 (국세기본법 제85조의3)'],
            ["배차 화면에 초대한 기사와 협력 회사 담당자의 이름, 이메일, 계정 번호(같은 분인지 알아보려고 바꾼 값 포함), 회사 이름, 이 정보의 처리에 동의한 때", "초대를 끝낼 때까지 (1년 동안 들어오지 않으면 지웁니다. 카카오톡 링크로 받기로 한 분은 이름, 이메일, 회사 이름, 계정 번호를 바꾼 값을 그렇게 고른 때부터 1년 동안 두고, 앞서 동의했다면 계정 번호와 동의한 때는 고른 때 바로 지웁니다)"],
            ["배차 화면에 로그인한 표시(로그인한 브라우저를 알아보는 값)", "30일까지 쓸 수 있고 배차 화면을 계속 쓰면 다시 30일로 늘어납니다. 로그아웃하거나 카카오톡 링크로 받기로 하거나 초대가 끝나면 지웁니다"],
            ["배차 화면에서 켠 알림을 받을 주소와 브라우저 정보", "알림을 끄거나 로그아웃할 때까지 (초대가 끝나거나 카카오톡 링크로 받기로 하면 함께 지웁니다. 더는 쓰지 않는 주소와 로그인이 끝난 휴대폰에는 알림을 보내지 않고, 다음 알림을 보낼 때 지웁니다)"],
            ["'회사' 배차의 링크 기록(기사 이름, 휴대폰 번호를 바꾼 값, 답한 때. 수락한 때는 아래의 금액 기록에도 남습니다)", "여행이 끝난 뒤 7일 (여행의 마지막 날을 알 수 없으면 여행 첫날부터 최대 30일)"],
            ["배차 링크에서 안내를 보고 수락한 기사의 휴대폰 번호(배차 기록에 둔 것)", "늦어도 마지막 운행일의 다음 날까지 (예약이 취소되거나 배차가 다른 기사에게 넘어가면 하루 안에 지웁니다. 손님께 이미 보낸 메일은 제6조와 제7조)"],
            ["'회사'가 등록해 둔 기사의 이름, 차, 휴대폰 번호, 카카오톡 아이디, 텔레그램 번호(등록 명단에 둔 것)", "등록을 끝낼 때까지"],
            ["'회사' 배차를 수락한 기사의 이름, 예약 번호, 운행 날짜, 받기로 한 금액, 수락한 때와 배차가 다른 기사에게 넘어간 때", "운행한 해(여러 날이면 마지막 날의 해)의 세금 신고 기한부터 5년 (국세기본법 제85조의3)"],
            ["협력 회사가 올린 배차의 타는 곳과 내리는 곳", "운행한 날이 지난 뒤 7일 (그 회사의 초대가 끝나면 아래 줄과 같습니다)"],
            ["협력 회사가 올린 배차의 나머지 기록(회사 이름, 기사 이름, 휴대폰 번호를 바꾼 값, 날짜, 지역, 금액, 연 때, 답한 때, 운행 상황 단추를 누른 때)", "운행한 날이 지난 뒤 30일 (그 회사의 초대가 끝나면 바로 지우고, 확정된 운행은 기사가 끝났다고 누르면 바로 지우고, 누르지 않으면 운행 날이 끝나는 때와 출발하고 12시간이 지난 때 중 늦은 때에 지웁니다)"],
            ["회사 메일 받은편지함(문의함)으로 받은 문의와 그 한국어 번역, '회사'가 자동으로 보낸 답장", '처리를 마친 뒤 30일 (분쟁 증거로 남긴 문의는 소비자 불만 또는 분쟁 처리 기록과 같은 기간). 나갔는지 확인되지 않은 자동 답장은 만든 날부터 7일'],
            ["WhatsApp 상담 글(손님이 보낸 글과 그 한국어 번역, '회사'가 보낸 답장)", '상담 처리를 마친 뒤 30일 (분쟁 증거로 남긴 상담은 소비자 불만 또는 분쟁 처리 기록과 같은 기간). 보내지 않은 답장 초안은 만든 날부터 7일'],
            ['WhatsApp 상담 진행 기록(전화번호 또는 사용자 번호, 상담 중·끝남 상태, 시작·끝 시각)과 상담 글을 받지 않기로 한 번호(사용자 번호 포함)의 기록(글 내용은 들어 있지 않음)', '자동으로 지우는 기간이 없습니다. 온 글이 상담 중에 온 것인지 알아보고 손님이 끝내신 상담이 다시 열리지 않게 하는 데 필요해 남겨 두며, 삭제를 요구하시면(제8조) 지웁니다. 받지 않기로 한 번호의 기록은 그 설정을 풀 때까지 남습니다'],
            ['사이트 견적 문의 양식으로 보낸 문의와 접수 확인에 함께 보낸 자동 답', '처리를 마친 뒤 30일'],
            ['사이트 채팅 대화(AI 상담 포함)', '마지막 대화 후 1개월'],
            ['후기·커뮤니티 글(내용과 사진)', '회원 탈퇴할 때까지'],
            ['협력사 포털 예약(인플루언서 이름, 직원 이메일, 날짜·경로)', '운행이 끝난 뒤 1개월 (예약 변경 요청 기록은 변경을 마친 뒤 1개월)'],
            ['렌터카 회사·기사에게 제공한 정보(제7조)', '운행이 끝난 뒤 1개월'],
            ["'회사' 서버에 남는 오류 기록과 AI 일정 수정 요청 기록(손님이 쓴 글 포함)", '기록한 날부터 1개월'],
            ["'회사' 서버에 남는 요청 횟수 제한·자동 답장 중복 확인 기록(IP 주소·이메일 주소를 바꾼 값, 회원 번호 등 이용자를 구분하는 값)", '마지막으로 기록된 날부터 1~2일'],
            ['업체에 남는 자동 수집 기록(접속 기록·오류 기록·방문 통계)', '각 업체의 방침과 설정에 따른 기간(제6조)'],
          ],
        },
      },
      {
        title: '제4조 (개인정보의 파기 절차 및 방법)',
        body: "'회사'는 개인정보 보유 기간이 끝나거나 처리 목적을 이루어 개인정보가 필요 없게 되면 지체 없이 그 개인정보를 파기합니다.",
        list: [
          '파기 절차: 제3조 표의 기간이 지난 개인정보를 골라 지체 없이 지웁니다.',
          '법령에 따른 보존: 제3조 표에서 법령에 따라 보관하는 정보(계약·결제 기록, 불만·분쟁 처리 기록, 표시·광고 기록, 세금 장부)는 다른 개인정보와 분리하여 그 표에 적은 기간 동안만 보관한 뒤 파기합니다.',
          "파기 방법: 전자 파일은 되살릴 수 없는 방법으로 지웁니다(백업과 손님이 올린 파일은 아래 항목의 7일이 지난 뒤). '회사'는 개인정보를 종이로 보관하지 않습니다.",
          "백업: 장애가 나면 되살리기 위해 데이터베이스 전체를 매일 백업하고, 백업마다 7일 동안 보관합니다. 이 방침에 따라 지운 정보도 그 백업이 지워질 때까지(최대 7일) 백업 안에 남을 수 있습니다. 백업은 장애 복구에만 쓰며, 백업을 되살려야 하면 보관 기간이 끝났거나 정보주체가 삭제를 요구해(제8조) 이미 지운 정보는 다시 지웁니다. 손님이 올린 파일(무료 AI 일정 신청의 영수증 파일, 후기 사진, 커뮤니티 글의 사진)도 지운 날부터 7일 동안은 되살릴 수 있는 상태로 남고, 그 뒤에는 되살릴 수 없게 됩니다. 지운 파일은 실수나 장애로 지워진 파일을 되찾을 때에만 되살리며, 보관 기간이 끝났거나 정보주체가 삭제를 요구해(제8조) 지운 파일은 되살리지 않습니다.",
        ],
      },
      {
        title: '제5조 (개인정보 처리업무의 위탁)',
        body: "'회사'는 원활한 서비스 제공을 위해 아래와 같이 개인정보 처리업무를 위탁하고 있습니다. 위탁 업무의 내용이나 수탁자가 바뀌면 이 개인정보처리방침을 통해 알리겠습니다.",
        list: [
          'Google LLC: 회원 로그인, 예약·일정 정보와 후기 사진 저장, 예약 안내 메일 발송, 예약 관리 장부와 이용 동향 통계(구글 시트), AI 여행 일정 작성·수정, 번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글), 상담, 협력사 포털 일정 글 읽기, WhatsApp 상담 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 손님이 붙여 넣은 링크·가게 이름에서 장소 찾기(Claude를 쓸 수 없을 때 Gemini), 방문 통계(동의한 경우), 배차 화면 로그인과 배차 기록 저장, 크롬 등에서 받는 배차 알림 전달',
          'Anthropic PBC: AI 여행 일정 작성·수정, 번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글), 상담, 협력사 포털 일정 글 읽기, WhatsApp 상담 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 손님이 붙여 넣은 링크·가게 이름에서 장소 찾기(Claude, 먼저 사용)',
          'Vercel Inc.: 웹사이트와 서버 운영, 쿠키를 쓰지 않는 방문 수 세기',
          'PayPal Pte. Ltd.: 결제 처리 및 환불',
          'Inngest Inc.: AI 여행 일정 작성 후 마무리 작업 처리',
          'Functional Software, Inc.(Sentry): 서비스 오류 확인',
          "Telegram Messenger Inc.: '회사' 운영자에게 예약·배차·결제·문의·커뮤니티 글 검토 알림 전달, 사이트 채팅 상담 중계, 렌터카 회사·기사에게 배차 요청 전달",
          "Discord Inc.: '회사' 운영자에게 예약·배차·결제·문의 알림 전달(이름·연락처·이메일·주소·요청사항은 보내지 않음)",
          "Apple Inc.: 아이폰·아이패드와 사파리에서 받는 배차 알림 전달",
          'WhatsApp LLC(Meta 계열): WhatsApp 상담 글 받기와 답장 보내기(WhatsApp Business 플랫폼)',
          'PostHog Inc.: 방문 통계(동의한 경우)',
          'Plus Five Five, Inc.(Resend): 예약 안내 메일 등 자동 메일 발송',
          "Namecheap, Inc.: '회사' 도메인 메일 주소(@cocotripkr.com)로 온 메일을 '회사' Gmail로 전달",
        ],
        footer: '길찾기·지도: 네이버 클라우드·TMAP·ODsay에는 길을 찾는 데 필요한 주소·좌표만 보내고, 이름·연락처는 보내지 않습니다. 네이버 지도는 손님의 브라우저가 네이버에서 직접 불러오므로, 그때 네이버는 접속 IP·브라우저 정보·보고 있는 화면 주소를 받습니다. 투어·여행 일정·여행 플래너·공유한 경로·협력사 포털 화면에 나오는 지도의 바탕 그림(지도 조각)은 손님의 브라우저가 CARTO에서 직접 불러오고, 이 지도들을 새 바탕 그림으로 바꾼 뒤에는 OpenFreeMap에서 불러옵니다. 그때 CARTO나 OpenFreeMap은 접속 IP·브라우저 정보·보고 있는 지도 범위를 받고, 이름·연락처는 받지 않습니다. OpenFreeMap 요청은 Cloudflare(미국)를 거칠 수 있습니다. 이 업체들은 제6조에 적었습니다. 구글 지갑: 예약 확인 메일의 구글 지갑 버튼을 누르면 손님의 브라우저가 카드 정보를 구글에 보냅니다. 구글은 이 정보를 자기 서비스에도 쓰므로 위탁이 아니며, 제6조·제7조에 따릅니다. 꼭 갈 곳: 손님이 붙여 넣은 링크를 읽으려고 \'회사\' 서버가 틱톡·유튜브·구글 지도·인스타그램(Meta)의 공개 링크 미리보기 주소에 요청할 수 있고, 찾은 장소 이름으로 네이버에서 검색합니다. 이름·연락처는 보내지 않으며, 붙여 넣은 링크와 글은 저장하지 않습니다. 손님이 넣은 장소만 일정과 함께 저장합니다. 배차 화면: 기사가 배차 화면에서 카카오맵이나 네이버 지도 단추를 누르면, 화면에 보이는 그 장소의 글이 기사의 브라우저에서 카카오나 네이버로 바로 갑니다. 누르지 않으면 가지 않으며, 이름과 연락처는 넣지 않습니다. 엣지나 파이어폭스 같은 다른 브라우저에서 배차 알림을 켜면 알림이 그 브라우저 회사의 서버를 거칩니다.',
      },
      {
        title: '제6조 (개인정보의 국외 이전)',
        body: "'회사'는 서비스 제공을 위해 아래와 같이 개인정보를 국외로 이전합니다. 계약 이행에 필요한 이전은 「개인정보 보호법」 제28조의8 제1항 제3호 가목에 따라 이 처리방침에 공개하여 하고, 방문 통계(Google Analytics·PostHog)는 쿠키 안내에서 동의하신 경우에만 이전하고, 구글 지갑 카드는 손님이 예약 확인 메일의 버튼을 누를 때에만 이전합니다. 쿠키를 쓰지 않는 방문 수 세기(Vercel)는 웹사이트 운영을 맡긴 업체가 함께 하며, 쿠키 안내를 닫거나 설정에서 허용하지 않으시면 그 뒤로는 이전하지 않고, 기기 시간대가 유럽이면 동의하신 뒤에만 이전합니다.",
        table: {
          head: ['이전받는 자(연락처)', '이전되는 나라', '이전 시기·방법', '이전 항목', '이용 목적', '보유·이용 기간'],
          rows: [
            ['Google LLC (googlekrsupport@google.com)', '미국', '서비스를 이용할 때 네트워크로 전송', '제1조의 개인정보 전부', '로그인, 정보 저장, 메일 발송, 예약 관리 장부와 이용 동향 통계(구글 시트), 방문 통계(동의한 경우), 배차 화면 로그인과 배차 기록 저장, 크롬 등에서 받는 배차 알림 전달(알림을 받을 주소, 보낸 때, 암호로 바꾼 알림 글)', '제3조의 기간(데이터베이스 백업과 손님이 올린 파일 중 지운 것은 제4조에 따라 최대 7일 더 남음)'],
            ['Anthropic PBC (privacy@anthropic.com)', '미국', 'AI 기능을 쓸 때 네트워크로 전송', '이름, 여행 정보(날짜·도시·인원·숙소 주소·항공편 시각·식이 조건·요청사항), AI 상담 대화, 번역할 문의 내용, 후기와 커뮤니티 글, 협력사 포털 일정 글, 분류하거나 자동으로 답하거나 답장 초안을 쓰거나 한국어로 번역하는 문의·메일(보낸 사람 이름·이메일 주소, 제목, 내용. 고객 지원 문의와 그 메모 포함), 자동으로 답하거나 답장 초안을 쓰거나 한국어로 번역하는 WhatsApp 상담 글(손님이 보낸 글과 같은 상담의 앞선 글·답장), 손님이 붙여 넣은 링크·글(영상 제목·설명·캡션)과 적은 가게 이름','AI 여행 일정 작성·수정, 번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글), 상담, 협력사 포털 일정 글 읽기, WhatsApp 상담 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 손님이 붙여 넣은 링크·가게 이름에서 장소 찾기(Claude, 먼저 사용). 손님 정보를 AI 학습에 쓰지 않습니다.', '처리 후 업체 방침에 따른 기간'],
            ['Google LLC — Gemini (googlekrsupport@google.com)', '미국', 'Claude를 쓸 수 없을 때 네트워크로 전송', 'Claude와 같은 항목', 'AI 여행 일정 작성·수정, 번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글), 상담, 협력사 포털 일정 글 읽기, WhatsApp 상담 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 손님이 붙여 넣은 링크·가게 이름에서 장소 찾기(유료 연결). 손님 정보를 AI 학습에 쓰지 않습니다.', '처리 후 업체 방침에 따른 기간'],
            ['Google LLC — 구글 지갑 (googlekrsupport@google.com)', '미국 (구글은 세계 여러 나라의 서버에서 처리한다고만 밝힘)', "손님이 예약 확인 메일의 'Add to Google Wallet' 버튼을 누를 때 손님의 브라우저에서 네트워크로 전송('회사' 서버가 구글 지갑으로 따로 보내지는 않음)", '이름, 예약 번호, 상품명, 인원, 여행 날짜, 픽업·출발 시각(고른 경우), 추정가 정산 안내(추정가로 결제한 예약만), 예약 번호나 PayPal 주문 번호로 만든 QR 코드와 카드 식별 번호', '모바일 예약 확인 카드를 손님의 구글 지갑에 저장하고 보여 줌. 구글은 Google Wallet API 이용약관에 따라 받은 정보를 자기 서비스 제공·개선에도 쓸 수 있습니다.', '업체 방침에 따른 기간'],
            ['Vercel Inc. (privacy@vercel.com)', '미국 (서버: 워싱턴 D.C.)', '서비스를 이용할 때 네트워크로 전송', '서비스 이용 중 주고받는 개인정보, 접속 기록(IP 주소 등), 방문 수 세기 항목(제10조)', '웹사이트와 서버 운영, 쿠키를 쓰지 않는 방문 수 세기', '처리 후 업체 방침에 따른 기간'],
            ['PayPal Pte. Ltd. (국내대리인: PayPal Korea Services LLC, 서울 강남구 영동대로 511 트레이드타워 27·30층, 02-737-5775, skrprivacy@paypal.com)', '싱가포르', '결제·환불할 때 네트워크로 전송', '결제 금액, 주문 내용(상품·날짜·인원), 환불 내용', '결제 처리 및 환불', '제3조의 기간(PayPal이 법에 따라 따로 보관하는 기록은 PayPal 방침에 따름)'],
            ['Inngest Inc. (600 California St, Suite 1200, San Francisco, CA 94109, USA · hello@inngest.com)', '미국', 'AI 여행 일정을 만든 뒤 네트워크로 전송', '이름, 이메일, 회원 번호, 여행 정보(날짜·도시·인원·숙소 주소·도착·출발 공항·항공편 시각·식이 조건·여행 취향·요청사항), 꼭 갈 곳으로 넣은 장소(이름·주소·지도 위치), AI가 만든 여행 일정, PayPal 주문 번호, 쿠폰 코드', 'AI 여행 일정 작성 후 마무리 작업', '처리 후 업체 방침에 따른 기간'],
            ['Functional Software, Inc.(Sentry) (compliance@sentry.io)', '독일(프랑크푸르트)에 저장 · 회사는 미국', '오류가 날 때 네트워크로 전송', '오류 내용, 오류가 난 화면 주소, 기기·브라우저 정보, 접속 IP 정보, 일부 오류 기록의 회원 번호·계정 이메일', '서비스 오류 확인', '업체 방침에 따른 기간'],
            ['Telegram Messenger Inc. (EU 대리인 EDPO 문의 양식: edpo.com/telegram-gdpr-data-request)', '처리방침에 나라를 밝히지 않음', '알림·채팅이 생길 때 네트워크로 전송', '성명, 이메일, 전화번호, WhatsApp 아이디, 예약 번호와 내용(상품·날짜·인원·차종), 픽업·하차 장소, 항공편명·터미널·짐 개수, 메모·요청사항, 결제 금액·쿠폰·PayPal 거래 번호, 견적 문의 내용(원문과 번역), 사이트 채팅 대화, 협력사 포털 예약(예약자 이메일·날짜·경로), 검토가 필요한 커뮤니티 글의 제목·작성자 이메일', "'회사' 운영자에게 예약·배차·결제·문의·커뮤니티 글 검토 알림 전달, 사이트 채팅 상담 중계, 렌터카 회사·기사에게 배차 요청 전달", '제3조의 기간'],
            ['Discord Inc. (privacy@discord.com)', '미국', '알림이 생길 때 네트워크로 전송', '예약 번호, PayPal 주문 번호, 상품, 이용 날짜·시각, 인원, 차종, 결제·환불 금액, 예약·결제 처리 상태', "'회사' 운영자에게 예약·배차·결제·문의 알림 전달", '제3조의 기간'],
            ["Apple Inc. (apple.com/legal/privacy/contact)", "미국", "기사나 협력 회사 담당자가 아이폰·아이패드나 사파리에서 배차 알림을 켠 뒤, 알림을 보낼 때 네트워크로 전송", "알림을 받을 주소, 보낸 때, 암호로 바꾼 알림 글(Apple은 읽을 수 없습니다)", "배차 알림 전달", "업체 방침에 따른 기간"],
            ['WhatsApp LLC (Meta 계열) (개인정보 문의: whatsapp.com/legal/privacy-policy)', '미국', "손님이 WhatsApp 상담 글을 보낼 때와 '회사'가 답장을 보낼 때 WhatsApp(Meta) 서버를 거쳐 네트워크로 전송", 'WhatsApp 전화번호 또는 사용자 번호, 상담 글과 답장 내용, 보낸 시각', 'WhatsApp 상담 글 받기와 답장 보내기(WhatsApp Business 플랫폼)', '처리 후 업체 방침에 따른 기간'],
            ['PostHog Inc. (privacy@posthog.com)', '미국', '쿠키 안내에서 동의하신 뒤 방문할 때 네트워크로 전송', '방문한 화면, 누른 단추와 진행 단계, 기기·브라우저 정보, 쿠키 아이디, 접속 IP 정보', '방문 통계', '업체 방침에 따른 기간'],
            ['CartoDB Inc. — CARTO (legal@carto.com)', '미국', "투어·여행 일정·여행 플래너·공유한 경로·협력사 포털 화면의 지도가 보일 때 손님의 브라우저에서 네트워크로 전송('회사' 서버가 따로 보내지는 않음)", '접속 IP 주소, 브라우저 정보, 보고 있는 지도 범위', '지도 바탕 그림(지도 조각) 표시', 'CARTO가 IP 주소 끝부분을 지운 뒤 30일 동안 보관'],
            ['Hyperknot Software Kft. — OpenFreeMap (info@openfreemap.org)', '서버 나라를 밝히지 않음(회사는 헝가리) · 요청이 Cloudflare, Inc.(미국)를 거칠 수 있음', "같은 지도를 OpenFreeMap으로 바꾼 뒤, 그 지도가 보일 때 손님의 브라우저에서 네트워크로 전송('회사' 서버가 따로 보내지는 않음)", '접속 IP 주소, 브라우저 정보, 보고 있는 지도 범위', '같은 지도의 새 바탕 그림(지도 조각) 표시', '업체가 정한 기간(이용 약관에 기간을 밝히지 않음)'],
            ['Plus Five Five, Inc. — Resend (support@resend.com)', '미국', '메일을 보낼 때 네트워크로 전송', '받는 사람 이메일 주소, 메일 내용(이름, 전화번호, 예약 번호·결제 거래 번호·상품·날짜·인원·타는 곳·내리는 곳·차량·기사의 이름과 휴대폰 번호·결제 금액, 항공편 번호·터미널·짐 개수(공항 예약), 손님이 적은 요청 메모, 여행 일정, 바우처 파일, 예약 관리·구글 지갑 링크, 변경·취소·환불 안내, 정산 내역, 문의 답장 등)', '예약 안내 메일 등 자동 메일 발송', '업체가 발송 기록을 30일 보관(무료 요금 기준, 그 밖은 업체 방침에 따른 기간)'],
            ['Namecheap, Inc. — 메일 전달 (dpo@namecheap.com)', '미국', "손님이 '회사' 도메인 메일 주소(@cocotripkr.com)로 메일을 보낼 때 네트워크로 전송", '보낸 사람 이메일 주소와 이름(메일에 적힌 경우), 메일 내용과 첨부 파일', "'회사' 도메인 주소로 온 메일을 '회사' Gmail로 전달", 'Namecheap 처리방침에 따른 기간(무료 메일 전달의 보관 기간은 따로 밝히지 않음)'],
          ],
        },
        contacts: [
          { label: '이전 거부 방법 및 효과', value: "제11조의 보호책임자에게 이메일로 국외 이전을 거부할 수 있습니다. 다만 위 업체들은 로그인·예약·결제·일정 작성·지도 표시에 꼭 필요하여, 거부하시면 해당 서비스를 이용하실 수 없습니다. 구글 지갑은 메일의 버튼을 누르지 않으면 이전되지 않고, 누르지 않아도 서비스 이용에 제한이 없습니다. WhatsApp 상담은 WhatsApp으로 글을 보내지 않으면 이전되지 않습니다. 상담 시작 글 없이 보낸 글도 WhatsApp(Meta) 서버를 거쳐 '회사' 서버에 닿지만, 시작 단추를 누르시거나 바로 받아 답하는 경우(제1조)를 빼고는 저장하지 않습니다. 이메일로도 문의하실 수 있습니다. 방문 통계(Google Analytics·PostHog)는 '쿠키·분석 설정'에서 언제든 거부할 수 있으며, 거부해도 서비스 이용에 제한이 없습니다. 쿠키를 쓰지 않는 방문 수 세기도 같은 설정에서 거부할 수 있습니다. '회사' 도메인 메일 주소(@cocotripkr.com)로 메일을 보내지 않으면 Namecheap으로 이전되지 않습니다. '회사' Gmail 주소(cocotripkr@gmail.com)로 보내시면 되고, 서비스 이용에 제한이 없습니다. 배차 알림은 배차 화면에서 알림을 켜지 않으면 이전되지 않고, 켜지 않아도 배차를 받는 데 제한이 없습니다." },
        ],
        footer: "연락용 메신저: '회사'는 손님이 고른 메신저로 연락드립니다. 대화는 그 메신저 회사의 서버에 남고, 그 회사의 개인정보처리방침이 적용됩니다.",
        footerList: [
          'WhatsApp: WhatsApp LLC(Meta 계열, 미국)',
          '카카오톡: 주식회사 카카오(Kakao Corp., 대한민국)',
          'LINE: LY Corporation(일본)',
          'WeChat: WeChat International Pte. Ltd.(Tencent 계열, 싱가포르). 중국 본토의 Weixin: Shenzhen Tencent Computer Systems Company Limited(중국)',
        ],
      },
      {
        title: '제7조 (개인정보의 제3자 제공)',
        body: "'회사'는 정보주체가 동의한 경우나 법률에 특별한 규정이 있는 경우 등에만 개인정보를 제3자에게 제공합니다. 차량을 예약할 때 동의를 받아 아래와 같이 제공합니다.",
        list: [
          '제공받는 자: 배차 요청을 받은 렌터카 회사와 그 회사 기사. 배차 요청은 한 곳 또는 여러 렌터카 회사에 보낼 수 있고, 수락한 회사가 그 예약을 맡습니다. 배정된 회사 이름은 문의하시면 알려 드립니다.',
          '제공 목적: 픽업·이동 등 예약한 차량 서비스 제공',
          '제공 항목: 예약 번호, 상품, 차종, 이용 날짜와 시각, 인원, 픽업·하차 장소, (공항 이동 시) 항공편명·터미널·짐 개수, (기사가 이름 피켓을 드는 경우) 예약을 맡은 기사에게만 피켓에 적을 이름, (\'회사\'가 운행에 필요하다고 본 경우) 배차를 수락한 기사에게만 손님 이름과 연락처(전화번호, 메신저 아이디), 요청사항',
          '보유 및 이용 기간: 운행이 끝난 뒤 1개월. 배차 요청은 카카오톡 같은 메신저로 전달하며, 받은 회사와 기사에게 운행이 끝난 뒤 1개월 안에 예약 정보를 지워 달라고 요청합니다. 대화는 그 메신저 회사의 서버에도 남을 수 있습니다. 초대받은 기사에게는 \'회사\'의 배차 화면으로도 전달합니다. 기사가 수락하기 전에는 날짜와 시각, 인원, 지역 이름만 보이고, 공연 전용 밴은 공연장 이름도 보입니다. 그 밖의 정확한 장소와 손님 연락처는 배차를 수락한 기사에게만 보입니다.',
          '동의를 거부할 수 있으나, 거부하면 차량 예약을 이용할 수 없습니다.',
          "기사의 연락처: 제1조에 따라 휴대폰 번호를 저장한 기사가 배차를 수락하면, '회사'는 떠나기 전날 저녁부터 픽업 전까지 그 기사의 이름, 휴대폰 번호, 차를 그 운행을 예약한 손님께 메일로 알려 드릴 수 있습니다. 손님이 만날 기사와 연락할 수 있게 하기 위해서입니다. 이 메일은 손님이 지울 때까지 손님의 메일함에 남습니다. 원하지 않는 기사는 배차를 수락하지 않을 수 있습니다.",
        ],
        footer: "구글 지갑 카드: 손님이 예약 확인 메일의 'Add to Google Wallet' 버튼을 누르는 경우에만 Google LLC(미국)에 제공합니다. 구글은 이 정보를 자기 서비스 제공·개선에도 쓸 수 있어 위탁이 아닌 제공이며, 제공 항목·목적·기간은 제6조 표의 구글 지갑 줄과 같습니다. 누르지 않아도 서비스 이용에 제한이 없습니다.",
      },
      {
        title: '제8조 (정보주체의 권리·의무 및 행사 방법)',
        body: "정보주체는 '회사'에 대해 언제든지 개인정보 열람·정정·삭제·처리정지를 요구하거나 동의를 철회할 수 있습니다.",
        list: [
          "열람 요구: '회사'가 가진 본인의 개인정보와 그 처리 내용을 볼 수 있습니다.",
          '정정·삭제 요구: 잘못된 개인정보를 고치거나 개인정보를 지우도록 요구할 수 있습니다. 다만 다른 법령에서 보존하도록 정한 개인정보는 삭제를 요구할 수 없습니다.',
          "처리정지 요구 및 동의 철회: 개인정보 처리를 멈추거나 동의를 거두도록 요구할 수 있습니다. 다만 법령에서 정한 경우에는 '회사'가 요구를 거절할 수 있으며, 이때 그 이유를 알려 드립니다.",
        ],
        footer: '권리는 다음과 같이 행사하실 수 있습니다:',
        footerList: [
          "제11조의 개인정보 보호책임자에게 이메일(cocotripkr@gmail.com)로 요청하시면 '회사'는 10일 이내에 조치하고 결과를 알려 드립니다.",
          '법정대리인이나 위임을 받은 사람 등 대리인을 통해서도 요청할 수 있으며, 이 경우 위임장을 함께 보내 주셔야 합니다.',
          "'회사'는 요청한 사람이 본인이거나 정당한 대리인인지 확인합니다.",
          '정보주체는 자신의 개인정보를 정확하게 입력해야 하며 다른 사람의 개인정보를 입력해서는 안 됩니다. 함께 여행하는 분의 정보를 입력할 때는 먼저 그분의 동의를 받아 주십시오.',
        ],
      },
      {
        title: '제9조 (개인정보의 안전성 확보 조치)',
        body: "'회사'는 개인정보를 안전하게 처리하기 위해 다음과 같은 조치를 하고 있습니다.",
        list: [
          '관리적 조치: 개인정보 내부관리계획을 세워 시행하고, 1년에 1번 이상 점검합니다. 손님 개인정보를 다루는 사람은 대표 1명입니다. 여행 일정을 만들 때는 AI(Claude, 쓸 수 없을 때 Gemini)에 정보를 넘기며, 이 업체들은 손님 정보를 AI 학습에 쓰지 않습니다(제6조).',
          '기술적 조치: 웹사이트와 서버 사이의 모든 통신을 암호화(HTTPS)하고, 회원은 본인 정보에만 접근할 수 있도록 데이터베이스 접근 권한을 제한하며, 관리자 기능은 지정된 계정만 쓸 수 있습니다. 관리자 화면 로그인에 쓰는 구글 계정에는 2단계 인증을 켜 두었습니다.',
          "결제 정보·비밀번호 미보관: 카드 번호 등 결제 수단 정보는 PayPal이 직접 처리하고 로그인은 Google·LINE·전화번호 인증으로 하므로, '회사'는 이 정보와 비밀번호를 보관하지 않습니다.",
          "물리적 조치: 개인정보는 주로 출입을 통제하고 저장된 정보를 암호화하는 수탁자(Google)의 데이터센터에 보관합니다. '회사'는 개인정보를 종이로 보관하지 않습니다.",
        ],
      },
      {
        title: '제10조 (쿠키 등 개인정보 자동 수집 장치의 설치·운영 및 거부)',
        body: "'회사'는 서비스 이용에 필요한 정보를 기억하고 방문 통계를 내기 위해 쿠키와 브라우저 저장소를 사용합니다. 쿠키는 웹사이트가 이용자의 브라우저에 보내 기기에 저장되는 작은 정보입니다.",
        list: [
          '꼭 필요한 저장: 로그인 상태, 작성 중인 여행 일정과 장바구니, 언어와 쿠키 설정을 기억합니다. 서비스 이용에 꼭 필요하므로 쿠키 설정과 관계없이 사용합니다. 배차 화면에 동의하고 로그인하면 그 브라우저를 알아보는 쿠키를 30일 동안 두며(배차 화면을 계속 쓰면 다시 30일로 늘어납니다), 로그아웃하면 지웁니다. 배차 링크로 답한 기사의 휴대폰에는 다음에 번호를 다시 적지 않도록 본인 이름과 번호, 수락한 휴대폰을 알아보는 값을 적어 둡니다. 번호는 30일 동안 쓰지 않으면 다음에 화면을 열 때 지워지며, \'회사\'는 제1조에 적은 경우에만 번호 그대로를 저장합니다.',
          "방문 통계(Google Analytics·PostHog): 방문한 화면, 유입 경로, 누른 단추와 진행 단계, 기기·브라우저 정보를 모아 서비스 개선에 씁니다. 쿠키 안내에서 '동의'를 누른 경우에만 사용합니다.",
          "방문 수 세기(Vercel Web Analytics): 방문한 시각과 화면, 들어온 곳(다른 사이트 주소, 홍보 링크 이름), 나라·지역·도시, 기기 종류, 운영체제·브라우저의 종류와 버전, 문의·견적·예약 단추를 누른 일(누른 화면과 자리)을 셉니다. 쿠키를 쓰지 않고 기기에 아무것도 저장하지 않습니다. 방문은 접속 정보로 만든 값으로 구별하며, 업체가 이 방문 구별 정보를 24시간 뒤 자동으로 버립니다. 이름, 연락처, 예약 내용, 일정 번호는 보내지 않습니다. 쿠키 안내를 닫거나 설정에서 허용하지 않으시면 그 뒤로는 세지 않고, 기기 시간대가 유럽이면 동의하신 뒤에만 셉니다.",
        ],
        footer: '거부 방법:',
        footerList: [
          "이 페이지 위쪽의 '쿠키·분석 설정'에서 방문 통계와 방문 수 세기를 언제든 허용하거나 거부하고, 동의를 철회할 수 있습니다.",
          '웹 브라우저 설정에서 쿠키 저장을 거부하거나 저장된 쿠키를 지울 수 있습니다. 다만 꼭 필요한 저장까지 막으면 로그인 등 일부 기능을 쓰지 못할 수 있습니다.',
        ],
        seeAlso: { text: '방문 통계를 하는 업체와 그 나라는 제6조(개인정보의 국외 이전)에서 볼 수 있습니다.', href: '#article-6' },
      },
      {
        title: '제11조 (개인정보 보호책임자)',
        body: "'회사'는 고객의 개인정보를 보호하고 개인정보와 관련한 불만을 처리하기 위하여 아래와 같이 관련 부서 및 개인정보보호 책임자를 지정하고 있습니다.",
        contacts: [
          { label: '보호책임자', value: '김혜미' },
          { label: '이메일', value: 'cocotripkr@gmail.com' },
        ],
        footer: '기타 개인정보 침해에 대한 상담이나 신고가 필요하신 경우 아래 기관에 문의하시기 바랍니다:',
        footerList: [
          '개인정보 침해신고센터 (privacy.kisa.or.kr / 118)',
          '대검찰청 사이버수사과 (www.spo.go.kr / 1301)',
          '경찰청 사이버안전국 (cyberbureau.police.go.kr / 182)',
        ],
      },
      {
        title: '제12조 (개인정보처리방침의 변경)',
        body: `이 개인정보처리방침은 ${DATE.ko}부터 적용됩니다. 내용이 바뀌면 시행 7일 전부터 이 화면에 미리 알리고, 이전 판도 이 화면에서 볼 수 있게 두겠습니다.`,
        list: [
          `${DATE.ko}: 초대받은 기사와 협력 회사가 쓰는 배차 화면을 새로 열면서 제1조, 제2조, 제3조, 제5조, 제6조, 제7조, 제10조에 그 화면에서 받는 정보, 쓰는 까닭, 보관 기간, 알림을 전달하는 업체(Google, Apple)를 더했습니다. 제3조에 배차 링크로 답한 기사의 기록과 기사가 받기로 한 금액 기록의 보관 기간을 적었습니다. 제7조에 배차를 수락한 기사에게 손님 이름과 연락처를 제공하는 경우가 있다는 것과, 수락하기 전에 기사에게 보이는 것을 적었습니다. 손님의 예약에서 새로 받는 정보는 없습니다. 제1·2·3·6·7·10조: 떠나기 전날 저녁부터 손님께 기사의 이름, 휴대폰 번호, 차를 메일로 알려 드리는 일과, 기사의 번호를 그대로 저장하는 경우와 지우는 때를 더했습니다. 제1·3·5·6조: 메일과 홈페이지 견적 문의의 질문에 AI가 '회사'가 미리 정해 둔 안내를 골라 자동으로 답하는 일과 그 메일의 한국어 번역을 더했습니다. 이 일로 정보를 받는 업체는 늘지 않습니다. 제5조, 제6조: AI로 번역하는 글에 후기를 더했습니다. '회사' 운영자가 한국어로 읽기 위해서입니다. 제1조, 제3조, 제6조: 이 날부터는 WhatsApp 상담에 시작 글 없이 보내신 글을 시작 단추를 누르시기 전에도 바로 받아 저장하고, AI가 읽고 답할 수 있다는 것을 더했습니다.`,
          `${formatPolicyDate('2026-12-27', 'ko')}: 제5·6조에 '회사' 운영자에게 예약·배차·결제·문의 알림을 전달하는 Discord Inc.를 새로 넣었습니다(이름·연락처·이메일·주소·요청사항은 보내지 않음). 제7조에서 배차 요청을 한 곳 또는 여러 렌터카 회사에 보낼 수 있다고 고치고, 제공 항목에 차종, 이용 시각과 공항 이동 시 항공편명·터미널·짐 개수, 기사가 이름 피켓을 드는 경우 피켓에 적을 이름을 더했으며, 배차 요청은 카카오톡 같은 메신저로 전달하고 받은 회사와 기사에게 운행이 끝난 뒤 1개월 안에 예약 정보를 지워 달라고 요청한다고 적었습니다. 기사가 수락하거나 거절하면 기사의 대화창에서 예약 정보가 지워진다는 문장은 뺐고, 대화가 그 메신저 회사의 서버에도 남을 수 있다고 적었습니다. 제5·6·10조: 쿠키를 쓰지 않는 방문 수 세기(Vercel Web Analytics)를 새로 넣었습니다. 방문한 화면, 들어온 곳, 나라·지역·도시, 기기·브라우저 종류, 문의·견적·예약 단추를 누른 일을 셉니다. 쿠키 안내를 닫거나 설정에서 허용하지 않으시면 그 뒤로는 세지 않고, 기기 시간대가 유럽이면 동의하신 뒤에만 셉니다. 제6·10조: 동의하신 경우에 모으는 방문 통계 항목에 누른 단추와 진행 단계를 적었습니다. 제3조: 결제하지 않은 공연 전용 밴 주문의 호텔 이름·주소, 전화번호, 회원 이메일 줄을 새로 넣었습니다(공연 날부터 1개월. 결제가 되었는지 확인하는 중인 주문은 확인을 마칠 때까지). 제1·3·6조: WhatsApp 사용자 이름을 쓰셔서 전화번호가 전달되지 않는 분의 WhatsApp 상담에서 전화번호 대신 저장하는 WhatsApp 사용자 번호를 더했습니다. 제1·3·5·6조: WhatsApp 상담 글을 한국어로 번역하는 것과, '회사'가 미리 정해 둔 안내를 AI가 골라 자동으로 답장하는 것을 더했습니다(${formatPolicyDate('2026-12-27', 'ko')}부터 새로 시작한 상담).`,
          `${formatPolicyDate('2026-12-17', 'ko')}: 제3조에 돈을 내고 받은 AI 여행 일정의 예약에 남은 여행 준비 정보와 '회사'가 지운 AI 여행 일정의 복구용 사본의 보관 기간을, 제4조에 데이터베이스 백업과 지운 파일의 보관 기간을 더했습니다. 제6조 표의 Google LLC 줄에도 같은 내용을 적었습니다. 제5조와 제6조에 문의·메일 분류와 답장 초안 작성에 AI를 쓰는 것과 그때 넘기는 항목을 더했습니다. 제1조·제3조·제5조·제6조에 WhatsApp 상담(상담 시작 글을 보낸 뒤 24시간 동안 받는 글)의 수집 항목과 보관 기간, 글을 주고받는 업체(미국), 답장 초안에 AI를 쓰는 것을 더했습니다. 제5조와 제6조에 지도 바탕 그림을 보내는 업체(CARTO, 새 바탕 그림은 OpenFreeMap)와 그 업체가 받는 항목을 더했습니다. 제1조·제5조·제6조에 꼭 갈 곳을 찾으려고 손님이 붙여 넣은 링크와 가게 이름을 쓰는 방법을 더했습니다. 제5조와 제6조에 예약 안내 메일 등 자동 메일을 보내는 업체(Resend, 미국)와 '회사' 도메인 메일 주소로 온 메일을 전달하는 업체(Namecheap, 미국), 그리고 각 업체가 받는 항목을 더했습니다. 제6조 구글 지갑 줄의 항목에 픽업·출발 시각(고른 경우)과 추정가 정산 안내(추정가로 결제한 예약만)를 더했습니다. 제1조·제2조에 제휴 숙소 QR 카드·링크의 숙소 코드(예약·결제 기록과 함께 저장, 소개비 정산에만 씀)를 더했습니다. 제9조에 개인정보 내부관리계획과, 관리자 화면 로그인에 쓰는 구글 계정에 2단계 인증을 켜 둔 것을 더했습니다.`,
          `${formatPolicyDate('2026-11-30', 'ko')}: 개인정보 파기, 처리 위탁, 국외 이전, 제3자 제공, 정보주체의 권리, 안전성 확보 조치, 쿠키, 처리방침 변경 조항을 새로 넣고, 수집 항목·처리 목적·보관 기간을 보완했습니다. 보호책임자 조항은 제4조에서 제11조로 옮겼습니다.`,
          "이전 판: 이 화면 아래의 '이전 개인정보처리방침 보기'를 열면 볼 수 있습니다.",
        ],
      },
    ],
  },
  ja: {
    pageTitle: 'プライバシーポリシー',
    changeSummary: "招待されたドライバーと協力会社が使う配車ページを新しく開くにあたり、第1条・第2条・第3条・第5条・第6条・第7条・第10条に、そのページで受け取る情報、利用目的、保管期間、通知を配信する事業者（Google、Apple）を追加しました。第3条に、配車リンクで回答したドライバーの記録と、ドライバーが受け取ることにした金額の記録の保管期間を記載しました。第7条に、配車を承諾したドライバーにお客様のお名前と連絡先を提供する場合があることと、承諾前にドライバーに表示される内容を記載しました。お客様のご予約から新しく受け取る情報はありません。第1条・第2条・第3条・第6条・第7条・第10条：ご出発前日の夕方からお客様にドライバーの氏名、携帯電話番号、車両をメールでお知らせすることと、ドライバーの番号そのものを保存する場合と削除する時期を追加しました。第1条・第3条・第5条・第6条：メールとウェブサイトのお見積もりのお問い合わせのご質問に、AIが当社であらかじめ用意した案内を選んで自動でお答えすることと、そのメールの韓国語訳を追加しました。これにより情報を受け取る会社が増えることはありません。第5条・第6条：AIで翻訳する文章にレビューを追加しました。当社の運営者が韓国語で読むためです。第1条・第3条・第6条：この日からは、WhatsApp相談に開始メッセージなしで送られたメッセージを、開始ボタンが押される前でもすぐに受け取って保存し、AIが読んでお答えすることがあることを追加しました。",
    articles: [
      {
        title: '第1条（収集する個人情報）',
        body: "주식회사 코코트립（COCOTRIP、以下「当社」）は、円滑なカスタマーサポートおよびサービス提供のため、以下の個人情報を収集しています。",
        list: [
          '必須項目：氏名、連絡先（電話番号）、メールアドレス',
          '任意項目：メッセンジャーの種類とID（WhatsApp・カカオトーク・LINE・WeChat）、（空港送迎の場合）フライト番号・ターミナル・到着時刻・荷物の数、その他の追加リクエスト',
          '旅行プランの作成・予約時：旅行の日程と都市、人数と同行者の種類、宿泊先の住所、送迎・待ち合わせ場所、フライトの到着・出発時刻、食事制限（ハラール・ヴィーガン・ベジタリアン・アレルギー）と食の好み、旅行の好み、「必ず行く場所」に入れた場所（名前・住所・地図上の位置）、AI旅行プランの修正をリクエストする際に入力した文章',
          'ログイン時：GoogleまたはLINEアカウントの氏名・メールアドレス・プロフィール写真、電話番号でログインする場合は電話番号',
          '決済時：決済金額、PayPal取引番号、支払者の氏名・メールアドレス（カード番号などの決済手段の情報はPayPalが直接受け取り、当社は受け取りません）',
          '無料AI旅行プランのお申し込み時（航空券・ホテルをすでに予約済みの方）：メールアドレス、航空券・ホテルの予約番号、旅行の日程、領収書のファイル',
          'レビュー・コミュニティ投稿・相談・お問い合わせのご利用時：レビューの内容と写真、コミュニティ投稿（タイトル・本文・写真・表示名、投稿者のアカウントのメールアドレス）、AIチャットとサイトのチャットの会話内容、お問い合わせ内容（見積もりのお問い合わせを含む）',
          'WhatsApp相談のご利用時：WhatsAppの電話番号（WhatsAppのユーザー名をお使いで電話番号が当社に届かない場合は、代わりにWhatsAppが割り当てたユーザーID）、お客様が送ったメッセージ、送信・受信の時刻。写真・ファイル・位置情報などテキスト以外のメッセージは種類のみを残し、ファイル・写真の説明文・位置情報などの内容は保存しません',
          '提携宿泊施設のQRカードまたは宿泊施設から案内されたリンクからサイトを開いて予約した場合、または支払いを試みた場合：カードまたはリンクに含まれる宿泊施設コード。このコードにはお客様を特定できる情報は含まれません。Cookieへの同意の有無にかかわらずその予約・決済の記録と一緒に保存し、第3条の契約・決済の記録と同じ期間保管し、その宿泊施設との紹介料の精算にのみ使います。宿泊施設には、そのコードから入った予約の件数のみを伝えます。コードはお客様の端末には保存しません。',
          "配車ページのご利用時（招待されたドライバー）：氏名、Googleアカウントのメールアドレスとアカウント番号、ログインしたブラウザを識別する値、この情報の処理に同意した時刻、通知をオンにした場合は通知を受け取るアドレスとブラウザ情報、配車を承諾または辞退した時刻、運行状況のボタン（出発・到着・乗車・完了）を押した時刻、受け取ることにした金額",
          "配車を受け取るドライバー（リンクで回答するドライバーと招待されたドライバーの両方）：氏名、携帯電話番号を元に戻せない形に変換した値（本人かどうかの照合と、登録した番号が変わったかどうかの確認にのみ使い、番号そのものは次の項目の場合にのみ保存します。協力会社が招待されたドライバーに送った配車では保存しません）、協力会社の配車を最初に開いた時刻（その協力会社も見ることができます）、配車を承諾または辞退した時刻、承諾した携帯電話を識別する値、受け取ることにした金額",
          "携帯電話番号そのものを保存するドライバー：当社が送った配車リンクで、番号を保存しお客様にお知らせするという案内を見て承諾したドライバーは、その際に入力した携帯電話番号。当社が登録しているドライバーは、氏名、車両、携帯電話番号、カカオトークID、Telegramの番号",
          "配車を登録する協力会社の担当者：氏名、Googleアカウントのメールアドレスとアカウント番号、会社名、ログインしたブラウザを識別する値、この情報の処理に同意した時刻、通知をオンにした場合は通知を受け取るアドレスとブラウザ情報、登録した配車",
          '自動収集：サービス利用記録、アクセスログ、端末・ブラウザ情報、Cookie、接続IPアドレス',
        ],
        footer: 'あわせてお知らせする点：',
        footerList: [
          'センシティブ情報：食事制限（アレルギー・ハラール・ベジタリアンなど）は健康や信条がわかるセンシティブ情報として扱い、別途同意をいただいたうえで処理します。',
          '満14歳未満のお子様：満14歳未満の方は、ご自身で会員登録やご予約をすることはできません。お子様が同行するご予約は、保護者の方がお子様の情報を入力し、同意してください。',
          '協力会社ポータル：協力会社（広告代理店）のスタッフが使う予約ポータルでは、スタッフのログイン用メールアドレス、予約内容（日付・時間・出発地・目的地・経由地・空港・メモ）、同行するインフルエンサーの氏名、スタッフが貼り付けた日程文を収集します。',
          `WhatsApp相談：相談案内ページ（/whatsapp-support）で同意したうえで、相談開始メッセージ「COCOTRIP SUPPORT START」をそのまま送ると、その時から24時間の間に送られたメッセージのみを保存します。開始メッセージそのもの、開始メッセージなしで送られたメッセージ（以下に記載する場合を除く）、24時間が過ぎた後または相談が終わった後に送られたメッセージは保存しません。「STOP」または「COCOTRIP SUPPORT STOP」をそのまま送ると相談が終わります。再び相談するには、開始メッセージをもう一度送ってください。開始メッセージなしでメッセージを送られた場合、当社は開始ボタンの付いた案内を自動で送ります。そのメッセージは保存せず、ボタンに入れてお客様にお返しします。ボタンを押すと開始メッセージを送ったものとみなし、そのメッセージを相談の最初のメッセージとして改めて受け取り、保存してお答えします。すでに相談中の場合は、そのメッセージが進行中の相談に加わり、相談の終了時刻は変わりません。長い文章や写真など、ボタンに入らないものは残りませんので、ボタンを押した後にご質問をもう一度お送りください。${DATE.ja}からは、開始メッセージなしで送られたメッセージも、ボタンが押されるのを待たずに受け取り、すぐにお答えすることがあります。その場合はそのメッセージを開始メッセージとみなし、そのメッセージとその後24時間に送られたメッセージをこの項目のとおり保存し、AIが読むことがあります。また、最初の返信でこのことと止める方法をお知らせします。健康、障害、食事、宗教に関するものと判別できたメッセージ、または前回の相談を上記の2つの終了メッセージのいずれかで終えた方のメッセージには、開始ボタンの付いた案内のみをお送りします。${formatPolicyDate('2026-12-27', 'ja')}以降に新しく始めた相談では、当社があらかじめ用意した案内の中からご質問に合うものをAIが選び、自動で返信します。それ以外の返信は当社の運営者が読んで直接確認した後に送り、下書き作成にAIを使うことがあります（第5条・第6条）。このためと翻訳のために、AIはお客様が書いたメッセージをそのまま受け取り、その中のお名前、宿泊先、ご連絡先も含まれます。健康、障害、食事、宗教に関するもの、またはご連絡先を書いたものと判別できたメッセージはAIに送らず担当者が読みますが、すべてを判別できるとは限りませんので、ご質問に必要な内容だけをお書きください。「担当者」と送ると、その相談では自動返信を止め、担当者がお答えします。新しい相談メッセージが届くと運営者に通知しますが、その通知にはメッセージ、電話番号、ユーザーIDを含めません。`,
          `メールとお見積もりのお問い合わせ：${DATE.ja}から、当社のメールに初めてお送りいただいたお問い合わせと、ウェブサイトのお見積もりのお問い合わせに書かれたご質問のうち、当社があらかじめ用意した案内でお答えできるものは、AIが該当する案内を選び、自動でお答えすることがあります。その返信にはAIが選んだことを記載します。それ以外の返信は、当社の運営者が読んで確認してから送り、下書きの作成にAIを使うことがあります（第5条・第6条）。この処理と翻訳のため、AIはメールの件名とお書きになった文章を受け取り、文中のお名前や宿泊先が含まれることがあります。健康、障がい、食事、宗教に関する内容や連絡先を伝える内容と判別したものは、自動返信のためにAIへ送らず運営者が読みますが、すべてを判別できない場合がありますので、ご質問に必要な内容だけをお書きください。自動で届いたメールにご返信いただくと、担当者が読んでお答えします。`,
          "配車ページ：氏名とメールアドレス、協力会社の担当者の会社名は当社が招待する際に入力します。アカウント番号、ログインしたブラウザを識別する値、通知を受け取るアドレスは、ドライバーや担当者が初めてログインして同意した後にのみ受け取ります。ドライバーの氏名と携帯電話番号は当社または協力会社が配車を送る際に入力するため、ドライバーが回答する前でも氏名と番号を変換した値が保存されます。協力会社が招待されたドライバーに送る場合は番号を入力しないため、氏名のみ保存されます。同意されないドライバーには、カカオトークなどのメッセンジャーのリンクで配車を送ります。位置情報は受け取りません。",
          "協力会社が登録した配車：協力会社が入力した乗車場所・降車場所とドライバーの氏名は、その会社から委託を受けて当社が保管する情報です。お客様の氏名と電話番号は受け取りません。この情報の閲覧や削除は、配車を登録した会社と当社のどちらにもご請求いただけます。",
        ],
      },
      {
        title: '第2条（個人情報の利用目的）',
        body: "当社は収集した個人情報を以下の目的で使用します：",
        list: [
          '旅行サービス提供に関する契約の履行および代金決済',
          'カスタマーサポートおよび苦情処理など円滑なコミュニケーションチャネルの確保',
          '新サービスの開発、カスタマイズサービスの提供、イベント情報のご案内',
          'サービス利用動向の統計（メールアドレス・氏名を含まない月・地域・旅行の好み・人数のみを使用）',
          '提携宿泊施設との紹介料の精算（第1条の宿泊施設コードを使い、紹介料の対象となる予約かどうかを確認するため、その予約の画面の言語と電話番号の先頭の数字を確認します）',
          "ドライバーに配車を知らせて回答を受け取り、運行の予定と状況をやり取りすること",
          "ご出発前日の夕方から、予約されたお客様にドライバーの氏名、携帯電話番号、車両をメールでお知らせし、変更があれば訂正のメールをお送りすること",
          "協力会社が自社の配車を自社のドライバーに送れるページの提供",
        ],
      },
      {
        title: '第3条（個人情報の保有および利用期間）',
        body: '当社は、個人情報を下表の期間に限り保管し、期間が過ぎたら第4条に従い遅滞なく破棄します。法令により保管が必要な情報は、韓国「電子商取引等における消費者保護に関する法律」（以下「電子商取引法」）および「国税基本法」に基づき、下表に記載した期間保管します。',
        table: {
          head: ['情報', '保管期間'],
          rows: [
            ['旅行準備の情報（乗車・降車場所、フライト、食事制限、リクエスト・メモ、ドライバーとのやり取り）', '旅行終了日から1か月。お支払いのうえ受け取ったAI旅行プランの予約は決済日から180日（予約に旅行日が記録されている場合は、旅行終了日から1か月と比べて遅い日まで。決済の紛争が起きたときに提供した内容の証拠として使用 — PayPalの紛争申立期間）'],
            ['予約しなかった方が旅行プランのプレビューに残した連絡先', '残した日から1か月'],
            ['AI旅行プランの申込リスト（Googleスプレッドシート）に残っているメールアドレス・氏名・プラン番号', '申し込んだ日から1か月（その後は、メールアドレス・氏名・プラン番号を除いた月・地域・旅行の好み・人数のみを利用動向の統計として残します）'],
            ['会員アカウントと保存した旅行プラン', '退会するまで'],
            ['会員登録せずに作成したAI旅行プランのうち、お支払いのないもの', '旅行終了日から1か月（対応中の苦情があるプランは、対応を終えるまで）'],
            ['会員登録せずにお支払いのうえ受け取ったAI旅行プラン（PayPal決済・PayPal QR決済）', '作成日から180日と旅行終了日から1か月のうち遅い日まで（決済の紛争が起きたときに提供した内容の証拠として使用 — PayPalの紛争申立期間）。対応中の苦情があるプランは、対応を終えるまで'],
            ['当社が削除したAI旅行プランの復元用のコピー（誤って削除したプランを元に戻すために保管）', '削除した日から30日（対応中の苦情があるプランのコピーは、対応を終えるまで）。保管期間の終了、または削除の請求（第8条）により削除するプランは、復元用のコピーを残しません（データベースのバックアップは第4条）'],
            ['無料AI旅行プランのお申し込み（メールアドレス、航空券・ホテルの予約番号、旅行の日程、領収書のファイル）', '承認・却下した日から1か月（未対応のお申し込みは、対応を終えるまで）'],
            ['PayPal QRで支払ったとお知らせいただいた申込のうち、入金が確認できなかったもの（メールアドレス・電話番号・予約内容）', '申し込んだ日から1か月'],
            ['お支払いが完了しなかったカートの注文（決済画面で入力した予約内容）', '作成日から1か月（お支払いの有無を確認中の注文は、確認を終えるまで）'],
            ['お支払いが完了しなかったコンサート貸切バンの注文のホテル名・住所、電話番号、会員のメールアドレス', '公演日から1か月（お支払いの有無を確認中の注文は、確認を終えるまで）'],
            ['契約・決済の記録（予約番号、商品、金額、日付、予約者の氏名・メールアドレス）', '5年（電子商取引法施行令第6条）'],
            ['消費者の苦情または紛争処理に関する記録', '3年（電子商取引法施行令第6条）。対応中の苦情・紛争は、対応を終えるまで'],
            ['表示・広告に関する記録', '6か月（電子商取引法施行令第6条）'],
            ['税務上の帳簿と証憑書類', '5年（国税基本法第85条の3）'],
            ["配車ページに招待したドライバーと協力会社の担当者の氏名、メールアドレス、アカウント番号（同じ方かどうかを識別するために変換した値を含む）、会社名、この情報の処理に同意した時", "招待を終えるまで（1年間アクセスがない場合は削除します。カカオトークのリンクで受け取ることを選んだ方は、氏名、メールアドレス、会社名、アカウント番号を変換した値を選んだ時から1年間保管し、以前に同意していた場合、アカウント番号と同意した時は選んだ時にすぐ削除します）"],
            ["配車ページにログインした印（ログインしたブラウザを識別する値）", "30日まで使え、配車ページを使い続けると再び30日に延長されます。ログアウトするか、カカオトークのリンクで受け取ることを選ぶか、招待が終わると削除します"],
            ["配車ページでオンにした通知を受け取るアドレスとブラウザ情報", "通知をオフにするか、ログアウトするまで（招待が終わるか、カカオトークのリンクで受け取ることを選ぶと一緒に削除します。使われなくなったアドレスやログインの期限が切れた携帯電話には通知を送らず、次の通知を送る際に削除します）"],
            ["当社の配車リンクの記録（ドライバーの氏名、携帯電話番号を変換した値、回答した時刻。承諾した時刻は下の金額の記録にも残ります）", "旅行終了後7日（旅行の最終日がわからない場合は、旅行初日から最長30日）"],
            ["配車リンクで案内を見て承諾したドライバーの携帯電話番号（配車の記録に保存したもの）", "遅くとも最終運行日の翌日まで（予約が取り消された場合や配車が別のドライバーに移った場合は1日以内に削除します。お客様にすでに送ったメールは第6条と第7条）"],
            ["当社が登録しているドライバーの氏名、車両、携帯電話番号、カカオトークID、Telegramの番号（登録名簿に保存したもの）", "登録を終えるまで"],
            ["当社の配車を承諾したドライバーの氏名、予約番号、運行日、受け取ることにした金額、承諾した時刻と配車が別のドライバーに移った時刻", "運行した年（数日にわたる場合は最終日の年）の税務申告期限から5年（国税基本法第85条の3）"],
            ["協力会社が登録した配車の乗車場所と降車場所", "運行日の翌日から7日（その会社の招待が終わった場合は下の行と同じです）"],
            ["協力会社が登録した配車のその他の記録（会社名、ドライバーの氏名、携帯電話番号を変換した値、日付、地域、金額、開いた時刻、回答した時刻、運行状況のボタンを押した時刻）", "運行日の翌日から30日（その会社の招待が終わるとすぐに削除し、確定した運行は、ドライバーが終了ボタンを押した時、押さない場合は運行日が終わる時と出発から12時間後のいずれか遅い時に削除します）"],
            ['当社のメール受信箱（お問い合わせ箱）で受け付けたお問い合わせとその韓国語訳、当社が自動で送った返信', '対応完了から30日（紛争の証拠として残したお問い合わせは、消費者の苦情または紛争処理に関する記録と同じ期間）。送信を確認できなかった自動返信は、作成した日から7日'],
            ['WhatsApp相談のメッセージ（お客様が送ったメッセージとその韓国語訳、当社が送った返信）', '相談の対応完了から30日（紛争の証拠として残した相談は、消費者の苦情または紛争処理に関する記録と同じ期間）。送らなかった返信の下書きは、作成した日から7日'],
            ['WhatsApp相談の進行記録（電話番号またはユーザーID、相談中・終了の状態、開始・終了の時刻）と、相談メッセージを受け付けないことにした番号またはユーザーIDの記録（メッセージの内容は含みません）', '自動で削除する期間はありません。届いたメッセージが相談中のものかを確かめ、お客様が終えた相談が再び開かないようにするために必要なため残しておき、削除を請求された場合（第8条）は削除します。受け付けないことにした番号またはユーザーIDの記録は、その設定を解除するまで残ります'],
            ['サイトの見積もりフォームから送られたお問い合わせと、受付確認とともに自動で送った回答', '対応完了から30日'],
            ['サイトのチャットの会話（AIチャットを含む）', '最後の会話から1か月'],
            ['レビュー・コミュニティ投稿（本文と写真）', '退会するまで'],
            ['協力会社ポータルの予約（インフルエンサーの氏名、スタッフのメールアドレス、日付・ルート）', '運行終了から1か月（予約変更リクエストの記録は、変更完了から1か月）'],
            ['レンタカー会社・ドライバーに提供した情報（第7条）', '運行終了から1か月'],
            ['当社のサーバーに残るエラー記録とAI旅行プランの修正リクエストの記録（お客様が入力した文章を含む）', '記録した日から1か月'],
            ['当社のサーバーに残るリクエスト回数制限・自動返信の重複確認の記録（IPアドレス・メールアドレスを変換した値、会員番号など利用者を区別する値）', '最後に記録された日から1〜2日'],
            ['各事業者に残る自動収集の記録（アクセス記録・エラー記録・訪問統計）', '各事業者の方針と設定による期間（第6条）'],
          ],
        },
      },
      {
        title: '第4条（個人情報の破棄の手続きおよび方法）',
        body: '当社は、個人情報の保有期間が終了した場合、または処理目的が達成され個人情報が不要になった場合は、遅滞なく当該個人情報を破棄します。',
        list: [
          '破棄の手続き：第3条の表の期間が過ぎた個人情報を選び、遅滞なく削除します。',
          '法令による保存：第3条の表のうち法令により保管する情報（契約・決済の記録、苦情・紛争処理の記録、表示・広告の記録、税務上の帳簿）は、他の個人情報と分けてその表に記載した期間のみ保管した後に破棄します。',
          '破棄の方法：電子ファイルは復元できない方法で削除します（バックアップとお客様がアップロードしたファイルは、次の項目の7日間が過ぎた後）。当社は個人情報を紙で保管していません。',
          'バックアップ：障害から復旧するため、データベース全体を毎日バックアップし、各バックアップを7日間保管します。本ポリシーに従って削除した情報も、そのバックアップが削除されるまで（最大7日間）バックアップ内に残ることがあります。バックアップは障害の復旧にのみ使用し、バックアップを復元する必要がある場合は、保管期間の終了または削除の請求（第8条）によりすでに削除した情報を再び削除します。お客様がアップロードしたファイル（無料AI旅行プランのお申し込みの領収書のファイル、レビュー写真、コミュニティ投稿の写真）も、削除した日から7日間は復元できる状態で残り、その後は復元できなくなります。削除したファイルを復元するのは、誤操作や障害によって削除されたファイルを元に戻す場合に限ります。保管期間の終了または削除の請求（第8条）により削除したファイルは復元しません。',
        ],
      },
      {
        title: '第5条（個人情報の処理業務の委託）',
        body: '当社は、円滑なサービス提供のため、以下のとおり個人情報の処理業務を委託しています。委託業務の内容または受託者が変わった場合は、本プライバシーポリシーでお知らせします。',
        list: [
          'Google LLC：会員ログイン、予約・旅行プラン情報とレビュー写真の保存、予約案内メールの送信、予約管理台帳と利用動向の統計（Googleスプレッドシート）、AIによる旅行プランの作成・修正、翻訳（お問い合わせ・メール・WhatsApp相談メッセージ・レビュー・コミュニティ投稿）、相談、協力会社ポータルの日程文の読み取り、WhatsApp相談の返信の下書き作成と自動返信に使う案内の選択、お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択、お客様が貼り付けたリンク・店名からの場所の検索（Claudeが使えない場合のGemini）、訪問統計（同意した場合）、配車ページのログインと配車記録の保存、Chromeなどで受け取る配車通知の配信',
          'Anthropic PBC：AIによる旅行プランの作成・修正、翻訳（お問い合わせ・メール・WhatsApp相談メッセージ・レビュー・コミュニティ投稿）、相談、協力会社ポータルの日程文の読み取り、WhatsApp相談の返信の下書き作成と自動返信に使う案内の選択、お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択、お客様が貼り付けたリンク・店名からの場所の検索（Claude、優先して使用）',
          'Vercel Inc.：ウェブサイトとサーバーの運用、Cookieを使わない訪問数のカウント',
          'PayPal Pte. Ltd.：決済処理および返金',
          'Inngest Inc.：AIによる旅行プラン作成後の仕上げ処理',
          'Functional Software, Inc.（Sentry）：サービスエラーの確認',
          'Telegram Messenger Inc.：当社の運営者への予約・配車・決済・お問い合わせ・コミュニティ投稿の確認の通知、サイトのチャット相談の中継、レンタカー会社・ドライバーへの配車依頼の送信',
          'Discord Inc.：当社の運営者への予約・配車・決済・お問い合わせの通知の送信（氏名・連絡先・メールアドレス・住所・リクエストは送信しません）',
          "Apple Inc.：iPhone・iPadとSafariで受け取る配車通知の配信",
          'WhatsApp LLC（Metaグループ）：WhatsApp相談メッセージの受信と返信の送信（WhatsApp Business Platform）',
          'PostHog Inc.：訪問統計（同意した場合）',
          'Plus Five Five, Inc.（Resend）：予約案内メールなどの自動メールの送信',
          'Namecheap, Inc.：当社ドメインのメールアドレス（@cocotripkr.com）宛てのメールを当社のGmailへ転送',
        ],
        footer: 'ルート検索・地図：Naver Cloud・TMAP・ODsayには、ルート検索に必要な住所・座標のみを送り、氏名・連絡先は送りません。Naverの地図はお客様のブラウザがNaverから直接読み込むため、その際Naverは接続IPアドレス・ブラウザ情報・閲覧中のページのアドレスを受け取ります。ツアー・旅行プラン・旅行プランナー・共有されたルート・協力会社ポータルのページに表示される地図の背景画像（地図タイル）は、お客様のブラウザがCARTOから直接読み込み、これらの地図を新しい背景に切り替えた後はOpenFreeMapから読み込みます。その際CARTOまたはOpenFreeMapは、接続IPアドレス・ブラウザ情報・閲覧中の地図の範囲を受け取り、氏名・連絡先は受け取りません。OpenFreeMapへのリクエストはCloudflare（米国）を経由することがあります。これらの事業者は第6条に記載しています。Googleウォレット：予約確認メールのGoogleウォレットのボタンを押すと、お客様のブラウザがカードの情報をGoogleに送ります。Googleはこの情報を自社のサービスにも使うため委託ではなく、第6条・第7条に従います。必ず行く場所：お客様が貼り付けたリンクを読み取るため、当社のサーバーがTikTok・YouTube・Googleマップ・Instagram（Meta）の公開リンクプレビューのアドレスにリクエストすることがあり、見つかった場所の名前でNaverを検索します。氏名・連絡先は送らず、貼り付けたリンクと文章は保存しません。お客様が入れた場所のみ旅行プランと一緒に保存します。 配車ページ：ドライバーが配車ページでKakaoMapまたはNaver地図のボタンを押すと、画面に表示されているその場所の文字が、ドライバーのブラウザからKakaoまたはNaverに直接送られます。押さなければ送られず、氏名と連絡先は含まれません。EdgeやFirefoxなど他のブラウザで配車通知をオンにすると、通知はそのブラウザの会社のサーバーを経由します。',
      },
      {
        title: '第6条（個人情報の国外移転）',
        body: '当社は、サービス提供のため、以下のとおり個人情報を国外へ移転しています。契約の履行に必要な移転は、韓国「個人情報保護法」第28条の8第1項第3号イ（本ポリシーでの公開）に基づいて行い、訪問統計（Google Analytics・PostHog）はCookieのお知らせで同意した場合にのみ、Googleウォレットのカードはお客様が予約確認メールのボタンを押したときにのみ移転します。Cookieを使わない訪問数のカウント（Vercel）は、ウェブサイトの運用を委託している事業者が行います。Cookieのお知らせを閉じるか、設定で許可しない場合は、それ以降は移転せず、端末のタイムゾーンがヨーロッパの場合は、同意した後にのみ移転します。',
        table: {
          head: ['移転先（連絡先）', '移転先の国', '移転の時期・方法', '移転する項目', '利用目的', '保有・利用期間'],
          rows: [
            ['Google LLC（googlekrsupport@google.com）', '米国', 'サービス利用時にネットワークで送信', '第1条の個人情報すべて', 'ログイン、情報の保存、メール送信、予約管理台帳と利用動向の統計（Googleスプレッドシート）、訪問統計（同意した場合）、配車ページのログインと配車記録の保存、Chromeなどで受け取る配車通知の配信（通知を受け取るアドレス、送信時刻、暗号化した通知文）', '第3条の期間（データベースのバックアップと、お客様がアップロードしたファイルのうち削除したものは、第4条により最大7日間長く残る）'],
            ['Anthropic PBC（privacy@anthropic.com）', '米国', 'AI機能の利用時にネットワークで送信', '氏名、旅行情報（日程・都市・人数・宿泊先の住所・フライト時刻・食事制限・リクエスト）、AIチャットの会話内容、翻訳するお問い合わせ内容・レビュー・コミュニティ投稿、協力会社ポータルの日程文、分類する、自動で返信する、返信の下書きを作成する、または韓国語に翻訳するお問い合わせ・メール（送信者の氏名・メールアドレス、件名、内容。カスタマーサポートへのお問い合わせとそのメモを含む）、自動で返信する、返信の下書きを作成する、または韓国語に翻訳するWhatsApp相談メッセージ（お客様が送ったメッセージと、同じ相談の以前のメッセージ・返信）、お客様が貼り付けたリンク・文章（動画のタイトル・説明・キャプション）と入力した店名','AIによる旅行プランの作成・修正、翻訳（お問い合わせ・メール・WhatsApp相談メッセージ・レビュー・コミュニティ投稿）、相談、協力会社ポータルの日程文の読み取り、WhatsApp相談の返信の下書き作成と自動返信に使う案内の選択、お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択、お客様が貼り付けたリンク・店名からの場所の検索（Claude、優先して使用）。お客様の情報をAIの学習に使いません。', '処理後、移転先の方針で定める期間'],
            ['Google LLC — Gemini（googlekrsupport@google.com）', '米国', 'Claudeが使えない場合にネットワークで送信', 'Claudeと同じ項目', 'AIによる旅行プランの作成・修正、翻訳（お問い合わせ・メール・WhatsApp相談メッセージ・レビュー・コミュニティ投稿）、相談、協力会社ポータルの日程文の読み取り、WhatsApp相談の返信の下書き作成と自動返信に使う案内の選択、お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択、お客様が貼り付けたリンク・店名からの場所の検索（有料接続）。お客様の情報をAIの学習に使いません。', '処理後、移転先の方針で定める期間'],
            ['Google LLC — Googleウォレット（googlekrsupport@google.com）', '米国（Googleは世界各国のサーバーで処理するとのみ説明しています）', '予約確認メールの「Add to Google Wallet」ボタンを押したときに、お客様のブラウザからネットワークで送信（当社のサーバーからGoogleウォレットへ送ることはありません）', '氏名、予約番号、商品名、人数、旅行日、お迎え・出発の時刻（選んだ場合）、見積もりベース料金の精算のご案内（見積もり料金のご予約のみ）、予約番号またはPayPal注文番号から作るQRコードとカードの識別番号', 'モバイル予約確認カードをお客様のGoogleウォレットに保存・表示。GoogleはGoogle Wallet APIの利用規約に基づき、受け取った情報を自社サービスの提供・改善にも使うことがあります。', '移転先の方針で定める期間'],
            ['Vercel Inc.（privacy@vercel.com）', '米国（サーバー：ワシントンD.C.）', 'サービス利用時にネットワークで送信', 'サービス利用中にやり取りされる個人情報、アクセス記録（IPアドレスなど）、訪問数のカウントの項目（第10条）', 'ウェブサイトとサーバーの運用、Cookieを使わない訪問数のカウント', '処理後、移転先の方針で定める期間'],
            ['PayPal Pte. Ltd.（韓国内の代理人：PayPal Korea Services LLC、ソウル特別市江南区永東大路511 トレードタワー27・30階、+82-2-737-5775、skrprivacy@paypal.com）', 'シンガポール', '決済・返金時にネットワークで送信', '決済金額、注文内容（商品・日付・人数）、返金内容', '決済処理および返金', '第3条の期間（PayPalが法令により別途保管する記録はPayPalの方針による）'],
            ['Inngest Inc.（600 California St, Suite 1200, San Francisco, CA 94109, USA・hello@inngest.com）', '米国', 'AIの旅行プラン作成後にネットワークで送信', '氏名、メールアドレス、会員番号、旅行情報（日程・都市・人数・宿泊先の住所・到着・出発空港・フライト時刻・食事制限・旅行の好み・リクエスト）、「必ず行く場所」に入れた場所（名前・住所・地図上の位置）、AIが作成した旅行プラン、PayPal注文番号、クーポンコード', 'AIによる旅行プラン作成後の仕上げ処理', '処理後、移転先の方針で定める期間'],
            ['Functional Software, Inc.（Sentry）（compliance@sentry.io）', 'ドイツ（フランクフルト）で保存・会社は米国', 'エラー発生時にネットワークで送信', 'エラーの内容、エラーが発生したページのアドレス、端末・ブラウザ情報、接続IPアドレス、一部のエラー記録に含まれる会員番号・アカウントのメールアドレス', 'サービスエラーの確認', '移転先の方針で定める期間'],
            ['Telegram Messenger Inc.（EU代理人EDPOの問い合わせフォーム：edpo.com/telegram-gdpr-data-request）', 'プライバシーポリシーに国の記載なし', '通知・チャットの発生時にネットワークで送信', '氏名、メールアドレス、電話番号、WhatsApp ID、予約番号と予約内容（商品・日付・人数・車種）、乗車・降車場所、フライト番号・ターミナル・荷物の数、メモ・リクエスト、決済金額・クーポン・PayPal取引番号、見積もりのお問い合わせ内容（原文と翻訳）、サイトのチャットの会話、協力会社ポータルの予約（予約者のメールアドレス・日付・ルート）、確認が必要なコミュニティ投稿のタイトル・投稿者のメールアドレス', '当社の運営者への予約・配車・決済・お問い合わせ・コミュニティ投稿の確認の通知、サイトのチャット相談の中継、レンタカー会社・ドライバーへの配車依頼の送信', '第3条の期間'],
            ['Discord Inc.（privacy@discord.com）', '米国', '通知の発生時にネットワークで送信', '予約番号、PayPal注文番号、商品、利用日と時刻、人数、車種、決済・返金の金額、予約・決済の処理状況', '当社の運営者への予約・配車・決済・お問い合わせの通知の送信', '第3条の期間'],
            ["Apple Inc.（apple.com/legal/privacy/contact）", "米国", "ドライバーまたは協力会社の担当者がiPhone・iPadまたはSafariで配車通知をオンにした後、通知を送るときにネットワークで送信", "通知を受け取るアドレス、送信時刻、暗号化した通知文（Appleは読めません）", "配車通知の配信", "事業者の方針による期間"],
            ['WhatsApp LLC（Metaグループ）（個人情報の問い合わせ：whatsapp.com/legal/privacy-policy）', '米国', 'お客様がWhatsApp相談メッセージを送るとき、および当社が返信を送るときに、WhatsApp（Meta）のサーバーを経由してネットワークで送信', 'WhatsAppの電話番号またはユーザーID、相談メッセージと返信の内容、送信時刻', 'WhatsApp相談メッセージの受信と返信の送信（WhatsApp Business Platform）', '処理後、移転先の方針で定める期間'],
            ['PostHog Inc.（privacy@posthog.com）', '米国', 'Cookieのお知らせで同意した後、訪問時にネットワークで送信', '閲覧したページ、押したボタンと到達した手順、端末・ブラウザ情報、Cookie ID、接続IPアドレス', '訪問統計', '移転先の方針で定める期間'],
            ['CartoDB Inc. — CARTO（legal@carto.com）', '米国', 'ツアー・旅行プラン・旅行プランナー・共有されたルート・協力会社ポータルのページの地図が表示されるときに、お客様のブラウザからネットワークで送信（当社のサーバーから送ることはありません）', '接続IPアドレス、ブラウザ情報、閲覧中の地図の範囲', '地図の背景画像（地図タイル）の表示', 'CARTOがIPアドレスの末尾を削除したうえで30日間保管'],
            ['Hyperknot Software Kft. — OpenFreeMap（info@openfreemap.org）', 'サーバーの国の記載なし（会社はハンガリー）。リクエストがCloudflare, Inc.（米国）を経由することがあります', '同じ地図をOpenFreeMapに切り替えた後、その地図が表示されるときに、お客様のブラウザからネットワークで送信（当社のサーバーから送ることはありません）', '接続IPアドレス、ブラウザ情報、閲覧中の地図の範囲', '同じ地図の新しい背景画像（地図タイル）の表示', '移転先が定める期間（利用規約に期間の記載なし）'],
            ['Plus Five Five, Inc. — Resend（support@resend.com）', '米国', 'メールを送るときにネットワークで送信', '受信者のメールアドレス、メールの内容（お名前、電話番号、予約番号・決済取引番号・商品・日付・人数・乗車場所・降車場所・車両・ドライバーの氏名と携帯電話番号・お支払い金額、便名・ターミナル・お荷物の数（空港送迎のご予約）、お客様が記入したご要望、旅行プラン、バウチャーファイル、予約管理・Googleウォレットのリンク、変更・キャンセル・返金のご案内、精算の内訳、お問い合わせへの返信など）', '予約案内メールなどの自動メールの送信', '送信記録を30日間保管（無料プランの場合。それ以外は移転先が定める期間）'],
            ['Namecheap, Inc. — メール転送（dpo@namecheap.com）', '米国', 'お客様が当社ドメインのメールアドレス（@cocotripkr.com）にメールを送るときにネットワークで送信', '送信者のメールアドレスとお名前（メールに記載されている場合）、メールの内容と添付ファイル', '当社ドメインのアドレス宛てのメールを当社のGmailへ転送', 'Namecheapのプライバシーポリシーに定める期間（無料メール転送の保管期間は個別に示されていません）'],
          ],
        },
        contacts: [
          { label: '移転の拒否方法および効果', value: '第11条の保護責任者へのメールで国外移転を拒否できます。ただし、上記の事業者はログイン・予約・決済・旅行プラン作成・地図の表示に欠かせないため、拒否された場合は該当サービスをご利用いただけません。Googleウォレットは、メールのボタンを押さなければ移転されず、押さなくてもサービスのご利用に制限はありません。WhatsApp相談は、WhatsAppでメッセージを送らなければ移転されません。開始メッセージなしで送られたメッセージもWhatsApp（Meta）のサーバーを経由して当社のサーバーに届きますが、開始ボタンを押された場合、またはすぐに受け取ってお答えする場合（第1条）を除き、保存しません。メールでもお問い合わせいただけます。訪問統計（Google Analytics・PostHog）は「Cookie・分析設定」からいつでも拒否でき、拒否してもサービスの利用に制限はありません。Cookieを使わない訪問数のカウントも同じ設定から拒否できます。当社ドメインのメールアドレス（@cocotripkr.com）にメールを送らなければ、Namecheapには移転されません。当社のGmailアドレス（cocotripkr@gmail.com）にお送りいただければ、サービスのご利用に制限はありません。配車通知は、配車ページで通知をオンにしなければ移転されず、オンにしなくても配車の受け取りに制限はありません。' },
        ],
        footer: '連絡用メッセンジャー：当社は、お客様が選んだメッセンジャーでご連絡します。会話はそのメッセンジャー会社のサーバーに残り、その会社のプライバシーポリシーが適用されます。',
        footerList: [
          'WhatsApp：WhatsApp LLC（Metaグループ、米国）',
          'カカオトーク：Kakao Corp.（株式会社カカオ、韓国）',
          'LINE：LY Corporation（LINEヤフー株式会社、日本）',
          'WeChat：WeChat International Pte. Ltd.（Tencentグループ、シンガポール）。中国本土のWeixin：Shenzhen Tencent Computer Systems Company Limited（中国）',
        ],
      },
      {
        title: '第7条（個人情報の第三者提供）',
        body: '当社は、お客様の同意がある場合や法律に特別の定めがある場合などに限り、個人情報を第三者に提供します。車両のご予約時に同意をいただき、以下のとおり提供します。',
        list: [
          '提供先：配車依頼を受け取ったレンタカー会社とその会社のドライバー。配車依頼は1社または複数のレンタカー会社に送ることができ、承諾した会社がそのご予約を担当します。担当する会社の名称は、お問い合わせいただければお知らせします。',
          '提供目的：送迎・移動など、ご予約の車両サービスの提供',
          '提供項目：予約番号、商品、車種、利用日と時刻、人数、乗車・降車場所、（空港送迎の場合）フライト番号・ターミナル・荷物の数、（ドライバーがネームボードを持つ場合）予約を担当するドライバーにのみ、ボードに書くお名前、（当社が運行に必要と判断した場合）配車を承諾したドライバーにのみ、お客様のお名前と連絡先（電話番号、メッセンジャーID）、リクエスト',
          '保有・利用期間：運行終了から1か月。配車依頼はカカオトークなどのメッセンジャーで送り、受け取ったレンタカー会社とドライバーに、運行終了から1か月以内に予約情報を削除するよう依頼します。会話はそのメッセンジャー会社のサーバーにも残ることがあります。招待されたドライバーには当社の配車ページでも送ります。ドライバーが承諾する前は、日付と時刻、人数、地域名のみを表示し、コンサート専用バンの場合は会場名も表示します。それ以外の正確な場所とお客様の連絡先は、配車を承諾したドライバーにのみ表示します。',
          '同意を拒否することができますが、拒否された場合は車両のご予約をご利用いただけません。',
          "ドライバーの連絡先：第1条により携帯電話番号を保存したドライバーが配車を承諾すると、当社はご出発前日の夕方から乗車までの間に、そのドライバーの氏名、携帯電話番号、車両を、その運行を予約されたお客様にメールでお知らせすることがあります。お客様がお会いするドライバーと連絡できるようにするためです。このメールは、お客様が削除するまでお客様のメールボックスに残ります。希望しないドライバーは、配車を承諾しないことができます。",
        ],
        footer: 'Googleウォレットのカード：予約確認メールの「Add to Google Wallet」ボタンを押した場合にのみGoogle LLC（米国）に提供します。Googleはこの情報を自社サービスの提供・改善にも使うことがあるため委託ではなく提供であり、提供項目・目的・期間は第6条の表のGoogleウォレットの行と同じです。押さなくてもサービスのご利用に制限はありません。',
      },
      {
        title: '第8条（情報主体の権利・義務およびその行使方法）',
        body: 'お客様は当社に対し、いつでも個人情報の閲覧・訂正・削除・処理停止を求め、または同意を撤回することができます。',
        list: [
          '閲覧の請求：当社が保有するご自身の個人情報とその処理内容を確認できます。',
          '訂正・削除の請求：誤った個人情報の訂正、または個人情報の削除を求めることができます。ただし、他の法令で保存が定められている個人情報は削除を求めることができません。',
          '処理停止の請求および同意の撤回：個人情報の処理の停止、または同意の撤回を求めることができます。法令で定める場合は当社が請求をお断りすることがあり、その際は理由をお知らせします。',
        ],
        footer: '権利は次の方法で行使できます：',
        footerList: [
          '第11条の個人情報保護責任者にメール（cocotripkr@gmail.com）でご請求ください。当社は10日以内に対応し、結果をお知らせします。',
          '法定代理人や委任を受けた方などの代理人を通じて請求することもできます。この場合は委任状を添えてお送りください。',
          '当社は、請求者がご本人または正当な代理人であることを確認します。',
          'ご自身の個人情報は正確に入力し、他人の個人情報を入力しないでください。同行者の情報を入力する場合は、事前にその方の同意を得てください。',
        ],
      },
      {
        title: '第9条（個人情報の安全性確保措置）',
        body: '当社は、個人情報を安全に処理するため、以下の措置を講じています。',
        list: [
          '管理的措置：個人情報の内部管理計画を定めて実施し、年1回以上点検しています。お客様の個人情報を取り扱うのは代表者1名です。旅行プランの作成時にはAI（Claude、使えない場合はGemini）に情報を渡しますが、これらの事業者はお客様の情報をAIの学習に使いません（第6条）。',
          '技術的措置：ウェブサイトとサーバー間のすべての通信を暗号化（HTTPS）し、会員がご自身の情報にのみアクセスできるようデータベースのアクセス権限を制限し、管理者機能は指定されたアカウントのみが使用できます。管理者画面へのログインに使うGoogleアカウントでは、2段階認証を有効にしています。',
          '決済情報・パスワードの非保管：カード番号などの決済手段の情報はPayPalが直接処理し、ログインはGoogle・LINE・電話番号認証で行うため、当社はこれらの情報およびパスワードを保管しません。',
          '物理的措置：個人情報は、主に入退室を管理し保存データを暗号化している受託者（Google）のデータセンターに保管しています。当社は個人情報を紙で保管していません。',
        ],
      },
      {
        title: '第10条（Cookieなど個人情報の自動収集装置の設置・運用および拒否）',
        body: '当社は、サービスの利用に必要な情報を記憶し、訪問統計をとるために、Cookieとブラウザのストレージを使用します。Cookieとは、ウェブサイトがお客様のブラウザに送信し、端末に保存される小さな情報です。',
        list: [
          '必須の保存：ログイン状態、作成中の旅行プランとカート、言語とCookie設定を記憶します。サービスの利用に欠かせないため、Cookie設定にかかわらず使用します。配車ページに同意してログインすると、そのブラウザを識別するCookieを30日間保存し（使い続けると再び30日に延長されます）、ログアウトすると削除します。配車リンクで回答したドライバーの携帯電話には、次回番号を入力し直さなくてよいように、本人の氏名と番号、承諾した携帯電話を識別する値を保存します。番号は30日間使わなければ次にページを開いたときに削除され、当社は第1条に記載した場合にのみ番号そのものを保存します。',
          '訪問統計（Google Analytics・PostHog）：閲覧したページ、流入経路、押したボタンと到達した手順、端末・ブラウザ情報を収集し、サービスの改善に使います。Cookieのお知らせで「同意する」を選んだ場合にのみ使用します。',
          '訪問数のカウント（Vercel Web Analytics）：訪問した時刻とページ、訪問元（他のサイトのアドレス、プロモーション用リンクの名前）、国・地域・都市、端末の種類、OS・ブラウザの種類とバージョン、お問い合わせ・見積もり・予約ボタンが押されたこと（押されたページと位置）を数えます。Cookieを使わず、端末には何も保存しません。訪問は接続情報から作る値で識別し、事業者がこの訪問の識別情報を24時間後に自動的に破棄します。氏名、連絡先、予約内容、プラン番号は送信しません。Cookieのお知らせを閉じるか、設定で許可しない場合は、それ以降は数えず、端末のタイムゾーンがヨーロッパの場合は、同意した後にのみ数えます。',
        ],
        footer: '拒否の方法：',
        footerList: [
          'このページ上部の「Cookie・分析設定」から、訪問統計と訪問数のカウントの許可・拒否や同意の撤回をいつでも行えます。',
          'ウェブブラウザの設定でCookieの保存を拒否したり、保存されたCookieを削除したりできます。ただし、必須の保存まで拒否すると、ログインなど一部の機能がご利用いただけない場合があります。',
        ],
        seeAlso: { text: '訪問統計を行う事業者とその国は、第6条（個人情報の国外移転）でご確認いただけます。', href: '#article-6' },
      },
      {
        title: '第11条（個人情報保護責任者）',
        body: "当社はお客様の個人情報を保護し、個人情報に関する苦情を処理するため、以下のとおり関連部門および個人情報保護責任者を指定しています。",
        contacts: [
          { label: '保護責任者', value: 'Kim Hyemi' },
          { label: 'メール', value: 'cocotripkr@gmail.com' },
        ],
        footer: 'その他の個人情報侵害に関するご相談や通報が必要な場合は、以下の機関にお問い合わせください：',
        footerList: [
          '個人情報侵害申告センター (privacy.kisa.or.kr / 118)',
          '大検察庁サイバー捜査課 (www.spo.go.kr / 1301)',
          '警察庁サイバー安全局 (cyberbureau.police.go.kr / 182)',
        ],
      },
      {
        title: '第12条（プライバシーポリシーの変更）',
        body: `本プライバシーポリシーは${DATE.ja}から適用されます。内容が変更される場合は、施行の7日前からこのページでお知らせし、以前の版もこのページでご覧いただけるようにします。`,
        list: [
          `${DATE.ja}：招待されたドライバーと協力会社が使う配車ページを新しく開くにあたり、第1条・第2条・第3条・第5条・第6条・第7条・第10条に、そのページで受け取る情報、利用目的、保管期間、通知を配信する事業者（Google、Apple）を追加しました。第3条に、配車リンクで回答したドライバーの記録と、ドライバーが受け取ることにした金額の記録の保管期間を記載しました。第7条に、配車を承諾したドライバーにお客様のお名前と連絡先を提供する場合があることと、承諾前にドライバーに表示される内容を記載しました。お客様のご予約から新しく受け取る情報はありません。第1条・第2条・第3条・第6条・第7条・第10条：ご出発前日の夕方からお客様にドライバーの氏名、携帯電話番号、車両をメールでお知らせすることと、ドライバーの番号そのものを保存する場合と削除する時期を追加しました。第1条・第3条・第5条・第6条：メールとウェブサイトのお見積もりのお問い合わせのご質問に、AIが当社であらかじめ用意した案内を選んで自動でお答えすることと、そのメールの韓国語訳を追加しました。これにより情報を受け取る会社が増えることはありません。第5条・第6条：AIで翻訳する文章にレビューを追加しました。当社の運営者が韓国語で読むためです。第1条・第3条・第6条：この日からは、WhatsApp相談に開始メッセージなしで送られたメッセージを、開始ボタンが押される前でもすぐに受け取って保存し、AIが読んでお答えすることがあることを追加しました。`,
          `${formatPolicyDate('2026-12-27', 'ja')}：第5条・第6条に、当社の運営者への予約・配車・決済・お問い合わせの通知を受け取るDiscord Inc.を追加しました（氏名・連絡先・メールアドレス・住所・リクエストは送信しません）。第7条で、配車依頼は1社または複数のレンタカー会社に送ることができると改め、提供項目に車種、利用の時刻と、空港送迎の場合のフライト番号・ターミナル・荷物の数、ドライバーがネームボードを持つ場合のボードに書くお名前を加え、配車依頼はカカオトークなどのメッセンジャーで送り、受け取ったレンタカー会社とドライバーに運行終了から1か月以内に予約情報を削除するよう依頼すると記載しました。ドライバーが承諾または辞退したときに予約情報がドライバーのチャットから削除されるという記載は削除し、会話がそのメッセンジャー会社のサーバーにも残ることがあると記載しました。第5条・第6条・第10条：Cookieを使わない訪問数のカウント（Vercel Web Analytics）を追加しました。閲覧したページ、訪問元、国・地域・都市、端末・ブラウザの種類、お問い合わせ・見積もり・予約ボタンが押されたことを数えます。Cookieのお知らせを閉じるか、設定で許可しない場合は、それ以降は数えず、端末のタイムゾーンがヨーロッパの場合は、同意した後にのみ数えます。第6条・第10条：同意した場合に収集する訪問統計の項目に、押したボタンと到達した手順を記載しました。第3条：お支払いが完了しなかったコンサート貸切バンの注文のホテル名・住所、電話番号、会員のメールアドレスの行を加えました（公演日から1か月。お支払いの有無を確認中の注文は、確認を終えるまで）。第1条・第3条・第6条：WhatsAppのユーザー名をお使いで電話番号が当社に届かない方のWhatsApp相談で、電話番号に代えて保存するユーザーID（WhatsAppが割り当てたもの）を加えました。第1条・第3条・第5条・第6条：WhatsApp相談メッセージを韓国語に翻訳することと、当社があらかじめ用意した案内をAIが選んで自動で返信することを加えました（${formatPolicyDate('2026-12-27', 'ja')}以降に新しく始めた相談）。`,
          `${formatPolicyDate('2026-12-17', 'ja')}：第3条に、お支払いのうえ受け取ったAI旅行プランの予約に残る旅行準備の情報と、当社が削除したAI旅行プランの復元用のコピーの保管期間を、第4条にデータベースのバックアップと削除したファイルの保管期間を加えました。第6条の表のGoogle LLCの行にも同じ内容を記載しました。第5条と第6条に、お問い合わせ・メールの分類と返信の下書き作成にAIを使うことと、その際に渡す項目を加えました。第1条・第3条・第5条・第6条に、WhatsApp相談（開始メッセージを送った後の24時間に受け付けるメッセージ）の収集項目と保管期間、メッセージをやり取りする事業者（米国）、返信の下書き作成にAIを使うことを加えました。第5条と第6条に、地図の背景画像を送る事業者（CARTO、新しい背景はOpenFreeMap）と、その事業者が受け取る項目を加えました。第1条・第5条・第6条に、必ず行く場所を探すためにお客様が貼り付けたリンクと店名を使う方法を加えました。第5条と第6条に、予約案内メールなどの自動メールを送信する事業者（Resend、米国）と、当社ドメインのメールアドレス宛てのメールを転送する事業者（Namecheap、米国）、そして各事業者が受け取る項目を加えました。第6条のGoogleウォレットの行の項目に、お迎え・出発の時刻（選んだ場合）と見積もりベース料金の精算のご案内（見積もり料金のご予約のみ）を加えました。第1条・第2条に、提携宿泊施設のQRカード・リンクの宿泊施設コード（予約・決済の記録と一緒に保存し、紹介料の精算にのみ使う）を加えました。第9条に、個人情報の内部管理計画と、管理者画面へのログインに使うGoogleアカウントで2段階認証を有効にしていることを加えました。`,
          `${formatPolicyDate('2026-11-30', 'ja')}：個人情報の破棄、処理の委託、国外移転、第三者提供、情報主体の権利、安全性確保措置、Cookie、ポリシー変更の条項を追加し、収集項目・利用目的・保管期間を補いました。個人情報保護責任者の条項は第4条から第11条に移りました。`,
          '以前の版：このページ下部の「以前のプライバシーポリシーを見る」を開くとご覧いただけます。',
        ],
      },
    ],
  },
  zh: {
    pageTitle: '隐私政策',
    changeSummary: "因新开放供受邀司机及合作公司使用的派车页面，在第一条、第二条、第三条、第五条、第六条、第七条、第十条中新增该页面收集的信息、使用目的、保存期限及传送通知的企业（Google、Apple）。在第三条中写明通过派车链接回复的司机的记录及司机约定报酬记录的保存期限。第七条中写明在某些情况下会向接受派车的司机提供客人的姓名及联系方式，以及司机接受之前可以看到的内容。不会从客人的预订中新增收集任何信息。第一条、第二条、第三条、第六条、第七条、第十条：新增自出发前一天傍晚起通过邮件告知客人司机的姓名、手机号码及车辆，以及保存司机号码本身的情形和删除时间。第一条、第三条、第五条、第六条：新增对于通过邮件或网站报价咨询提出的问题，由AI选取本公司预先准备的说明自动回复，以及相关邮件的韩语翻译。因此接收信息的企业没有增加。第五条、第六条：在由AI翻译的内容中新增评价，以便本公司运营者以韩语阅读。第一条、第三条、第六条：新增说明，自该日起，对于未发送开始消息就向WhatsApp咨询发来的消息，在您点击开始按钮之前，也可能直接接收并保存，由AI阅读并立即回复。",
    articles: [
      {
        title: '第一条（收集的个人信息）',
        body: '주식회사 코코트립（COCOTRIP，以下简称"本公司"）为提供顺畅的客户咨询及服务，收集以下个人信息。',
        list: [
          '必填项目：姓名、联系方式（电话号码）、电子邮箱',
          '选填项目：即时通讯软件类型及账号（WhatsApp、KakaoTalk、LINE、微信）、（机场接机时）航班号、航站楼、到达时间及行李件数、其他附加需求',
          '制定行程或预订时：旅行日期及城市、人数及同行类型、住宿地址、接送或碰面地点、航班到达及出发时间、饮食限制（清真、纯素、素食、过敏）及饮食偏好、旅行偏好、加入“必去地点”的地点（名称、地址、地图位置）、要求修改AI行程时输入的文字',
          '登录时：Google或LINE账号的姓名、电子邮箱及头像；使用手机号登录时的手机号码',
          '付款时：付款金额、PayPal交易编号、付款人姓名及电子邮箱（银行卡号等支付信息由PayPal直接接收，本公司不接收）',
          '申请免费AI行程时（已预订机票及酒店者）：电子邮箱、机票及酒店预订编号、旅行日期、收据文件',
          '撰写评价或社区帖子、聊天或咨询时：评价内容及照片、社区帖子（标题、正文、照片、显示名称、作者的账号电子邮箱）、AI聊天及网站聊天对话内容、咨询内容（含报价咨询）',
          '使用WhatsApp咨询时：WhatsApp电话号码（如您使用WhatsApp用户名，且您的电话号码未传送给本公司，则改为WhatsApp分配给您的用户ID）、您发送的消息、发送及接收时间。照片、文件、位置等非文字消息仅保留其类型，不保存文件、照片说明或位置等内容',
          '通过合作住宿的二维码卡片或住宿提供的链接打开网站并预订或尝试付款时：卡片或链接中包含的住宿代码。该代码不含任何可识别您身份的信息。无论您是否同意Cookie，该代码都会与该预订及付款记录一起保存，保存期限与第三条的合同及付款记录相同，且仅用于与该住宿结算介绍费。本公司向该住宿告知的仅为通过其代码产生的预订数量。本公司不会将该代码保存在您的设备上。',
          "使用派车页面时（受邀司机）：姓名、Google账号的电子邮箱及账号编号、用于识别登录浏览器的值、同意处理这些信息的时间、开启通知时接收通知的地址及浏览器信息、接受或拒绝派车的时间、按下行驶状态按钮（出发、到达、乘客上车、完成）的时间、约定的报酬金额",
          "收到派车的司机（包括通过链接回复的司机和受邀司机）：姓名、由手机号码转换而成且无法还原的值（仅用于核对是否为本人及登记的号码是否有变更，号码本身仅在下一项所列情形下保存；合作公司发给受邀司机的派车不保存该值）、首次打开合作公司派车的时间（该合作公司也可以看到）、接受或拒绝派车的时间、用于识别接受派车的手机的值、约定的报酬金额",
          "保存手机号码本身的司机：通过本公司发送的派车链接，在看到将保存号码并告知客人的说明后接受派车的司机，保存其当时填写的手机号码；由本公司登记的司机，保存姓名、车辆、手机号码、KakaoTalk账号及Telegram编号",
          "发布派车的合作公司负责人：姓名、Google账号的电子邮箱及账号编号、公司名称、用于识别登录浏览器的值、同意处理这些信息的时间、开启通知时接收通知的地址及浏览器信息、所发布的派车",
          '自动收集：服务使用记录、访问日志、设备及浏览器信息、Cookie、访问IP信息',
        ],
        footer: '特别说明：',
        footerList: [
          '敏感信息：饮食限制（过敏、清真、素食等）可能反映健康状况或信仰，本公司将其视为敏感信息，仅在另行征得您的同意后处理。',
          '未满14周岁的儿童：未满14周岁者不能自行注册或预订。包含儿童的预订，由监护人填写儿童信息并表示同意。',
          '合作方门户：在合作方（广告代理公司）员工使用的预订门户中，本公司收集员工的登录电子邮箱、预订内容（日期、时间、出发地、目的地、途经地、机场、备注）、同行网红的姓名以及员工粘贴的日程文本。',
          `WhatsApp咨询：在咨询说明页面（/whatsapp-support）同意后，原样发送咨询开始消息"COCOTRIP SUPPORT START"，本公司仅保存此后24小时内您发送的消息。开始消息本身、未发送开始消息而发送的消息（下文所述情形除外），以及超过24小时后或咨询结束后发送的消息，均不保存。原样发送"STOP"或"COCOTRIP SUPPORT STOP"即可结束咨询；如需再次咨询，请重新发送开始消息。如果您未发送开始消息就发来消息，本公司会自动发送带有开始按钮的说明。该消息不会被保存，而是放在按钮中发回给您。您点击按钮即视为已发送开始消息，本公司会将该消息作为咨询的第一条消息重新接收、保存并回复。如果咨询已在进行中，该消息会加入当前咨询，咨询的结束时间不变。较长的文字或照片等无法放入按钮的内容不会保留，请在点击按钮后重新发送您的问题。自${DATE.zh}起，对于未发送开始消息就发来的消息，本公司也可能不等您点击按钮便直接接收并立即回复。此时该消息视为开始消息，该消息及此后24小时内您发送的消息将按本项所述保存，AI可能会阅读；首次回复中会告知此事及停止的方法。如系统识别出该消息涉及健康、残疾、饮食或宗教，或您上次以上述两种结束消息之一结束了咨询，则只发送带有开始按钮的说明。自${formatPolicyDate('2026-12-27', 'zh')}起新开始的咨询中，AI会从本公司预先准备的说明中选择与问题相符的内容并自动回复。其他回复由本公司运营者阅读并亲自确认后发送，撰写草稿时可能使用AI（第五条、第六条）。为此以及为了翻译，AI会收到您所写消息的原文，其中包括您写入的姓名、住宿和联系方式。被系统识别为涉及健康、残疾、饮食、宗教或留下联系方式的消息不会发送给AI，由工作人员阅读，但系统可能无法识别全部，请只填写提问所需的内容。发送“人工”后，该咨询将停止自动回复，由工作人员回复。收到新的咨询消息时会通知运营者，但通知中不包含消息内容、您的电话号码及用户ID。`,
          `邮件与报价咨询：自${DATE.zh}起，您首次发送至本公司电子邮箱的咨询，以及您在网站报价咨询中填写的问题，如可用本公司预先准备的说明回答，AI可能会选取相应的说明并自动回复。此类回复会注明由AI选取。其他回复均由本公司运营者阅读并确认后发送，撰写草稿时可能使用AI（第五条、第六条）。为此及翻译之目的，AI会接收邮件标题和您填写的内容，其中可能包含您写到的姓名或住宿地点。被识别为涉及健康、残障、饮食、宗教或留下联系方式的内容，不会为自动回复而发送给AI，由运营者阅读；但可能无法全部识别，因此请只填写提问所需的内容。您回复自动发送的邮件后，将由工作人员阅读并答复。`,
          "派车页面：姓名和电子邮箱以及合作公司负责人的公司名称由本公司在邀请时填写。账号编号、用于识别登录浏览器的值及接收通知的地址仅在司机或负责人首次登录并同意后收集。司机的姓名和手机号码由本公司或合作公司在发送派车时填写，因此在司机回复之前也会保存其姓名及由号码转换的值。合作公司向受邀司机发送派车时不填写号码，仅保存姓名。不同意的司机将通过KakaoTalk等即时通讯软件的链接收到派车。不收集位置信息。",
          "合作公司发布的派车：合作公司填写的上车地点、下车地点及司机姓名，是本公司受该公司委托保管的信息。不收集客人的姓名及电话号码。如需查阅或删除这些信息，可向发布派车的公司或本公司任一方提出。",
        ],
      },
      {
        title: '第二条（个人信息处理目的）',
        body: "本公司将收集的个人信息用于以下目的：",
        list: [
          '履行与旅行服务提供相关的合同及结算',
          '确保客户咨询及投诉处理等顺畅沟通渠道',
          '开发新服务、提供定制化服务及活动信息通知',
          '服务使用趋势统计（仅使用不含电子邮箱和姓名的月份、地区、旅行偏好及人数）',
          '与合作住宿结算介绍费（使用第一条中的住宿代码；为确认预订是否属于介绍费对象，会查看该预订的网站语言及电话号码开头的数字）',
          "向司机发送派车并接收回复，以及互通行驶日程和状态",
          "自出发前一天傍晚起，通过邮件告知预订的客人司机的姓名、手机号码及车辆，如有变更则发送更正邮件",
          "提供页面，供合作公司向自己的司机发送自己的派车",
        ],
      },
      {
        title: '第三条（个人信息保留及使用期间）',
        body: '本公司仅在下表所列期限内保存个人信息，期限届满后依照第四条立即销毁。法律法规要求保存的信息，按照韩国《电子商务等消费者保护法》（以下简称"电子商务法"）及《国税基本法》，在下表所列期限内保存。',
        table: {
          head: ['信息', '保存期限'],
          rows: [
            ['旅行准备信息（上车及下车地点、航班、饮食限制、需求及备注、与司机往来的内容）', '旅行结束之日起1个月。付款后获得的AI行程的预订保留至付款之日起180日（预订中记有旅行日期的，与旅行结束之日起1个月相比，以较晚者为准；发生付款争议时用作所提供内容的证据——PayPal争议申请期限）'],
            ['未预订者在行程预览中留下的联系方式', '留下之日起1个月'],
            ['AI行程申请名单（Google表格）中仍保留的电子邮箱、姓名及行程编号', '申请之日起1个月（此后仅保留去除电子邮箱、姓名及行程编号后的月份、地区、旅行偏好及人数，作为使用趋势统计）'],
            ['会员账号及保存的行程', '至注销会员时为止'],
            ['未注册会员创建且未付款的AI行程', '旅行结束之日起1个月（有尚在处理中的投诉的行程，保留至处理完毕为止）'],
            ['未注册会员付款后获得的AI行程（PayPal付款或PayPal二维码付款）', '创建之日起180日与旅行结束之日起1个月中较晚者为止（发生付款争议时用作所提供内容的证据——PayPal争议申请期限）。有尚在处理中的投诉的行程，保留至处理完毕为止'],
            ['本公司删除的AI行程的恢复用副本（为恢复误删的行程而保存）', '删除之日起30日（有尚在处理中的投诉的行程的副本，保留至处理完毕为止）。因保存期限届满或您要求删除（第八条）而删除的行程，不保留恢复用副本（数据库备份见第四条）'],
            ['免费AI行程申请（电子邮箱、机票及酒店预订编号、旅行日期、收据文件）', '批准或拒绝之日起1个月（尚未处理的申请，保留至处理完毕为止）'],
            ['告知已通过PayPal二维码付款但未确认到账的申请（电子邮箱、电话号码及预订内容）', '申请之日起1个月'],
            ['未付款的购物车订单（在结账页面填写的预订内容）', '创建之日起1个月（仍在确认是否已付款的订单，保留至确认完毕为止）'],
            ['未付款的演唱会专车订单中的酒店名称、地址、电话号码和会员电子邮箱', '演出之日起1个月（仍在确认是否已付款的订单，保留至确认完毕为止）'],
            ['合同及付款记录（预订编号、产品、金额、日期、预订人姓名及电子邮箱）', '5年（电子商务法施行令第6条）'],
            ['消费者投诉或争议处理记录', '3年（电子商务法施行令第6条）。尚在处理中的投诉或争议，保留至处理完毕为止'],
            ['标示及广告记录', '6个月（电子商务法施行令第6条）'],
            ['税务账簿及凭证', '5年（国税基本法第85条之3）'],
            ["受邀使用派车页面的司机及合作公司负责人的姓名、电子邮箱、账号编号（包括为识别是否为同一人而转换的值）、公司名称、同意处理这些信息的时间", "至邀请结束为止（1年未访问的，予以删除；选择通过KakaoTalk链接接收的，姓名、电子邮箱、公司名称及由账号编号转换的值自选择之时起1年内保留，此前已同意的，账号编号和同意时间在选择时立即删除）"],
            ["派车页面的登录标记（用于识别登录浏览器的值）", "最多可使用30日，继续使用派车页面时重新延长至30日；退出登录、选择通过KakaoTalk链接接收或邀请结束时删除"],
            ["在派车页面开启的通知的接收地址及浏览器信息", "至关闭通知或退出登录为止（邀请结束或选择通过KakaoTalk链接接收时一并删除；已失效的地址及登录已过期的手机不再发送通知，并在下次发送通知时删除）"],
            ["本公司派车链接的记录（司机姓名、由手机号码转换的值、回复时间；接受派车的时间也会保留在下方的金额记录中）", "旅行结束后7日（无法得知旅行最后一天时，自旅行首日起最长30日）"],
            ["在派车链接中看到说明后接受派车的司机的手机号码（保存在派车记录中的）", "最迟至最后行驶日的次日（预订取消或派车转给其他司机时，在一天内删除；已发送给客人的邮件见第六条和第七条）"],
            ["由本公司登记的司机的姓名、车辆、手机号码、KakaoTalk账号及Telegram编号（保存在登记名单中的）", "至登记结束为止"],
            ["接受本公司派车的司机的姓名、预订编号、行驶日期、约定的报酬金额、接受时间及派车转给其他司机的时间", "自行驶所在年度（行驶多日时为最后一天所在年度）的报税期限起5年（国税基本法第85条之3）"],
            ["合作公司发布的派车的上车地点及下车地点", "行驶日结束后7日（该公司的邀请结束时与下一行相同）"],
            ["合作公司发布的派车的其他记录（公司名称、司机姓名、由手机号码转换的值、日期、地区、金额、打开时间、回复时间、按下行驶状态按钮的时间）", "行驶日结束后30日（该公司的邀请结束时立即删除，已确认的行程在司机按下结束按钮时删除，未按下的，在行驶日结束时与出发12小时后两者中较晚的时间删除）"],
            ['通过本公司电子邮箱（咨询箱）收到的咨询及其韩语译文、本公司自动发送的回复', '处理完毕后30日（作为争议证据保留的咨询，保存期限与消费者投诉或争议处理记录相同）。未能确认是否已发送的自动回复，自创建之日起7日'],
            ['WhatsApp咨询消息（您发送的消息及其韩语译文、本公司发送的回复）', '咨询处理完毕后30日（作为争议证据保留的咨询，保存期限与消费者投诉或争议处理记录相同）。未发送的回复草稿，自创建之日起7日'],
            ['WhatsApp咨询进行记录（电话号码或用户ID、咨询进行中或已结束的状态、开始及结束时间）及本公司决定不接收其咨询消息的号码或用户ID的记录（不含消息内容）', '没有自动删除的期限。为判断收到的消息是否属于进行中的咨询、并防止您已结束的咨询被重新开启，需要保留这些记录；如您要求删除（第八条），将予以删除。决定不接收的号码或用户ID的记录保留至取消该设置为止'],
            ['通过网站报价咨询表单提交的咨询，以及随受理确认自动发送的回复', '处理完毕后30日'],
            ['网站聊天对话（含AI聊天）', '最后一次对话后1个月'],
            ['评价及社区帖子（正文及照片）', '至注销会员时为止'],
            ['合作方门户的预订（网红姓名、员工电子邮箱、日期及路线）', '行驶结束后1个月（预订变更请求记录为变更完成后1个月）'],
            ['向租车公司及司机提供的信息（第七条）', '行驶结束后1个月'],
            ['本公司服务器中保存的错误记录及AI行程修改请求记录（含您输入的文字）', '记录之日起1个月'],
            ['本公司服务器中保存的请求次数限制及自动回复重复确认记录（经转换的IP地址及电子邮箱、会员编号等用于区分用户的值）', '最后一次记录之日起1至2日'],
            ['保存在各企业的自动收集记录（访问记录、错误记录、访问统计）', '依各企业的政策及设置确定的期限（第六条）'],
          ],
        },
      },
      {
        title: '第四条（个人信息的销毁程序及方法）',
        body: '个人信息的保留期限届满，或处理目的已实现、不再需要该个人信息时，本公司将立即销毁该个人信息。',
        list: [
          '销毁程序：选出已超过第三条表中期限的个人信息，并立即删除。',
          '依法保存：第三条表中依法需保存的信息（合同及付款记录、投诉及争议处理记录、标示及广告记录、税务账簿）将与其他个人信息分开保管，仅在该表所列期限内保存，期满后销毁。',
          '销毁方法：电子文件以无法恢复的方式删除（备份及您上传的文件，在下一项所述7日届满之后）。本公司不以纸质形式保存个人信息。',
          '备份：为从系统故障中恢复，本公司每日备份整个数据库，每份备份保存7日。依照本政策删除的信息，在该备份被删除之前（最长7日）可能仍留在备份中。备份仅用于故障恢复；如需恢复备份，将再次删除因保存期限届满或您要求删除（第八条）而已删除的信息。您上传的文件（免费AI行程申请的收据文件、评价照片、社区帖子的照片）自删除之日起7日内同样处于可恢复状态，此后无法恢复。仅在找回因误操作或故障而被删除的文件时，才会恢复已删除的文件；因保存期限届满或您要求删除（第八条）而删除的文件不予恢复。',
        ],
      },
      {
        title: '第五条（个人信息处理业务的委托）',
        body: '为顺利提供服务，本公司将个人信息处理业务委托如下。委托业务内容或受托方发生变更时，本公司将通过本隐私政策告知。',
        list: [
          'Google LLC：会员登录、预订及行程信息与评价照片的存储、预订通知邮件发送、预订管理台账及使用趋势统计（Google表格）、AI行程的制定及修改、翻译（咨询内容、邮件、WhatsApp咨询消息、评价及社区帖子）、聊天咨询、读取合作方门户的日程文本、撰写WhatsApp咨询的回复草稿及选择自动回复所用的说明、咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择、从您粘贴的链接或店名中查找地点（无法使用Claude时使用Gemini）、访问统计（经同意时）、派车页面的登录及派车记录的存储、在Chrome等浏览器中接收的派车通知的传送',
          'Anthropic PBC：AI行程的制定及修改、翻译（咨询内容、邮件、WhatsApp咨询消息、评价及社区帖子）、聊天咨询、读取合作方门户的日程文本、撰写WhatsApp咨询的回复草稿及选择自动回复所用的说明、咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择、从您粘贴的链接或店名中查找地点（Claude，优先使用）',
          'Vercel Inc.：网站及服务器运营、不使用Cookie的访问计数',
          'PayPal Pte. Ltd.：支付处理及退款',
          'Inngest Inc.：AI行程制定后的收尾处理',
          'Functional Software, Inc.（Sentry）：服务错误排查',
          'Telegram Messenger Inc.：向本公司运营者发送预订、派车、付款、咨询及社区帖子审核通知，中转网站聊天咨询，向租车公司及司机发送派车请求',
          'Discord Inc.：向本公司运营者发送预订、派车、付款及咨询通知（不发送姓名、联系方式、电子邮箱、地址及需求）',
          "Apple Inc.：传送在iPhone、iPad及Safari上接收的派车通知",
          'WhatsApp LLC（Meta旗下）：接收WhatsApp咨询消息及发送回复（WhatsApp Business Platform）',
          'PostHog Inc.：访问统计（经同意时）',
          'Plus Five Five, Inc.（Resend）：发送预订通知邮件等自动邮件',
          'Namecheap, Inc.：将发送至本公司域名邮箱（@cocotripkr.com）的邮件转发至本公司Gmail',
        ],
        footer: '路线查询及地图：向Naver Cloud、TMAP及ODsay仅发送查询路线所需的地址和坐标，不发送姓名及联系方式。Naver地图由您的浏览器直接从Naver加载，届时Naver会收到您的访问IP、浏览器信息及所浏览页面的地址。旅游、行程、行程规划、共享路线及合作方门户页面中显示的地图底图图片（地图瓦片）由您的浏览器直接从CARTO加载；这些地图换用新底图后，改从OpenFreeMap加载。届时CARTO或OpenFreeMap会收到您的访问IP、浏览器信息及所浏览的地图范围，但不会收到您的姓名及联系方式。发往OpenFreeMap的请求可能经由Cloudflare（美国）。上述企业载于第六条。Google钱包：您点击预订确认邮件中的Google钱包按钮时，您的浏览器会将卡片信息发送给Google。Google也会将这些信息用于其自身服务，因此不属于委托，适用第六条及第七条。必去地点：为读取您粘贴的链接，本公司服务器可能会请求TikTok、YouTube、Google地图及Instagram（Meta）的公开链接预览地址，并用找到的地点名称在Naver上搜索。不发送姓名及联系方式，也不保存您粘贴的链接和文字。仅将您加入的地点与行程一起保存。派车页面：司机在派车页面点击KakaoMap或Naver地图按钮时，页面上显示的该地点文字会由司机的浏览器直接发送至Kakao或Naver。不点击则不会发送，且不包含姓名及联系方式。如在Edge或Firefox等其他浏览器中开启派车通知，通知会经过该浏览器公司的服务器。',
      },
      {
        title: '第六条（个人信息的跨境转移）',
        body: '为提供服务，本公司将个人信息转移至境外，具体如下。履行合同所需的转移，依据韩国《个人信息保护法》第28条之8第1款第3项第1目（在本隐私政策中公开）进行；访问统计（Google Analytics、PostHog）仅在您于Cookie提示中同意后转移；Google钱包卡仅在您点击预订确认邮件中的按钮时转移。不使用Cookie的访问计数（Vercel）由本公司委托运营网站的企业进行；如果您关闭Cookie提示或在设置中不允许，此后将不再转移，且如果您设备的时区在欧洲，仅在您同意后才会转移。',
        table: {
          head: ['接收方（联系方式）', '转移国家', '转移时间及方式', '转移项目', '使用目的', '保留及使用期限'],
          rows: [
            ['Google LLC（googlekrsupport@google.com）', '美国', '使用服务时通过网络传输', '第一条所列全部个人信息', '登录、信息存储、邮件发送、预订管理台账及使用趋势统计（Google表格）、访问统计（经同意时）、派车页面的登录及派车记录的存储、在Chrome等浏览器中接收的派车通知的传送（接收通知的地址、发送时间、加密后的通知内容）', '第三条规定的期限（数据库备份及已删除的您上传的文件依第四条最多再保留7日）'],
            ['Anthropic PBC（privacy@anthropic.com）', '美国', '使用AI功能时通过网络传输', '姓名、行程信息（日期、城市、人数、住宿地址、航班时间、饮食限制、需求）、AI聊天对话内容、需翻译的咨询内容、评价及社区帖子、合作方门户的日程文本、需分类、自动回复、撰写回复草稿或翻译成韩语的咨询及邮件（发件人姓名及电子邮箱、标题、内容，含客户支持咨询及其备注）、需自动回复、撰写回复草稿或翻译成韩语的WhatsApp咨询消息（您发送的消息及同一咨询中之前的消息和回复）、您粘贴的链接和文字（视频标题、说明及帖子文案）以及您输入的店名','AI行程的制定及修改、翻译（咨询内容、邮件、WhatsApp咨询消息、评价及社区帖子）、聊天咨询、读取合作方门户的日程文本、撰写WhatsApp咨询的回复草稿及选择自动回复所用的说明、咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择、从您粘贴的链接或店名中查找地点（Claude，优先使用）。不将客户信息用于AI训练。', '处理后按接收方政策规定的期限'],
            ['Google LLC — Gemini（googlekrsupport@google.com）', '美国', '无法使用Claude时通过网络传输', '与Claude相同的项目', 'AI行程的制定及修改、翻译（咨询内容、邮件、WhatsApp咨询消息、评价及社区帖子）、聊天咨询、读取合作方门户的日程文本、撰写WhatsApp咨询的回复草稿及选择自动回复所用的说明、咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择、从您粘贴的链接或店名中查找地点（付费连接）。不将客户信息用于AI训练。', '处理后按接收方政策规定的期限'],
            ['Google LLC — Google钱包（googlekrsupport@google.com）', '美国（Google仅说明其在世界多个国家的服务器上处理数据）', '您点击预订确认邮件中的"Add to Google Wallet"按钮时，从您的浏览器通过网络传输（本公司服务器不会向Google钱包另行发送）', '姓名、预订编号、产品名称、人数、旅行日期、接送或出发时间（如已选择）、预估价结算说明（仅限按预估价支付的预订），以及根据预订编号或PayPal订单编号生成的二维码和卡片识别编号', '将移动端预订确认卡保存并显示在您的Google钱包中。根据Google Wallet API服务条款，Google也可能将收到的信息用于提供和改进其服务。', '按接收方政策规定的期限'],
            ['Vercel Inc.（privacy@vercel.com）', '美国（服务器：华盛顿特区）', '使用服务时通过网络传输', '使用服务过程中传输的个人信息、访问记录（IP地址等）、访问计数项目（第十条）', '网站及服务器运营、不使用Cookie的访问计数', '处理后按接收方政策规定的期限'],
            ['PayPal Pte. Ltd.（韩国境内代理人：PayPal Korea Services LLC，首尔特别市江南区永东大路511 Trade Tower 27、30层，+82-2-737-5775，skrprivacy@paypal.com）', '新加坡', '付款及退款时通过网络传输', '付款金额、订单内容（产品、日期、人数）、退款内容', '支付处理及退款', '第三条规定的期限（PayPal依法另行保存的记录按PayPal的政策处理）'],
            ['Inngest Inc.（600 California St, Suite 1200, San Francisco, CA 94109, USA；hello@inngest.com）', '美国', '生成AI行程后通过网络传输', '姓名、电子邮箱、会员编号、行程信息（日期、城市、人数、住宿地址、到达及出发机场、航班时间、饮食限制、旅行偏好、需求）、加入“必去地点”的地点（名称、地址、地图位置）、AI生成的行程、PayPal订单号、优惠券代码', 'AI行程制定后的收尾处理', '处理后按接收方政策规定的期限'],
            ['Functional Software, Inc.（Sentry）（compliance@sentry.io）', '存储于德国（法兰克福）；公司位于美国', '发生错误时通过网络传输', '错误内容、发生错误的页面地址、设备及浏览器信息、访问IP信息、部分错误记录中的会员编号及账号电子邮箱', '服务错误排查', '按接收方政策规定的期限'],
            ['Telegram Messenger Inc.（欧盟代表EDPO的申请表单：edpo.com/telegram-gdpr-data-request）', '其隐私政策未载明国家', '发送通知或聊天消息时通过网络传输', '姓名、电子邮箱、电话号码、WhatsApp账号、预订编号及预订内容（产品、日期、人数、车型）、上车及下车地点、航班号、航站楼及行李件数、备注及需求、付款金额、优惠券及PayPal交易编号、报价咨询内容（原文及译文）、网站聊天对话、合作方门户的预订（预订人电子邮箱、日期及路线）、待审核社区帖子的标题及作者电子邮箱', '向本公司运营者发送预订、派车、付款、咨询及社区帖子审核通知，中转网站聊天咨询，向租车公司及司机发送派车请求', '第三条规定的期限'],
            ['Discord Inc.（privacy@discord.com）', '美国', '产生通知时通过网络传输', '预订编号、PayPal订单号、产品、使用日期及时间、人数、车型、付款及退款金额、预订及付款的处理状态', '向本公司运营者发送预订、派车、付款及咨询通知', '第三条规定的期限'],
            ["Apple Inc.（apple.com/legal/privacy/contact）", "美国", "司机或合作公司负责人在iPhone、iPad或Safari上开启派车通知后，发送通知时通过网络传输", "接收通知的地址、发送时间、加密后的通知内容（Apple无法读取）", "传送派车通知", "按该企业政策规定的期限"],
            ['WhatsApp LLC（Meta旗下）（个人信息咨询：whatsapp.com/legal/privacy-policy）', '美国', '您发送WhatsApp咨询消息时及本公司发送回复时，经由WhatsApp（Meta）服务器通过网络传输', 'WhatsApp电话号码或用户ID、咨询消息及回复内容、发送时间', '接收WhatsApp咨询消息及发送回复（WhatsApp Business Platform）', '处理后按接收方政策规定的期限'],
            ['PostHog Inc.（privacy@posthog.com）', '美国', '在Cookie提示中同意后访问时通过网络传输', '浏览的页面、点击的按钮及到达的步骤、设备及浏览器信息、Cookie ID、访问IP信息', '访问统计', '按接收方政策规定的期限'],
            ['CartoDB Inc. — CARTO（legal@carto.com）', '美国', '显示旅游、行程、行程规划、共享路线及合作方门户页面中的地图时，从您的浏览器通过网络传输（本公司服务器不会另行发送）', '访问IP地址、浏览器信息、所浏览的地图范围', '显示地图底图图片（地图瓦片）', 'CARTO删除IP地址末段后保存30日'],
            ['Hyperknot Software Kft. — OpenFreeMap（info@openfreemap.org）', '未载明服务器所在国家（公司位于匈牙利）；请求可能经由Cloudflare, Inc.（美国）', '同一地图换用OpenFreeMap后，显示该地图时从您的浏览器通过网络传输（本公司服务器不会另行发送）', '访问IP地址、浏览器信息、所浏览的地图范围', '显示同一地图的新底图图片（地图瓦片）', '按接收方规定的期限（其服务条款未载明期限）'],
            ['Plus Five Five, Inc. — Resend（support@resend.com）', '美国', '发送邮件时通过网络传输', '收件人电子邮箱地址及邮件内容（姓名、电话号码、预订编号、支付交易编号、产品、日期、人数、上车地点、下车地点、车辆、司机的姓名和手机号码、支付金额、航班号、航站楼及行李件数（机场接送预订）、您填写的需求备注、行程、凭证文件、预订管理及Google钱包链接、变更、取消及退款通知、结算明细、咨询回复等）', '发送预订通知邮件等自动邮件', '发送记录保存30日（免费方案；其他按接收方规定的期限）'],
            ['Namecheap, Inc. — 邮件转发（dpo@namecheap.com）', '美国', '您向本公司域名邮箱（@cocotripkr.com）发送邮件时通过网络传输', '发件人电子邮箱地址及姓名（邮件中载明时）、邮件内容及附件', '将发送至本公司域名邮箱的邮件转发至本公司Gmail', '按Namecheap隐私政策规定的期限（未单独载明免费邮件转发的保存期限）'],
          ],
        },
        contacts: [
          { label: '拒绝转移的方法及后果', value: '您可通过电子邮件联系第十一条的保护负责人，拒绝个人信息跨境转移。但上述企业是登录、预订、付款、制定行程及显示地图所必需的，拒绝后将无法使用相关服务。Google钱包仅在您点击邮件中的按钮时才会转移，不点击也不影响您使用服务。WhatsApp咨询仅在您通过WhatsApp发送消息时才会转移。未发送开始消息而发来的消息同样会经由WhatsApp（Meta）服务器到达本公司服务器，但除您点击开始按钮或本公司直接接收并回复的情形（第一条）外，不予保存。您也可以通过电子邮件咨询。访问统计（Google Analytics、PostHog）可随时在"Cookie 与分析设置"中拒绝，拒绝后不影响服务的使用。不使用Cookie的访问计数也可在同一设置中拒绝。仅在您向本公司域名邮箱（@cocotripkr.com）发送邮件时才会转移至Namecheap。您可改为发送至本公司Gmail邮箱（cocotripkr@gmail.com），不影响您使用服务。派车通知在未于派车页面开启时不会转移，不开启也不影响接收派车。' },
        ],
        footer: '联系用即时通讯软件：本公司通过您选择的即时通讯软件与您联系。对话内容保存在该软件公司的服务器上，并适用该公司的隐私政策。',
        footerList: [
          'WhatsApp：WhatsApp LLC（Meta旗下，美国）',
          'KakaoTalk：Kakao Corp.（韩国）',
          'LINE：LY Corporation（日本）',
          '微信（WeChat）：WeChat International Pte. Ltd.（腾讯旗下，新加坡）。中国大陆的微信（Weixin）：深圳市腾讯计算机系统有限公司（Shenzhen Tencent Computer Systems Company Limited，中国）',
        ],
      },
      {
        title: '第七条（向第三方提供个人信息）',
        body: '本公司仅在您同意或法律有特别规定等情形下向第三方提供个人信息。预订车辆时，本公司在征得您同意后按以下方式提供。',
        list: [
          '接收方：收到您预订派车请求的租车公司及其司机。派车请求可以发送给一家或多家租车公司，由接受请求的公司负责该预订。如需了解被指派公司的名称，请与我们联系。',
          '提供目的：提供接送、出行等您预订的车辆服务',
          '提供项目：预订编号、产品、车型、使用日期及时间、人数、上车及下车地点、（机场接送时）航班号、航站楼、行李件数、（司机举接机牌时）仅向负责该预订的司机提供接机牌上的姓名、（本公司认为行驶所需时）仅向接受派车的司机提供客人的姓名及联系方式（电话号码、即时通讯软件账号）、需求',
          '保留及使用期限：行驶结束后1个月。派车请求通过KakaoTalk等即时通讯软件发送，本公司会请接收的租车公司及司机在行驶结束后1个月内删除预订信息。对话也可能保留在该即时通讯软件公司的服务器上。对受邀司机也会通过本公司的派车页面发送。司机接受之前仅显示日期和时间、人数及地区名称，演唱会专车还会显示场馆名称。其他准确地点及客人的联系方式仅向接受派车的司机显示。',
          '您可以拒绝同意，但拒绝后将无法预订车辆。',
          "司机的联系方式：依第一条保存了手机号码的司机接受派车后，本公司自出发前一天傍晚起至上车前，可能通过邮件将该司机的姓名、手机号码及车辆告知预订该行程的客人，以便客人与接送的司机联系。该邮件会保留在客人的邮箱中，直至客人自行删除。不希望如此的司机可以不接受派车。",
        ],
        footer: 'Google钱包卡：仅在您点击预订确认邮件中的"Add to Google Wallet"按钮时向Google LLC（美国）提供。Google也可能将这些信息用于提供和改进其自身服务，因此属于提供而非委托，提供的项目、目的及期限与第六条表中Google钱包一行相同。不点击也不影响您使用服务。',
      },
      {
        title: '第八条（信息主体的权利、义务及行使方法）',
        body: '您可随时向本公司要求查阅、更正、删除个人信息或停止处理，也可撤回同意。',
        list: [
          '查阅：您可以查看本公司持有的您的个人信息及其处理情况。',
          '更正及删除：您可以要求更正有误的个人信息或删除个人信息。但其他法律法规规定需保存的个人信息不得要求删除。',
          '停止处理及撤回同意：您可以要求停止处理您的个人信息或撤回同意。在法律法规规定的情形下，本公司可能拒绝该要求，并将告知理由。',
        ],
        footer: '您可通过以下方式行使上述权利：',
        footerList: [
          '请通过电子邮件（cocotripkr@gmail.com）联系第十一条的个人信息保护负责人。本公司将在10日内处理并告知结果。',
          '您也可以通过法定代理人或受委托人等代理人提出要求，此时请一并提交委托书。',
          '本公司将确认提出要求者是否为本人或正当代理人。',
          '请准确填写您本人的个人信息，不得填写他人的个人信息。填写同行者信息时，请事先征得其同意。',
        ],
      },
      {
        title: '第九条（个人信息安全保障措施）',
        body: '本公司为安全处理个人信息，采取以下措施。',
        list: [
          '管理措施：本公司制定并实施个人信息内部管理计划，并每年至少检查一次。处理客户个人信息的人员仅为代表1人。制定行程时会将信息交给AI（Claude；无法使用时为Gemini），这些服务商不会将客户信息用于AI训练（第六条）。',
          '技术措施：网站与服务器之间的所有通信均加密（HTTPS）；通过限制数据库访问权限，会员只能访问本人信息；管理员功能仅限指定账号使用。用于登录管理员页面的Google账号均已开启两步验证。',
          '不保存支付信息及密码：银行卡号等支付信息由PayPal直接处理，登录通过Google、LINE或手机号验证进行，因此本公司不保存此类信息及密码。',
          '物理措施：个人信息主要存储于受托方（Google）的数据中心，该数据中心实行出入管控并对存储数据加密。本公司不以纸质形式保存个人信息。',
        ],
      },
      {
        title: '第十条（Cookie等个人信息自动收集装置的设置、运营及拒绝）',
        body: '本公司使用Cookie及浏览器存储来记住使用服务所需的信息并进行访问统计。Cookie是网站发送至您的浏览器并保存在您设备上的少量信息。',
        list: [
          '必要存储：记住您的登录状态、正在制定的行程和购物车以及语言和Cookie设置。此类存储为使用服务所必需，因此与Cookie设置无关。同意并登录派车页面后，会保存用于识别该浏览器的Cookie 30日（继续使用时重新延长至30日），退出登录时删除。通过派车链接回复的司机的手机上，会保存其本人的姓名和号码以及用于识别接受派车的手机的值，以便下次无需重新输入号码。号码在30日未使用后，下次打开页面时会被删除，本公司仅在第一条所列情形下保存号码本身。',
          '访问统计（Google Analytics、PostHog）：收集浏览的页面、访问来源、点击的按钮及到达的步骤，以及设备和浏览器信息，用于改进服务。仅在您于Cookie提示中选择"同意"时使用。',
          '访问计数（Vercel Web Analytics）：对访问的时间和页面、访问来源（其他网站的地址、推广链接的名称）、国家、地区和城市、设备类型、操作系统和浏览器的类型及版本，以及联系、报价和预订按钮被点击的情况（所在页面和位置）进行计数。不使用Cookie，也不在您的设备上保存任何内容。访问通过由访问信息生成的值加以区分，服务商会在24小时后自动丢弃该访问识别信息。不发送姓名、联系方式、预订内容和行程编号。如果您关闭Cookie提示或在设置中不允许，此后将不再计数；如果您设备的时区在欧洲，仅在您同意后才会计数。',
        ],
        footer: '拒绝方法：',
        footerList: [
          '您可随时在本页顶部的"Cookie 与分析设置"中允许或拒绝访问统计和访问计数，或撤回同意。',
          '您可以在浏览器设置中拒绝保存Cookie或删除已保存的Cookie。但如果连必要存储也加以阻止，登录等部分功能可能无法使用。',
        ],
        seeAlso: { text: '提供访问统计服务的企业及其所在国家，请参阅第六条（个人信息的跨境转移）。', href: '#article-6' },
      },
      {
        title: '第十一条（个人信息保护负责人）',
        body: "本公司为保护客户个人信息并处理与个人信息相关的投诉，指定了以下部门及个人信息保护负责人。",
        contacts: [
          { label: '保护负责人', value: 'Kim Hyemi' },
          { label: '电子邮箱', value: 'cocotripkr@gmail.com' },
        ],
        footer: '如需咨询或举报其他隐私侵权行为，请联系以下机构：',
        footerList: [
          '个人信息侵害举报中心 (privacy.kisa.or.kr / 118)',
          '大检察厅网络调查部 (www.spo.go.kr / 1301)',
          '警察厅网络安全局 (cyberbureau.police.go.kr / 182)',
        ],
      },
      {
        title: '第十二条（隐私政策的变更）',
        body: `本隐私政策自${DATE.zh}起施行。如有变更，将自施行前7日起在本页面提前告知，并在本页面保留以往版本供查阅。`,
        list: [
          `${DATE.zh}：因新开放供受邀司机及合作公司使用的派车页面，在第一条、第二条、第三条、第五条、第六条、第七条、第十条中新增该页面收集的信息、使用目的、保存期限及传送通知的企业（Google、Apple）。在第三条中写明通过派车链接回复的司机的记录及司机约定报酬记录的保存期限。第七条中写明在某些情况下会向接受派车的司机提供客人的姓名及联系方式，以及司机接受之前可以看到的内容。不会从客人的预订中新增收集任何信息。第一条、第二条、第三条、第六条、第七条、第十条：新增自出发前一天傍晚起通过邮件告知客人司机的姓名、手机号码及车辆，以及保存司机号码本身的情形和删除时间。第一条、第三条、第五条、第六条：新增对于通过邮件或网站报价咨询提出的问题，由AI选取本公司预先准备的说明自动回复，以及相关邮件的韩语翻译。因此接收信息的企业没有增加。第五条、第六条：在由AI翻译的内容中新增评价，以便本公司运营者以韩语阅读。第一条、第三条、第六条：新增说明，自该日起，对于未发送开始消息就向WhatsApp咨询发来的消息，在您点击开始按钮之前，也可能直接接收并保存，由AI阅读并立即回复。`,
          `${formatPolicyDate('2026-12-27', 'zh')}：在第五条和第六条中新增接收本公司运营者的预订、派车、付款及咨询通知的Discord Inc.（不发送姓名、联系方式、电子邮箱、地址及需求）。第七条改为派车请求可以发送给一家或多家租车公司，提供项目增加了车型、使用时间，机场接送时还包括航班号、航站楼、行李件数，司机举接机牌时还包括接机牌上的姓名，并写明派车请求通过KakaoTalk等即时通讯软件发送，本公司会请接收的租车公司及司机在行驶结束后1个月内删除预订信息。删除了司机接受或拒绝派车请求时预订信息将从司机聊天窗口中删除的表述，并写明对话也可能保留在该即时通讯软件公司的服务器上。第五条、第六条、第十条：新增不使用Cookie的访问计数（Vercel Web Analytics）。对浏览的页面、访问来源、国家、地区和城市、设备和浏览器的类型，以及联系、报价和预订按钮被点击的情况进行计数。如果您关闭Cookie提示或在设置中不允许，此后将不再计数，且如果您设备的时区在欧洲，仅在您同意后才会计数。第六条、第十条：在经同意时收集的访问统计项目中，新增点击的按钮及到达的步骤。第三条：新增未付款的演唱会专车订单中的酒店名称、地址、电话号码和会员电子邮箱一行（保留期限为演出之日起1个月；仍在确认是否已付款的订单，保留至确认完毕为止）。第一条、第三条、第六条：对于使用WhatsApp用户名且电话号码未传送给本公司的用户，新增在WhatsApp咨询中代替电话号码保存的用户ID（由WhatsApp分配）。第一条、第三条、第五条、第六条：新增将WhatsApp咨询消息翻译成韩语，以及由AI选择本公司预先准备的说明并自动回复的内容（${formatPolicyDate('2026-12-27', 'zh')}起新开始的咨询）。`,
          `${formatPolicyDate('2026-12-17', 'zh')}：在第三条中新增付款后获得的AI行程的预订中旅行准备信息及本公司删除的AI行程的恢复用副本的保存期限，并在第四条中新增数据库备份及已删除文件的保存期限，同时在第六条表中的Google LLC一行注明相同内容。并在第五条和第六条中新增使用AI对咨询及邮件进行分类并撰写回复草稿的内容及为此传送的项目。并在第一条、第三条、第五条和第六条中新增WhatsApp咨询（发送开始消息后24小时内接收的消息）的收集项目及保存期限、传送消息的企业（美国）以及使用AI撰写回复草稿的内容。并在第五条和第六条中新增提供地图底图图片的企业（CARTO，新底图为OpenFreeMap）及其接收的项目。并在第一条、第五条、第六条中新增为查找必去地点而使用您粘贴的链接和店名的方式。并在第五条和第六条中新增发送预订通知邮件等自动邮件的企业（Resend，美国）、转发发送至本公司域名邮箱的邮件的企业（Namecheap，美国）及各企业接收的项目。在第六条Google钱包一行的项目中新增接送或出发时间（如已选择）及预估价结算说明（仅限按预估价支付的预订）。并在第一条、第二条中新增合作住宿二维码卡片或链接中的住宿代码（与预订及付款记录一起保存，仅用于结算介绍费）。并在第九条中新增个人信息内部管理计划，以及用于登录管理员页面的Google账号已开启两步验证的内容。`,
          `${formatPolicyDate('2026-11-30', 'zh')}：新增个人信息销毁、处理委托、跨境转移、向第三方提供、信息主体权利、安全保障措施、Cookie及政策变更条款，并补充了收集项目、处理目的和保存期限。个人信息保护负责人条款由第四条移至第十一条。`,
          '以往版本：打开本页面底部的"查看以往版本的隐私政策"即可查阅。',
        ],
      },
    ],
  },
};

/** Wrapper labels (2026-10-11, home vocabulary) and the upcoming-change notice (2026-11-20). The legal text above is untouched. */
const LABELS: Record<PolicyLang, {
  kicker: string;
  article: string;
  noticeTitle: string;
  notice: (date: string) => string;
  changes: string;
  previous: string;
  until: (date: string) => string;
}> = {
  ko: {
    kicker: '법적 고지',
    article: '조항',
    noticeTitle: '개정 예정 안내',
    notice: (d) => `새 개인정보처리방침은 ${d}부터 시행됩니다. 그 전까지는 이전 판이 적용됩니다.`,
    changes: '바뀌는 점:',
    previous: '이전 개인정보처리방침 보기',
    until: (d) => `${d}까지 적용`,
  },
  en: {
    kicker: 'Legal',
    article: 'Article',
    noticeTitle: 'Upcoming change',
    notice: (d) => `The new Privacy Policy takes effect on ${d}. Until then, the previous version applies.`,
    changes: 'What changes:',
    previous: 'View the previous Privacy Policy',
    until: (d) => `applied until ${d}`,
  },
  ja: {
    kicker: '法的情報',
    article: '条項',
    noticeTitle: '改定予定のお知らせ',
    notice: (d) => `新しいプライバシーポリシーは${d}から施行されます。それまでは以前の版が適用されます。`,
    changes: '主な変更点：',
    previous: '以前のプライバシーポリシーを見る',
    until: (d) => `${d}まで適用`,
  },
  zh: {
    kicker: '法律信息',
    article: '条款',
    noticeTitle: '修订预告',
    notice: (d) => `新的隐私政策自${d}起施行。在此之前适用以往版本。`,
    changes: '主要变更：',
    previous: '查看以往版本的隐私政策',
    until: (d) => `适用至${d}`,
  },
};

const num = (i: number) => String(i + 1).padStart(2, '0');

const PageSection = ({ index, title, chip, wide, children }: { index: number; title: string; chip: string; wide?: boolean; children: ReactNode }) => (
  <section id={`article-${index + 1}`} className="scroll-mt-24 border-t border-ec-line p-5 first:border-t-0 md:p-8">
    <div className="flex items-start justify-between gap-4">
      <h2 className="ec-h3"><span className="ec-figure mr-2">{num(index)}</span>{title}</h2>
      <span className="ec-chip shrink-0">{chip}</span>
    </div>
    <div className={`ec-body mt-4 space-y-4 text-ec-ink-2 ${wide ? '' : 'max-w-[62ch]'}`}>{children}</div>
  </section>
);

/** Table of contents in Home's service-row vocabulary; each row anchors to its article. */
const LegalToc = ({ label, titles, cream }: { label: string; titles: string[]; cream: boolean }) => (
  <nav aria-label={label} className={cream ? 'info-toc' : 'home-dope-services home-dope-rows mt-10'}>
    <ul className={cream ? 'info-toc__list' : 'home-dope-rows__list'}>
      {titles.map((title, i) => (
        <li key={i}>
          <a href={`#article-${i + 1}`} className={cream ? 'info-toc__row' : 'home-dope-row'}>
            <span className={cream ? 'info-toc__num' : 'home-dope-row__title'}>{num(i)}</span>
            <span className={cream ? 'info-toc__title' : 'home-dope-row__desc font-semibold'}>{title}</span>
            <ArrowRight className={cream ? 'info-toc__arrow' : 'home-dope-row__arrow'} aria-hidden />
          </a>
        </li>
      ))}
    </ul>
  </nav>
);

/** Desktop: a real table (a wide one scrolls inside its own box). Phone: one card per row, labelled by the header. */
const PolicyTable = ({ table, isMobile, label, cream }: { table: PolicyTableData; isMobile: boolean; label: string; cream: boolean }) =>
  isMobile ? (
    <div className="space-y-3">
      {table.rows.map((row, r) => (
        <dl key={r} className="space-y-2 rounded-xl border border-ec-line p-4">
          {row.map((cell, c) => (
            <div key={c}>
              <dt className={cream ? 'text-[12px] font-semibold' : 'text-[12px] font-semibold text-white/70'}>{table.head[c]}</dt>
              <dd className={cream ? 'mt-0.5' : 'mt-0.5 text-white/55'}>{cell}</dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  ) : (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      <table className={`w-full border-collapse text-left text-[14px] leading-relaxed ${table.head.length > 3 ? 'min-w-[760px]' : ''}`}>
        <thead>
          <tr>
            {table.head.map((h, i) => (
              <th key={i} scope="col" className="border-b border-ec-line px-2 py-2 align-top font-semibold text-ec-ink">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className="border-b border-ec-line px-2 py-2 align-top">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

/** 4칸 넘는 표가 있는 조항은 글 폭 제한(62ch)을 풀어 표를 넓게 보인다 — 지금 판·이전 판 같이. */
const isWide = (a: PolicyArticle) => (a.table?.head.length || 0) > 3;

const ArticleBody = ({ a, isMobile, cream }: { a: PolicyArticle; isMobile: boolean; cream: boolean }) => {
  const muted = isMobile && !cream ? 'text-white/55' : '';
  return (
    <>
      <p>{a.body}</p>
      {a.list && (
        <ul className={`list-disc list-inside space-y-2 ${muted}`}>
          {a.list.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
      )}
      {a.table && <PolicyTable table={a.table} isMobile={isMobile} label={a.title} cream={cream} />}
      {a.contacts && (
        <ul className={`list-none space-y-2 ${muted}`}>
          {a.contacts.map((c, i) => <li key={i}><strong>{c.label}:</strong> {c.value}</li>)}
        </ul>
      )}
      {a.footer && <p>{a.footer}</p>}
      {a.footerList && (
        <ul className={`list-disc list-inside space-y-2 ${muted}`}>
          {a.footerList.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
      )}
      {a.seeAlso && (
        <p><a href={a.seeAlso.href} className="font-semibold underline underline-offset-4">{a.seeAlso.text}</a></p>
      )}
    </>
  );
};

export default function Privacy() {
  const { language, t, changeLanguage } = useLanguage();
  const isMobile = useIsMobile();
  const lang: PolicyLang = language in CONTENT ? (language as PolicyLang) : 'en';
  const content = CONTENT[lang];
  const labels = LABELS[lang];
  const pending = isRevisionPending();
  const openPrevious = () => {
    const el = document.getElementById('privacy-previous');
    if (el instanceof HTMLDetailsElement) el.open = true;
  };

  usePageMeta({
    title: content.pageTitle,
    description: t.pageMeta?.privacy?.description || 'CocoTrip privacy policy — how we collect, use and protect your personal information.',
  });

  // window, not useLocation: privacy-policy-page.component.test.tsx draws this page outside a router.
  const cream = customerThemeClass(typeof window === 'undefined' ? '' : window.location.pathname) === 'ec-cream';

  return (
    <div className={cream ? 'info-legal min-h-screen' : isMobile ? 'm-page' : 'min-h-screen bg-[#0a0b14]'}>
      <Header language={language} t={t} onLanguageChange={changeLanguage} />
      <main className={cream ? 'ec-root info-legal__main' : 'ec-root home-dope home-dope--static'} lang={language}>
        {cream && (
          <PageHead language={language}>
            <p className="ph-eyebrow">{labels.kicker} · {content.pageTitle}</p>
            <h1 className="ph-title">{content.pageTitle}</h1>
          </PageHead>
        )}
        <section className={cream ? 'info-legal__top' : 'border-b border-ec-line bg-ec-sunken'}>
          <div className={cream ? 'ec-container-wide' : 'ec-container-wide py-12 md:py-16'}>
            {!cream && <p className="ec-eyebrow home-dope-eyebrow">{labels.kicker} · {content.pageTitle}</p>}
            {!cream && <h1 className="ec-h2 mt-4">{content.pageTitle}</h1>}

            {/* 개정 예정 안내 — 시행일(한국 시간) 전까지만 보인다. 운영자 결정 2026-11-20: 운영 반영일 + 7일에 시행, 그동안 미리 알림. */}
            {pending && (
              <div role="note" className={cream ? 'info-legal__note' : 'mt-6 max-w-4xl rounded-xl border border-[#B668FC]/40 bg-[#B668FC]/10 p-4 text-[14px] leading-relaxed text-ec-ink-2'}>
                <p className="font-semibold text-ec-ink">{labels.noticeTitle}</p>
                <p className="mt-1">{labels.notice(DATE[lang])}</p>
                <p className="mt-1 whitespace-pre-line">{labels.changes} {content.changeSummary}</p>
                <a href="#privacy-previous" onClick={openPrevious} className="inline-flex min-h-[44px] items-center font-semibold text-ec-ink underline underline-offset-4">
                  {labels.previous}
                </a>
              </div>
            )}

            {/* 🔴 2026-07-30 (P1-1): 쿠키·분석 설정 진입점.
                Footer 에도 넣었지만 **모바일 화면 일부는 Footer 를 렌더하지 않는다**(이 페이지 포함,
                모바일 홈·About 도 마찬가지). 개인정보 처리방침은 쿠키 배너와 모든 푸터가 링크하는
                곳이라, 여기 두면 어느 화면에서든 도달할 수 있다. */}
            <div className="mt-6 flex">
              <CookieSettings className={cream ? 'info-legal__cookie' : 'inline-flex min-h-[44px] items-center rounded-xl border border-[#B668FC]/40 bg-[#B668FC]/10 px-4 text-[13px] font-semibold text-white hover:bg-[#B668FC]/20 transition-colors'} />
            </div>
            <LegalToc label={content.pageTitle} titles={content.articles.map((a) => a.title)} cream={cream} />
          </div>
        </section>
        <div className="ec-container-wide py-12 md:py-16">
          <article className="ec-card max-w-4xl p-0">
            {content.articles.map((a, idx) => (
              <PageSection key={idx} index={idx} title={a.title} chip={labels.article} wide={isWide(a)}>
                <ArticleBody a={a} isMobile={isMobile} cream={cream} />
              </PageSection>
            ))}
          </article>

          {/* 이전 판 — 시행일 전에는 맨 위 판이 적용되고, 그 뒤에도 모든 이전 판을 볼 수 있게 둔다. */}
          {PREVIOUS_VERSIONS.map((v, n) => (
            <details key={v.nextEffective} id={n === 0 ? 'privacy-previous' : undefined} className="ec-card mt-8 max-w-4xl scroll-mt-24 p-5 md:p-8">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-ec-ink">
                {labels.previous} ({labels.until(formatPolicyDate(v.nextEffective, lang, -1))})
              </summary>
              {v.text[lang].articles.map((a, i) => (
                <section key={i} className="mt-6 border-t border-ec-line pt-6">
                  <h3 className="ec-h3">{a.title}</h3>
                  <div className={`ec-body mt-4 space-y-4 text-ec-ink-2 ${isWide(a) ? '' : 'max-w-[62ch]'}`}>
                    <ArticleBody a={a} isMobile={isMobile} cream={cream} />
                  </div>
                </section>
              ))}
            </details>
          ))}
        </div>
      </main>
      {!isMobile && <Footer t={t} />}
    </div>
  );
}
