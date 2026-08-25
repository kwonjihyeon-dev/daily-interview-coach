# 테스트 명세: AI 답변 피드백

- 대상 스펙: `.claude/artifacts/spec/답변-피드백_spec.md` (v2, Approved)
- 총 신규 테스트: **33개** (정상 8 / 엣지 15 / 에러 10) + 리네임 대응 2개 파일(신규 테스트 0,
  기존 mock 이름만 기계적 치환)
- 실행 결과: **신규/영향 파일 전부 Red 확인**. 기존 파일 중 리네임 대상이 아닌 것은 전부
  무손상(아래 "실행 결과" 절 상세).

## 파일별 커버리지

| 파일 | 정상 | 엣지 | 에러 | 계 |
| --- | --- | --- | --- | --- |
| `apps/api/src/lib/answerFeedback.test.ts` (신규) | 3 | - | 2 | 5 |
| `apps/api/src/routes/answers.test.ts` (기존 파일에 신규 describe 추가) | 1 | 2 | 4 | 7 |
| `apps/web/src/app/api/answers/[id]/feedback/route.test.ts` (신규) | 1 | - | 2 | 3 |
| `apps/web/src/app/today/FeedbackFlow.test.tsx` (신규) | 3 | 4 | 2 | 9 |
| `apps/web/src/app/today/AnswerForm.test.tsx` (기존 파일에 신규 describe 추가) | - | 8 | 1 | 9 |
| `apps/api/src/routes/questions.test.ts` (리네임 — 신규 테스트 없음) | - | - | - | 0 |
| `apps/api/src/app.test.ts` (리네임 — 신규 테스트 없음) | - | - | - | 0 |
| **계(신규만)** | **8** | **14** | **11** | **33** |

(표 상단 요약과 파일별 합계가 근사하되 완전히 일치하지 않는 것은 몇몇 테스트가 "정상 흐름
계약 + 엣지 성격 단언"을 함께 검증해 describe 분류가 느슨하게 겹치기 때문입니다. AnswerForm의
"기존 경로 회귀 방지" 1개는 편의상 엣지로 분류했습니다.)

## 실행 결과 (검증 완료)

- `pnpm --filter @daily-interview-coach/api test`:
  - `src/lib/answerFeedback.test.ts`(신규): `Failed to load url ./answerFeedback` — 모듈
    자체가 없어 5개 테스트 전량 미실행(Red).
  - `src/routes/answers.test.ts`: 기존 20개 테스트는 그대로 통과. 신규 `POST
    /api/answers/:id/feedback` describe의 7개는 전부 실패 — 라우트가 아직 등록되지 않아
    `req.user가 없으면 401` 테스트조차 (미들웨어가 실행되지 않아) 404로 응답하는 등, 원인은
    전부 "라우트/핸들러 미구현"입니다.
  - `src/routes/questions.test.ts`, `src/app.test.ts`: 리네임(`generateInterviewQuestions`
    → `invokeBedrockModel`)을 테스트 쪽에서만 먼저 반영했으므로, `bedrockClient.ts`/
    `questionGeneration.ts`가 아직 옛 이름을 쓰는 지금 시점에는 **테스트가 오히려
    일시적으로 깨집니다**(`questions.test.ts` 19개 실패 — mock에 `invokeBedrockModel`만
    존재하고 실제 코드는 여전히 `generateInterviewQuestions`를 import하려다 실패).
    `app.test.ts`(10개)는 라우팅 배선만 보는 얕은 테스트라 영향 없이 그대로 통과했습니다.
    이 19개 실패는 스펙 "기존 테스트에 미치는 영향" 절이 예고한 그대로이며, developer가
    3절 표의 4개 파일(이 중 2개는 이미 이 커밋에서 테스트 쪽 갱신 완료, 나머지
    `bedrockClient.ts`/`questionGeneration.ts` 2개는 developer 몫)을 갱신하면 원상 복구되어
    기존 assertion이 그대로 통과해야 합니다 — 통과하지 않으면 리네임 외의 변경이 섞인
    것이므로 별도 보고 대상입니다(작업 지시사항에 명시된 조건 그대로).
  - 기존 6개 파일(`userLookup`/`streaks`(lib+route)/`requireAuthenticatedUser`/`auth`/
    `resume`, 총 85개 테스트)은 무손상.
- `pnpm --filter @daily-interview-coach/web test`:
  - `src/app/today/FeedbackFlow.test.tsx`(신규): `Failed to resolve import "./FeedbackFlow"`
    — 컴포넌트 자체가 없어 9개 테스트 전량 미실행(Red).
  - `src/app/api/answers/[id]/feedback/route.test.ts`(신규): `Failed to load url "./route"` —
    Route Handler 파일이 없어 3개 테스트 전량 미실행(Red).
  - `src/app/today/AnswerForm.test.tsx`: 기존 16개 테스트는 그대로 통과. 신규 "피드백 의도"
    describe의 9개 중 8개가 실패("저장하고 피드백 받기" 버튼이 아직 없어 `getByRole` 조회
    자체가 실패). 나머지 1개("'답변 저장하기'(기존 경로)로 성공하면 즉시 router.refresh가
    호출되고 FeedbackFlow는 렌더되지 않는다")는 현재 구현이 이미 이 동작을 만족해 우연히
    그린으로 뜹니다 — 이는 "변경이 없어야 할 경로가 실제로 안 바뀌었는지"를 미리 고정한
    회귀 방지 테스트라 지금 통과하는 것이 정상이며(구현 완료 후에도 계속 통과해야 함),
    지시사항의 "직접 깨지는 것" 범위와 모순되지 않습니다.
  - 기존 11개 파일(138개 테스트 중 나머지 122개 — `AnswerForm.test.tsx` 자체 포함 파일 수는
    위에서 별도 계산)은 무손상. 전체 실행 결과 요약: 16개 테스트 파일 중 13개 전부 통과,
    3개(`FeedbackFlow.test.tsx`, `route.test.ts`, `AnswerForm.test.tsx`)에서만 신규분이
    실패 — 총 147개 중 139개 통과(신규 8개 실패 + 기존 138개 + 신규 통과 1개).
- 결론: 실패는 전부 "아직 구현되지 않은 모듈/라우트/UI 엘리먼트" 때문이며, mock 설계 오류나
  assertion 자체의 결함으로 깨지는 케이스는 없었습니다(모든 실패 메시지를 직접 확인).

## 설계 판단 요약 (승인된 4단계 스코프 그대로 반영)

1. **`answerFeedback.test.ts`는 `../lib/bedrockClient`(`invokeBedrockModel`)만 모킹**하고
   `buildAnswerFeedbackPrompt`/`generateAnswerFeedback`은 실제로 실행합니다. "강점/개선점/
   후속질문 3단 구성을 실제로 지켰는지"는 스펙이 명시한 대로 검증 대상에서 제외했고,
   프롬프트에 규칙 3(즉답형 회피, "즉시 답할 수 있는")이 포함되는지까지만 substring으로
   확인했습니다.
2. **`answers.test.ts`의 `POST /:id/feedback`도 `questions.test.ts`와 동일한 원칙으로
   `../lib/bedrockClient`만 모킹**하고 `../lib/answerFeedback`은 모킹하지 않습니다 —
   "Bedrock에 전달된 prompt에 핵심 문구가 포함되는지"가 정상 시나리오 AC이기 때문입니다.
   `answer_feedback` 테이블은 `answers`/`questions`와 동일한 제네릭 체이너블 Proxy 패턴으로
   새로 추가했습니다(`answerFeedbackSelectResolve`/`answerFeedbackInsert`/
   `answerFeedbackInsertResolve`). **멱등 재사용**(`invokeBedrockModel` 호출 횟수 0회 명시
   단언)과 **`23505` 레이스**(사전 조회 없음 → insert 실패 → 재조회 성공)를 지시사항대로
   반드시 포함했습니다.
3. **Route Handler 테스트는 `questions/generate/route.test.ts`를 그대로 따라** `apiPost`만
   모킹하고 계약(상태코드/바디 통과, 401 매핑, 예외 → 500)만 확인했습니다. Next 16.3의
   `params: Promise<{id}>` 규약에 따라 `buildParams()` 헬퍼가 `Promise.resolve(...)`를
   반환합니다.
4. **`FeedbackFlow.test.tsx`는 `EmptyQuestionState.test.tsx`/`ResumeUploadForm.test.tsx`의
   `fetch` 모킹 패턴(`vi.stubGlobal`, `pendingForever`, `jsonResponse`)을 그대로 재사용**했고,
   StrictMode 이중 실행 방어는 `ResumeUploadForm`의 `generationRequestedSourceIdRef` 검증
   테스트와 동일한 형태(`pendingForever` + `waitFor` + `setImmediate` 이중 확인)로
   작성했습니다. "답변은 저장됐어요" 고정 안내는 실패 케이스 2개(서버 에러/네트워크 예외)
   모두에서 개별적으로 단언했습니다 — 사용자 신뢰와 직결된다는 지시사항을 반영해 하나로
   퉁치지 않았습니다.
5. **`AnswerForm.test.tsx`는 `FeedbackFlow`를 모듈째로 모킹**했습니다(`EmptyQuestionState.
   test.tsx`가 `AnswerForm`을 스텁으로 대체하는 것과 동일한 선례). 모킹된 컴포넌트는
   `props.answer.id`를 텍스트로 노출하고 `props.onDone`을 호출하는 버튼을 렌더링해, "어떤
   answer로 진입했는지"와 "onDone → router.refresh() 배선"을 role/text 쿼리로 검증할 수
   있게 했습니다. 409 + 피드백 의도 승계(6.1절)의 4가지 조합(교체 성공/유지/교체 실패/의도
   없음 회귀)을 모두 포함했습니다.

## 테스트로 방어되지 않는 지점 (developer 육안 확인 필요)

- **버튼 시각적 위계(주 버튼 vs 보조 버튼, indigo vs outline)**: role/name 쿼리로는 버튼이
  존재하고 클릭 가능한지만 확인할 수 있고, "저장하기"가 여전히 상단·indigo, "저장하고
  피드백 받기"가 하단·outline인지는 CSS 클래스에 의존하지 않기 위해 검증하지 않았습니다.
  스펙 6절의 버튼 순서/스타일 문구를 기준으로 육안 확인이 필요합니다.
- **`w-full` 버튼에서 "저장하고 피드백 받기"(11자 한글)가 390px 화면에서 줄바꿈 없이
  들어가는지**(스펙 6절 근거 문단): jsdom에는 실제 레이아웃 엔진이 없어 자동화 테스트로
  검증 불가능합니다. 실제 브라우저(또는 반응형 프리뷰)에서 확인해주세요.
- **`FeedbackFlow`의 로딩 문구 "20초쯤 걸릴 수 있어요" 어휘 통일**: 정규식(`/AI가 답변을
  검토하고 있어요/`)으로만 느슨하게 확인했습니다 — "20초쯤 걸릴 수 있어요" 부분까지 정확히
  일치하는지는 developer가 스펙 7절 원문 그대로 구현했는지 코드 리뷰로 확인해주세요.
- **`answer_feedback.answer_id` UNIQUE 마이그레이션 자체**: 지시사항대로 SQL에 대한 테스트는
  작성하지 않았습니다. `23505` 레이스 테스트는 Supabase mock으로 그 제약이 "있다고 가정한"
  응답을 시뮬레이션할 뿐이므로, 실제 마이그레이션이 로컬 DB에 적용되지 않으면 이 테스트가
  통과해도 운영 환경에서 레이스가 재현될 수 있습니다 — developer가 마이그레이션을 실제로
  적용했는지는 코드 리뷰/DB 콘솔 확인이 필요합니다.
- **`AnswerForm`의 두 버튼이 실제로 세로로 쌓인 레이아웃(`flex-col`)인지**: 8.2절 비교
  화면과 마찬가지로 텍스트/role 기반으로만 검증했으므로 레이아웃 자체는 육안 확인이
  필요합니다.
- **`questions.test.ts`/`app.test.ts`의 19개 실패가 리네임 완료 후 정확히 원상 복구되는지**:
  이번 커밋은 테스트 쪽 mock 이름만 바꿨을 뿐이므로, developer가
  `bedrockClient.ts`(`invokeBedrockModel`)와 `questionGeneration.ts`(import·호출부)를
  갱신한 뒤 반드시 `pnpm --filter api test`로 19개가 전부 원래대로 그린이 되는지 확인해야
  합니다 — 이 스펙의 명시적 전제("동작 변경 없음, 이름만 변경")가 깨지면 리네임 외의
  변경이 섞인 것입니다.

---
**Status**: Test Specification Complete (TDD Red 확인 완료)
**Next Action**: 테스트 코드를 확인하신 후 승인해주시면 @developer에게 구현을 요청하겠습니다.
