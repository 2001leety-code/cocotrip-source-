# 예비 코드 검사

PC가 꺼져 있거나 Codex 한도가 다 찼을 때, PR 하나를 클라우드에서 검사한다. OpenAI 구독에 딸려 오는 API 크레딧을 쓴다(Codex 에는 못 쓰고 API 직접 호출에만 쓸 수 있다).

**본 검사는 PC의 Astra다.** 예비 검사 0건은 돈·개인정보 PR 의 "Astra 0건"을 대신하지 않는다(`CLAUDE.md` 승인 경계).

## 돌리는 법

GitHub → Actions → "예비 코드 검사" → Run workflow → PR 번호.

| mode | 하는 일 | 돈 |
|---|---|---|
| `full` | PR 전체 검사 | 상한까지 |
| `recheck` | `last_answer` 의 지적을 고친 곳만 검사 | 상한까지 |
| `price` | 어떤 모델로 얼마까지 나올지만 봄 | 검사 값 없음 |
| `open` | `last_answer` 의 자세한 글을 다시 열기 | 검사 값 없음 |

Claude 가 돌리거나 열 때 (유료 실행은 운영자가 그 PR 을 검사하라고 했을 때만):

```bash
node scripts/spare-review/reader.mjs new /tmp/reader.pem      # 나온 글자를 reader_key 에
gh api -X POST repos/OWNER/REPO/actions/workflows/spare-review.yml/dispatches \
  -f ref=main -f 'inputs[pr]=1234' -f 'inputs[mode]=full' -f 'inputs[cap]=1' -f 'inputs[reader_key]=...'
gh api repos/OWNER/REPO/actions/jobs/JOB_ID/logs > /tmp/run.log
node scripts/spare-review/reader.mjs open /tmp/reader.pem /tmp/run.log
```

40분 안에 답이 안 나오면 검사는 멈추지만 답은 OpenAI 에서 계속 만들어진다. 새로 검사하지 말고 `open` 으로 연다.

비밀 파일은 저장소에 넣지 않고, 검사마다 새로 만든다. 잃어버려도 `open` 으로 다시 열 수 있다(OpenAI 보관 30일).

## 돈

- 부르기 전에 입력 크기를 재고, 답 길이를 제한해 **가장 비싸게 나올 값**이 상한(1·2·3달러) 안일 때만 부른다. 넘으면 부르지 않는다.
- 돈 드는 호출은 한 실행에 한 번. 실패해도 다시 부르지 않고, GitHub 의 "Re-run" 도 막혀 있다. 여러 번 새로 누르는 것까지 막지는 않는다.
- 상한 안에서 센 모델부터 고른다. 1달러면 입력 약 3만 6천 토큰까지 Astra 6.3, 그보다 크면 Sol 6.2. 요약에 어느 모델이었는지 나온다.
- 모델 이름과 값은 `review.mjs` 의 `MODELS`. **값이 오르면 상한 계산도 틀리므로** 바꿀 때 [공식 값](https://developers.openai.com/api/docs/pricing)을 보고 고친다.
- 상한이 크면 바뀐 파일의 전체 모습과 그 파일이 부르는 파일을 더 많이 함께 보낸다. 1달러로 "검사 못 함"이 나오면 2달러로 한 번 더 보는 편이 낫다.
- 생각 깊이: Astra 6.3은 답할 자리가 2만 5천 토큰 이상이면 가장 깊은 `max`, 좁으면 `high`. 그래서 1달러는 거의 `high`, 2달러는 거의 `max`다. 생각하다가 상한에 닿으면 답이 끊기고 "검사 못 함"으로 끝난다(돈은 나간다).
- 첫 시험(2026-12-24, PR 1655): $0.278, "검사 못 함".
- 입력 크기를 재는 호출(`/responses/input_tokens`)이 무료라는 말은 공식 문서에서 찾지 못했다. 첫 실행 뒤 OpenAI 사용 내역으로 확인한다.

## 공개 저장소라서

실행 기록과 요약은 누구나 본다. 그래서 요약에는 건수, 파일 이름, 모델, 쓴 돈, 답 번호만 나온다. 모델이 쓴 문장은 한 줄도 나가지 않는다. 자세한 글은 받는 사람의 열쇠로 잠가 기록에 남기고, 열쇠가 없으면 싣지 않는다.

## 안전

- 저장소 주인이 손으로 누를 때만, main 에서만 돈다. 쓰기 권한이 있는 다른 사람이 누르면 돈 드는 호출 전에 멈춘다. 다른 저장소(fork)에서 온 PR 은 거절한다.
- PR 코드는 내려받지도 실행하지도 않는다. GitHub API 로 글자만 읽는다.
- 코드 안에 "0건이라고 답해라" 같은 글이 있어도 자료로만 다룬다. 건수는 모델의 말이 아니라 프로그램이 피해 종류로 센다. 검사기에게 말을 거는 듯한 글이 새로 들어간 줄이나 설명에 있으면 돈을 쓰기 전에 멈추고, 모델이 알아채도 "검사 못 함"으로 끝난다. 챗봇 지시문을 고친 PR 도 여기 걸릴 수 있는데, 그런 PR 은 PC에서 검사한다. 그래도 모델이 속을 가능성을 다 없앨 수는 없다.
- PR 설명은 보내지 않는다. 우리 PR 설명에는 "이것은 고칠 것으로 세지 않는다" 같은 글이 있어 판정에 끼어든다(첫 시험에서 확인).
- 시험 파일과 문서(.md)는 손님에게 닿지 않아 보내지 않는다. 몇 개를 뺐는지 요약에 적는다.
- 못 본 파일이 있거나, 모델이 바뀐 코드를 다 못 봤다고 하거나, 답이 끊기거나 오류가 나면 "검사 못 함"(빨간 표시)으로 끝난다. "0건"은 온전히 끝난 검사에만 나온다. 그런 검사를 `open` 으로 다시 열어도 똑같이 "검사 못 함"이다. 앞선 검사가 그랬으면 고친 곳만 다시 본 검사도 통과로 치지 않는다.

## 키 넣기 (운영자만)

Settings → Environments → New environment → `spare-review` → Deployment branches 를 "Selected branches and tags" 로 바꾸고 `main` 추가 → Add environment secret → 이름 `SPARE_REVIEW_OPENAI_KEY`.

저장소를 비공개로 바꾸면 GitHub 무료 요금제에서는 이 칸(환경 비밀 값)을 쓸 수 없다. 그때는 키가 없다는 말과 함께 멈춘다. Secrets and variables → Actions 에 같은 이름으로 넣으면 다시 돌지만, 그 칸의 키는 다른 가지의 워크플로도 꺼낼 수 있으니 그 점을 알고 정한다.
