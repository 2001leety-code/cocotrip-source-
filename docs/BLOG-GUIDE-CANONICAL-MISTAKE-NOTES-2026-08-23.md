# 블로그·가이드 대표 원문 오답노트 — 2026-08-23

- 2026-10-02: 승인된 기존 가이드 5개의 확인된 표기·교통 오류만 정정했다.
  망원은 6호선, 성수는 2호선이며 서울숲 수인분당선과 구분한다. 창덕궁,
  황남빵, 화천 산천어 축제의 명칭을 바로잡았다. 기존 slug·공개일·사진·출처는
  유지하고 본문과 목록의 수정일·낱말 수를 함께 맞춘다. 수정일을 고정한 테스트도
  실제 정정 날짜를 확인해야 한다. 이 정정을 전체 본문의 사실 검증 완료로 확대하지 않는다.
- 같은 PR의 전체 CI에서 플래너 미리보기 테스트의 100ms 스크롤 타이머가 검사 환경
  종료 뒤 실행됐다. 해당 테스트는 자동 진행 모의 타이머를 쓰고 종료 때 취소·복원한다.
  제품 코드를 건드리거나 CI 오류를 무시하지 않는다.
- 2026-09-07: 공개 목록과 본문 모듈이 모두 있는 글은 동적 본문을 읽는 잠시 동안도
  `index, follow`를 유지한다. 없는 slug·본문 실패만 `noindex, nofollow`로 닫는다.
  이 회귀는 최종 meta만 보면 놓치므로 MutationObserver로 로딩 전 구간을 전부 기록한다.
- Blogger 공개 피드에 글이 보인다는 사실은 품질 승인 근거가 아니다. 승인 장부나 Brain
  projection manifest가 없으면 감사만 하고 웹 파일을 쓰지 않는다.
- 외부·동기화 HTML을 `dangerouslySetInnerHTML`에 바로 넣지 않는다. import와 브라우저 렌더
  직전에 같은 allowlist로 검사하고, script·handler·위험 URL·form·SVG·style을 막는다.
- 새 글은 `https://cocotripkr.com/guide/<slug>`를 먼저 만든다. 배포 뒤 canonical, sitemap,
  Article JSON-LD, `cocotrip:content-sha256` meta가 같은 URL/hash인지 읽기 전용으로 확인한다.
- `legacy-blogger-guide-import-ledger.json`은 2026-08-22까지의 11건 이관 장부다. cutoff를
  늘려 장기 발행 경로로 재사용하지 않는다.
- 장기 경로는 Brain 최종 본문 → 품질 `pass`·92점 이상 → 운영 승인 → hash 검증 → 웹
  projection 순서다. 이후 Blogger에는 짧은 canonical teaser만 둘 수 있다.
- projection 적용은 기존 slug를 덮어쓰지 않는다. 같은 queueId/hash의 정확히 같은 문서만
  멱등 처리하고, guide JSON·목록·sitemap 중간 오류는 원래 바이트로 되돌린다.
- 2026-10-24: 9/30부터 Brain 일일 뉴스 기사가 Blogger에 올라와 teaser 규칙에서 매일 COLLISION → guide-import-audit
  연속 실패. 링크 수·본문 길이로 "뉴스"를 추측하면 `/guides/x` 오타나 정본 링크가 빠진 긴 가이드까지 숨기므로 쓰지 않는다.
  뉴스로 건너뛰는 글은 검토된 원장 `config/blogger-news-posts.json`(slug + published 연-월) 또는 라벨 `cocotrip-news`만이다.
  둘 다 없으면 계속 COLLISION이고, 원장·라벨이 있어도 `/guide/` 링크가 있으면 teaser로 검사한다. 웹으로 가져오지 않는다.
  Brain 발행기가 라벨을 붙이는 작업은 Brain 레포 별건(운영자 승인)이다.
- 2026-12-08 (운영자 결정 A안): 새 뉴스 글마다 원장을 손으로 채워야 해 audit 가 다시 매일 실패했다. 이제 cutoff 이후 글에
  `/guide/` 링크가 하나도 없으면 원장·라벨 없이 뉴스(`no-guide-link`)로 건너뛴다. `/guides/` 오타 링크가 있으면 숨기지 않고
  teaser 로 검사한다(COLLISION). 알고 받아들인 손실: 정본 링크가 빠진 teaser 도 뉴스로 건너뛴다.
- 2026-12-20: 보류 중인 Blogger 글 7편(시장 글)을 고치자 장부 지문이 어긋나 audit 가 실패했다. 2026-08-22까지 발행돼 장부에
  있는 Blogger 글을 고치면 같은 날 본문을 다시 읽고 `legacy-blogger-guide-import-ledger.json`의 제목·지문·기록자·시각·이유를
  새로 적는다. 보류도 지문만 바꿔 넣지 않는다. 이번에는 3편의 제목 연도를 바로잡았으나 교통 오류와 확인 안 된 시장 이름이
  남아 7편 모두 보류로 두었다. 같은 날 밤 블로그 본문의 그 오류를 고쳐 올리고 장부를 다시 맞췄다.
  보류는 그대로다(주제 중복, 독립 검토 점수 없음).
