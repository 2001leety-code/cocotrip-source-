/**
 * 런타임 어드민 토글 (어드민 조종석, 2026-06-06) — Firestore admin_config/runtime_flags 읽기/쓰기.
 * 어드민이 Claude/재배포 없이 백엔드 플래그 on/off. 표준 런타임 플래그 패턴 (config doc + 캐시 + fail-safe).
 *
 * 안전 설계:
 *   - fail-safe: 읽기 실패/문서 미존재 → 화이트리스트 default (spec/env 기본값 유지). 장애 시 기존 동작.
 *   - ⚠️ RUNTIME_FLAG_KEYS 화이트리스트만 토글 가능 — 임의 키 쓰기 금지 (원격 제어 surface 보안).
 *   - 백엔드 read 플래그만 (프론트 VITE_ 빌드고정 플래그는 런타임 토글 불가 — 별도 정책).
 */

// 런타임 토글 가능한 백엔드 플래그 (label/desc/default). 신규 플래그는 여기 등록 + 백엔드 read 연결.
export const RUNTIME_FLAG_KEYS = {
  community_report_autohide_enabled: {
    label: '신고된 글 먼저 숨기기',
    desc: '켜면 커뮤니티에서 신고된 글과 댓글을 바로 숨깁니다. 지우지 않으며 관리 › 커뮤니티에서 되돌릴 수 있습니다. 한 번 두기로 하신 글은 다시 신고돼도 그대로 두고, 저절로 숨기는 것은 하루 10건까지입니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  reply_korean_enabled: {
    label: '답장을 한국어로 먼저 보기',
    desc: '켜면 메일·왓츠앱·채팅·문의 답장 화면에서 손님께 나갈 글의 한국어 전체 뜻이 먼저 크게 보이고, 외국어 글은 접혀 있습니다. 한국어로 고치면 AI가 외국어로 바꾼 뒤 그 글을 다시 한국어로 옮겨 보여 줍니다. 저장하거나 보내지는 않습니다. AI 호출이 글마다 한두 번 늘고 하루 상한이 따로 있습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  paypal_money_enabled: {
    label: 'PayPal로 들어온 돈 보기',
    desc: '켜면 전체 메뉴의 돈 갈래에 "PayPal 입금"이 생기고, 날짜와 이름, 금액, 수수료가 보입니다. 읽기만 하고 저장하지 않습니다. PayPal 앱 설정에서 Transaction Search 를 먼저 켜야 합니다. 끄면 메뉴가 없어지고 읽지 않습니다. 기본은 꺼짐.',
    default: false,
  },
  auto_quote_ready_enabled: {
    label: '견적 미리 채우기',
    desc: '켜면 메일, WhatsApp, 사이트 견적 문의에서 값을 물은 글을 5분마다 읽어 "견적과 보증금"에 견적을 미리 채워 둡니다. 손님께는 저절로 나가지 않고, 글을 보고 "이대로 보내기"를 눌러야 나갑니다. 아픈 이야기, 예약한 것을 바꾸는 말, 거래처 메일은 채우지 않습니다. 글은 전화번호와 메일 주소를 가린 뒤 AI(Google)가 읽습니다. "견적과 보증금"도 켜져 있어야 하고, "자동 답장 모두 멈추기"를 켜면 함께 멈춥니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  auto_quote_send_enabled: {
    label: '가격표에 있는 견적 저절로 보내기',
    desc: '켜면 "견적 미리 채우기"가 채운 것 가운데 모든 조건이 맞는 것만 손님께 저절로 나갑니다: 가격표에 있는 길이나 사이트 투어이고, 1~7명, 4일 뒤부터, 그날 다른 예약이 없고, 보낸 사람이 확인된 영어, 일본어, 중국어 문의. 빠진 것이 있으면 한 번만 되묻습니다. 하나라도 어긋나면 지금처럼 눌러 보낼 것으로 남습니다. 하루 20건, 한 손님 하루 한 번까지입니다. 처리방침에 들어가 시행되기 전에는 켜도 나가지 않습니다. "자동 답장 모두 멈추기"를 켜면 함께 멈춥니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  auto_quote_address_enabled: {
    label: '주소로 잰 견적도 저절로 보내기',
    desc: '켜면 가격표에 없어서 주소로 거리를 잰 견적도 저절로 나갑니다. "가격표에 있는 견적 저절로 보내기"가 켜져 있어야 합니다. 꺼 두면 그런 견적은 눌러야 나갑니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  quote_pay_enabled: {
    label: '견적 보증금 링크로 받기',
    desc: '켜면 "견적과 보증금"의 손님 글에 결제 링크가 저절로 들어가고, 손님이 그 링크에서 PayPal 로 보증금을 내면 확인과 예약 등록이 저절로 됩니다. "견적과 보증금" 스위치도 켜져 있어야 하고, 둘 가운데 하나만 꺼도 이미 보낸 링크에서 새로 낼 수 없습니다.',
    default: false,
  },
  deposit_quote_enabled: {
    label: '견적과 보증금',
    desc: '켜면 전체 메뉴에 "견적과 보증금"이 생깁니다. 견적 금액을 보증금과 날마다의 잔금으로 나누고, 손님께 보낼 글을 만들고, 보증금과 현장 잔금을 받은 것을 적습니다. 이 화면은 메일을 보내거나 돈을 움직이지 않습니다. 끄면 화면이 닫히고 적어 둔 것은 그대로 남습니다.',
    default: false,
  },
  control_glance_enabled: {
    label: '새 첫 화면 (정할 것부터)',
    desc: '켜면 관리 앱을 열 때 "정할 것부터" 화면이 먼저 나옵니다. 지금 화면은 없어지지 않고 "자세히 보기"로 들어갑니다. 끄면 다음에 열 때부터 지금 화면으로 돌아갑니다.',
    default: false,
  },
  cron_heartbeat_enabled: {
    label: '자동 작업 기록',
    desc: '켜면 정해진 시각에 도는 작업이 끝날 때마다 "언제 돌았고 잘 끝났는지"를 작업마다 한 줄씩 적습니다(손님 정보는 적지 않음). 관리 첫 화면이 이 기록을 보고 "사이트가 알아서 하고 있어요"라고 말합니다. 꺼져 있으면 아무것도 적지 않고, 작업은 지금과 똑같이 돕니다.',
    default: false,
  },
  dispatch_app_enabled: {
    label: '배차 바로가기 (기사님 구글 로그인과 알림)',
    desc: '켜면 초대한 구글 계정의 기사님이 /driver 에 로그인해 배차 알림을 받고, 번호를 적지 않고 수락합니다. 끄면 화면과 알림이 멈추고, 카카오톡 링크는 켜고 끄는 것과 상관없이 그대로입니다. 켜기 전에 처리방침에 기사님 계정과 알림 항목을 넣어야 합니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  partner_dispatch_enabled: {
    label: '사장님 배차 올리기 (초대한 다른 회사)',
    desc: '켜면 초대할 때 회사 이름을 적은 사장님이 /driver 에서 자기 배차를 올립니다. "배차 바로가기"도 함께 켜져 있어야 합니다. 차와 기사님이 같은 회사인 일만 올릴 수 있습니다. 켜기 전에 국토교통부 답변, 이용 약속, 처리방침을 확인해야 합니다. 끄면 올린 배차의 링크도 모두 닫힙니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  email_ai_draft_enabled: {
    label: '메일 AI 초안',
    desc: '켜면 관리 화면 회사 메일 답장 칸에 "AI 초안" 단추가 동작합니다(제목 + 새 글 앞 1,000자를 AI 에 보냄, 저장·발송 없음, 보내기는 사람 확인 그대로). privacyVersions.ts 의 시행일 당일 한국 시간 0시부터 운영자가 켭니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  food_map_enabled: {
    label: '맛집·카페 지도',
    desc: '켜면 /food-map 화면이 열리고 누구나 맛보기 집을 봅니다. 확인한 집이 40곳을 넘으면 AI 플래너 구매 화면에 "지도 포함" 안내가 붙습니다(가격·결제는 그대로). 확인한 지 45일이 넘은 집은 저절로 숨습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  plan_day_guide_enabled: {
    label: '손님 플랜 새 화면 (하루 안내)',
    desc: '켜면 저장된 플랜이 한 화면씩 넘기는 새 하루 안내로 열리고, 지금의 긴 화면(PDF, 편집)으로 가는 링크가 함께 있습니다. 끄면 손님께는 지금 화면 그대로입니다. 꺼져 있어도 운영자 계정으로 로그인한 본인에게는 새 화면이 열립니다. 켜고 끈 것은 2분 안에 반영되고, 이미 열어 둔 화면은 새로 열어야 바뀝니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  inquiry_auto_ack_enabled: {
    label: '문의 자동 접수확인',
    desc: '켜면 로그인에서 이메일 소유가 확인되고 서버 검증·시간창·일일상한을 모두 통과한 새 문의에만 접수 확인 메일을 보냅니다. 최종 견적 답변은 계속 사람 승인입니다.',
    default: false,
  },
  // ── 저절로 하기 여덟 가지 (2026-12-25 운영자가 준비하기로 정함). 모두 꺼진 채로 나가고, 켜는 날 한 번 더 여쭤본다.
  //    손님·기사님께 나가거나 운영 기록을 바꾸므로 읽을 때는 getFailClosedRuntimeFlag 를 쓴다(읽기 실패 = 꺼짐).
  guest_day_before_enabled: {
    label: '하루 전 안내 메일',
    desc: '켜면 기사님이 수락한 예약의 손님께, 떠나기 전날 저녁 6시에 기사님 이름과 연락처, 만날 곳을 메일로 한 번 보냅니다. 그 뒤 기사님이나 픽업이 바뀌면 고친 메일을 다시 보냅니다(세 번까지). 기사님 전화번호를 모르면 보내지 않고 운영자에게 알립니다. 카카오톡 링크로 수락하는 기사님께는 번호를 손님께 알린다는 말을 보여 드리고, 수락하신 번호를 운행 다음 날까지만 둡니다. 켜기 전에 처리방침에 그 말을 넣고 기사님들께 먼저 말씀드려야 합니다.',
    default: false,
  },
  inquiry_ack_all_guests_enabled: {
    label: '접수 메일을 모든 손님께',
    desc: '켜면 로그인하지 않은 손님께도 견적 문의를 남긴 뒤 5분쯤 안에 "문의가 들어왔어요" 메일을 한 번 보냅니다. 한 주소에 24시간 한 번만 보내고, 하루 전체 한도도 같이 셉니다. "문의 자동 접수확인"도 켜져 있어야 합니다.',
    default: false,
  },
  booking_link_enabled: {
    label: '예약 확인을 PDF 대신 링크로',
    desc: '켜면 예약 확인 메일과 날짜 변경 메일에 PDF 대신 "내 예약 보기" 링크가 나가고, 내 예약의 PDF 받기 단추도 그 화면을 여는 단추로 바뀝니다. 링크로는 예약을 볼 수만 있고 취소하거나 바꿀 수 없으며, 여행이 끝나고 7일 뒤에 닫힙니다. 끄면 다음 메일부터 다시 PDF가 나가고, 이미 보낸 링크는 닫히는 날까지 그대로 열립니다. 링크를 만들 수 없는 예약에는 켜져 있어도 PDF가 나갑니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  learned_answers_enabled: {
    label: '봇이 배운 답 쓰기',
    desc: '켜면 매뉴얼에 답이 없는 질문에, 관리 › 봇 가르치기에서 가르치고 확인하신 답을 봇이 그대로 보냅니다(홈페이지 채팅, 예약 손님 메신저, 왓츠앱). AI는 번호만 고르고 글은 저장된 문장 그대로입니다. 취소·환불, 사고, 보험, 건강 이야기에는 쓰지 않습니다. 끄면 바로 멈추고 전처럼 태윤 님께 넘어갑니다. 가르친 답은 지워지지 않습니다.',
    default: false,
  },
  guest_messenger_enabled: {
    label: '예약 손님 메신저',
    desc: '켜면 예약한 손님의 내 예약 화면과 예약 관리 화면에 "메시지 보내기" 단추가 뜨고, 여행이 끝나고 7일 뒤까지 한 대화로 이야기합니다. AI가 먼저 답하고, 답장을 보내시면 24시간 동안 AI는 쉽니다. 손님이 답장을 안 보면 폰 알림이나 메일로 알립니다(이름과 글은 싣지 않음). 운영에서는 처리방침에 이 대화가 적힌 날(guest-messenger.js MESSENGER_OPEN_DATE)이 지나야 열립니다. 끄면 단추와 대화 화면이 닫히고 대화 기록은 컨트롤에 남습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  chat_ai_rest_enabled: {
    label: '사이트 채팅에서 사람이 답하면 AI 쉬기',
    desc: '켜면 사이트 채팅에서 사람이 답장을 보낸 뒤 24시간 동안 AI가 끼어들지 않습니다. 다쳤거나 기사님이 안 왔다는 글에는 119와 112 안내가 그대로 나갑니다. 컨트롤 웹 채팅에 "AI에게 맡기기" 단추가 함께 뜹니다. 예약 손님 메신저는 이 스위치와 상관없이 늘 쉽니다. 읽기 실패 시 꺼짐(지금처럼 AI가 계속 답함).',
    default: false,
  },
  confirm_mail_auto_resend_enabled: {
    label: '못 간 확인 메일 다시 보내기',
    desc: '켜면 여러 번 해도 못 보낸 예약 확인 메일을 1시간, 6시간, 24시간 뒤에 저절로 다시 보냅니다. 갔는지 알 수 없는 메일은 다시 보내지 않습니다. 메일 주소가 틀렸으면 다시 보내지 않고 운영자에게 알립니다.',
    default: false,
  },
  manual_booking_mails_enabled: {
    label: '손으로 넣은 예약도 안내',
    desc: '켜면 예약 캘린더에 손으로 넣은 확정 예약에도, 손님 이메일, 전화번호와 "직접 연락"을 적어 두었으면 4일 전 안내를 보냅니다. 이름과 주소, 전화번호(나라 번호까지)가 모두 같은 사이트 문의가 있을 때만 보내고, 없으면 보내지 않고 운영자에게 알립니다. "하루 전 안내 메일"도 켜져 있으면 그것도 보냅니다. 다른 판매 사이트에서 온 예약에는 보내지 않습니다. 후기 부탁은 보내지 않습니다(회원만 후기를 쓸 수 있음).',
    default: false,
  },
  driver_auto_next_enabled: {
    label: '다음 기사님께 물어보기',
    desc: '켜면 운영자가 한 분께 배차를 보낸 예약에서 그 기사님이 거절하거나 답이 없을 때, 순서를 정해 둔 다음 기사님께 배차 요청을 보냅니다. 순서는 텔레그램 관리자 봇에서 "기사순서"로 정하고, 순서에 없는 기사님께는 보내지 않습니다. 밤 10시부터 아침 7시까지는 미뤘다가 7시에 보냅니다(출발이 12시간 안이면 바로).',
    default: false,
  },
  driver_change_notice_enabled: {
    label: '기사님께 취소와 변경 알리기',
    desc: '켜면 손님이 예약을 취소하거나 날짜, 항공편, 요청 글을 바꿨을 때와 관리 화면에서 환불·취소했을 때 수락한 기사님께 텔레그램으로 알립니다. 아직 답하지 않은 요청은 거둡니다. 보낼 수 없으면 운영자에게 알립니다. 예약 캘린더에서 표시만 취소로 바꾼 것은 알리지 않습니다.',
    default: false,
  },
  sheet_date_sync_enabled: {
    label: '날짜가 바뀌면 시트에 적을 날짜 알리기',
    desc: '켜면 손님이 날짜를 바꿨을 때 구글 시트를 읽어 보고, 어느 날짜를 무엇으로 고치면 되는지 운영자 알림에 적습니다. 시트는 직접 고치셔야 합니다.',
    default: false,
  },
  auto_complete_rides_enabled: {
    label: '지난 운행을 끝남으로',
    desc: '켜면 여행이 끝난 다음 날 새벽 5시쯤, 확정 예약을 예약 캘린더의 "운행종료"로 바꿉니다. 기사님이 안 정해졌거나 환불이 덜 끝난 예약은 그대로 둡니다. 캘린더에서 되돌릴 수 있고, 되돌린 예약은 다시 바꾸지 않습니다.',
    default: false,
  },
  llm_kill_switch: {
    label: 'LLM 호출 전면 중단 (킬스위치)',
    desc: '켜면 플래너·챗·번역 등 모든 AI(LLM) 호출을 즉시 503 으로 막습니다(공급자 불문). 비용 폭주·사고 시 재배포 없이 사용. 끄면 바로 복구.',
    default: false,
  },
  llm_use_claude: {
    label: 'AI 엔진: Claude 사용 (끄면 Gemini)',
    desc: '켜면 플래너·챗·번역 등 모든 AI 호출을 Claude 로 보냅니다. 끄면 Gemini(기본). Claude 키가 없거나 모델 생성에 실패하면 그 호출은 Gemini 로 처리하고 운영자에게 알립니다. 재배포 없이 새 요청부터 적용(서버 캐시 때문에 통상 30초 이내; 이미 시작된 호출은 그대로 끝납니다).',
    default: false,
  },
  whatsapp_auto_reply_enabled: {
    label: 'WhatsApp 자동 답장',
    desc: '켜면 WhatsApp 상담에서 답이 매뉴얼에 있는 질문에 봇이 바로 답합니다. 가격·예약, 취소·환불, 답이 없는 질문은 봇이 안내만 하고 운영자에게 알립니다. 2026-12-27 0시(한국) 뒤에 시작한 상담에만 답하고, 손님이 사람을 찾거나 운영자가 답장하면 그 상담에서는 멈춥니다. 끄면 새 글부터 바로 멈춥니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  email_auto_reply_enabled: {
    label: '메일 자동 답장',
    desc: '켜면 회사 메일(cocotripkr@gmail.com)로 처음 온 손님 메일 가운데, 매뉴얼에 답이 모두 있는 질문에만 봇이 5분쯤 안에 답합니다. 견적·예약, 취소·환불, 건강, 회사 주소에서 온 메일, 광고와 자동 메일, 이어진 대화, 조금이라도 애매한 것에는 답하지 않고 지금처럼 알림만 갑니다. 한 대화에 한 번만 답합니다. 처리방침에 메일 자동 답장이 들어가고 시행일이 되기 전에는 켜도 답하지 않습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  inquiry_auto_answer_enabled: {
    label: '견적 문의 자동 답',
    desc: '켜면 로그인하고 버스나 맞춤 투어를 문의한 손님의 글에 매뉴얼로 답할 수 있는 질문이 있을 때, 접수 메일 한 통 안에 그 답을 함께 넣습니다. 메일을 따로 더 보내지 않습니다. 로그인하지 않은 손님께는 주소가 맞는지 알 수 없어 접수 확인만 보냅니다. 값과 일정, 취소·환불, 건강 이야기는 넣지 않고 사람이 답합니다. 접수 메일이 켜져 있어야 하고, 처리방침에 들어가 시행되기 전에는 켜도 넣지 않습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  instagram_auto_reply_enabled: {
    label: '인스타그램 쪽지 자동 답장',
    desc: '켜면 인스타그램(cocotripkr) 쪽지 가운데 매뉴얼에 답이 모두 있는 질문과 인사에 봇이 바로 답합니다. 견적·예약, 취소·환불, 건강, 사진, 조금이라도 애매한 것은 답하지 않고 알림만 갑니다. 담당자가 인스타그램 앱에서 답하면 그 대화에서는 24시간 동안 멈춥니다. 인스타그램 연결과 처리방침 시행 전에는 켜도 답하지 않습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  auto_reply_paused: {
    label: '자동 답장 모두 멈추기',
    desc: '켜면 WhatsApp, 메일, 인스타그램, 견적 문의의 자동 답장이 한꺼번에 멈춥니다(각 스위치는 그대로 둡니다). 새 글은 알림만 오고 사람이 답합니다. 홈페이지 채팅은 이 스위치와 상관없습니다.',
    default: false,
  },
  transfer_margin_guard_enabled: {
    label: 'transfer 최소마진 가드',
    desc: '켜면 transfer 결제가 추정원가×배수 미달 시 차단(협의). ⚠️ 원가모델=추정치 — 실 기사일당/연료 교체 후 권장.',
    default: false,
  },
};

const COLLECTION = 'admin_config';
const DOC_ID = 'runtime_flags';
const TTL_MS = 30_000;
let _cache = null;
let _cacheAt = 0;

function defaultsObject() {
  const d = {};
  for (const [k, v] of Object.entries(RUNTIME_FLAG_KEYS)) d[k] = v.default;
  return d;
}

/**
 * 런타임 플래그 읽기 (30s 캐시, fail-safe). 화이트리스트 키만, boolean 만 신뢰.
 * @param {object} adminDb - initAdminDb 결과
 * @returns {Promise<object>} { [flagKey]: boolean }
 */
export async function getRuntimeFlags(adminDb) {
  const now = Date.now();
  if (_cache && now - _cacheAt < TTL_MS) return _cache;
  const defaults = defaultsObject();
  if (!adminDb) return _cache || defaults;
  try {
    const snap = await adminDb.collection(COLLECTION).doc(DOC_ID).get();
    const data = (snap && snap.exists) ? (snap.data() || {}) : {};
    const merged = { ...defaults };
    for (const k of Object.keys(RUNTIME_FLAG_KEYS)) {
      if (typeof data[k] === 'boolean') merged[k] = data[k];
    }
    _cache = merged;
    _cacheAt = now;
    return merged;
  } catch (err) {
    console.warn('[runtime-flags] read 실패 → 기본값(안전) 사용:', err.message);
    return _cache || defaults;
  }
}

/**
 * 외부 자동발송용 무캐시·fail-closed 읽기.
 * 문서 없음, 비 boolean, Firestore 오류는 모두 false이며 과거 캐시를 재사용하지 않는다.
 */
export async function getFailClosedRuntimeFlag(adminDb, key) {
  if (!adminDb || !RUNTIME_FLAG_KEYS[key] || RUNTIME_FLAG_KEYS[key].default !== false) return false;
  try {
    const snap = await adminDb.collection(COLLECTION).doc(DOC_ID).get();
    if (!snap || !snap.exists) return false;
    const data = snap.data() || {};
    return data[key] === true;
  } catch (err) {
    console.warn('[runtime-flags] 외부 자동화 플래그 read 실패 → OFF:', err.message);
    return false;
  }
}

/**
 * 켜는 스위치와 멈추는 스위치를 문서 하나에서 한 번에 읽는다(무캐시). 멈추는 스위치를 따로 읽어 뒤집으면, 못 읽었을 때 "안 멈춤"이 된다.
 * 읽지 못했거나, 켜는 쪽이 true 가 아니거나, 멈추는 쪽이 꺼짐(false 또는 없음)이 아니면 모두 닫힘.
 */
export async function isOnAndNotStopped(adminDb, key, stopKey) {
  if (!adminDb || RUNTIME_FLAG_KEYS[key]?.default !== false || !RUNTIME_FLAG_KEYS[stopKey]) return false;
  try {
    const snap = await adminDb.collection(COLLECTION).doc(DOC_ID).get();
    const data = snap?.exists ? snap.data() || {} : {};
    return data[key] === true && (data[stopKey] === undefined || data[stopKey] === false);
  } catch {
    console.warn('[runtime-flags] 외부 자동화 플래그 read 실패 → OFF');
    return false;
  }
}

/**
 * 런타임 플래그 쓰기 (화이트리스트 + boolean 검증). 캐시 즉시 무효화.
 * @returns {Promise<boolean>} 성공 여부
 */
export async function setRuntimeFlag(adminDb, key, value, byEmail) {
  if (!adminDb || !RUNTIME_FLAG_KEYS[key] || typeof value !== 'boolean') return false;
  const { FieldValue } = await import('firebase-admin/firestore');
  await adminDb.collection(COLLECTION).doc(DOC_ID).set({
    [key]: value,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: byEmail || 'admin',
  }, { merge: true });
  _cache = null; // 즉시 반영 (다음 read 가 fresh)
  _cacheAt = 0;
  return true;
}

/** 테스트용 캐시 리셋 */
export function __resetRuntimeFlagsCache() { _cache = null; _cacheAt = 0; }
