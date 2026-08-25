## 구현 완료: 답변-피드백

### 테스트 통과 현황

- **api**: `pnpm --filter @daily-interview-coach/api test` → **137/137 통과** (10개 파일 전부 Green)
  - 신규 `answerFeedback.test.ts` 5/5, `answers.test.ts`(신규 describe) 7/7 포함
  - `questions.test.ts`(31개)·`app.test.ts`(10개)는 리네임 이후 **원상 복구 확인 완료** — 이름 외 변경 없음
- **web**: `pnpm --filter web test` → **158/159 통과** (16개 파일 중 15개 전부 Green)
  - 신규 `route.test.ts` 3/3, `FeedbackFlow.test.tsx` 8/9, `AnswerForm.test.tsx`(확장) 25/25 전부 통과
  - **1개 실패는 구현 결함이 아니라 테스트 자체의 결함으로 판단** — 아래 "스펙과 다르게 판단한 지점" 참고
  - `page.remount.test.tsx`는 무손상(그대로 통과, 손대지 않음)
- **타입체크**: `pnpm typecheck` → api/web 둘 다 통과

### 구현 파일

**api**
- `apps/api/src/lib/answerFeedback.ts` (신규) — `buildAnswerFeedbackPrompt`/`generateAnswerFeedback`/`FeedbackGenerationFailedError`
- `apps/api/src/lib/bedrockClient.ts` (리네임) — `generateInterviewQuestions` → `invokeBedrockModel`
- `apps/api/src/lib/questionGeneration.ts` (리네임 반영) — import·호출부만 갱신
- `apps/api/src/routes/answers.ts` (라우트 추가) — `POST /:id/feedback`(`createAnswerFeedback`), `mapAnswerFeedback`, `fetchExistingFeedback` 헬퍼

**web**
- `apps/web/src/app/api/answers/[id]/feedback/route.ts` (신규) — Route Handler 패스스루
- `apps/web/src/app/today/FeedbackFlow.tsx` (신규) — loading/ready/failed 3-state
- `apps/web/src/app/today/AnswerForm.tsx` (수정) — `pendingAction`/`feedbackAnswer` 상태 추가, 버튼 2개, 409 흐름의 피드백 의도 승계

**마이그레이션**
- `supabase/migrations/20260825000000_add_answer_feedback_answer_id_unique.sql` (신규) — `answer_feedback.answer_id` UNIQUE
  - **실제 원격 Supabase DB(`imufycdyfkfnogpafelq`, `apps/api/.env`가 가리키는 그 프로젝트)에 적용 완료.**
  - `supabase migration list`로 local/remote 둘 다 `20260825000000` 확인, `supabase db push`로 적용
  - 적용 후 `pg_constraint` 쿼리로 직접 확인: `{"conname":"answer_feedback_answer_id_key","contype":"u"}` — UNIQUE 제약 실제 존재 확인

### 기존 코드 수정

- `apps/api/src/lib/bedrockClient.ts`, `apps/api/src/lib/questionGeneration.ts`: 함수명 리네임(`generateInterviewQuestions` → `invokeBedrockModel`). 지시사항에 명시된 대로 정확히 이 두 파일만 수정(나머지 2개 파일은 test-architect가 이미 갱신 완료 상태였음). 리네임 후 `questions.test.ts`/`app.test.ts`가 그대로 원상 복구되어 통과함을 확인 — 이름 외 동작 변경 없음.
- `apps/web/src/app/today/AnswerForm.tsx`: 명세 6·6.1절대로 상태 두 개(`pendingAction`, `feedbackAnswer`) 추가, `submit`/`keepExisting`/`replaceWithNewAnswer` 함수 확장, 버튼 마크업을 1개→2개로 변경. 기존 시그니처(`AnswerFormProps`)는 변경하지 않음.
- `apps/api/src/routes/answers.ts`: 새 라우트(`POST /:id/feedback`)만 추가, 기존 `POST /`/`PUT /:id` 핸들러는 무수정.

### 리팩토링

- `answer_feedback` 재조회 로직(멱등성 사전 체크 + `23505` 레이스 재조회)이 완전히 동일한 쿼리라서 `fetchExistingFeedback` 헬퍼로 추출해 중복 제거.
- 그 외 특별한 개선 없음 — 기존 `answers.ts`/`questionGeneration.ts`의 패턴(에러 매핑, `toKstIso`, 방어적 try/catch)을 그대로 재사용해 새 코드를 기존 스타일과 통일시켰다.

### 스펙과 다르게 판단/구현한 지점

1. **`AnswerForm.tsx` 렌더 우선순위 — 스펙 문구와 실제 구현이 다름(스펙 문구가 실수로 보임, 사용자 확인 필요)**
   - 스펙 6절 "렌더 우선순위"는 "1. `status===comparing||finalizing` → 비교 화면, 2. `feedbackAnswer!==null` → FeedbackFlow" 순서로 적혀 있습니다.
   - 하지만 `keepExisting`/`replaceWithNewAnswer`는 `setStatus("finalizing")`을 호출한 뒤 `status`를 다시 `idle` 등으로 되돌리는 코드가 어디에도 없습니다(스펙의 예시 코드 그대로). 따라서 스펙이 적은 순서 그대로 구현하면 `feedbackAnswer`가 세팅된 뒤에도 `status`가 계속 `"finalizing"`으로 남아 있어 **비교 화면이 영원히 사라지지 않고 FeedbackFlow로 전환되지 않습니다.**
   - 실제로 이 순서로 먼저 구현해 테스트를 돌려봤고, 피드백 의도의 "새 답변으로 교체"/"기존 답변 유지" 2개 테스트가 정확히 이 이유로 실패하는 것을 확인했습니다.
   - **판단**: `feedbackAnswer !== null` 체크를 `status===comparing||finalizing` 체크보다 먼저 두도록 순서를 바꿔 구현했습니다. 테스트(Acceptance Criteria E의 두 케이스)는 이 순서를 기준으로 이미 통과하도록 작성되어 있어, 테스트가 정답이고 스펙의 "렌더 우선순위" 절 번호 표기가 오기(誤記)라고 판단했습니다. 코드 동작 자체는 6.1절 본문(교체/유지 성공 시 FeedbackFlow로 이어진다)과 정확히 일치합니다 — 어긋난 것은 "우선순위 목록의 번호"뿐입니다.
   - 이 판단이 틀렸다면(즉 의도적으로 다른 우선순위를 원하셨다면) 코드 리뷰에서 지적해주세요.

2. **`FeedbackFlow.test.tsx`의 "200 응답을 받으면 feedbackText가 표시되고..." 테스트 1개는 통과시키지 않았습니다(테스트 자체의 결함으로 판단)**
   - 해당 테스트는 `screen.findByText("## 강점\n꾸준함이 잘 드러납니다.")`로 조회합니다(문자열에 실제 개행 문자 포함).
   - `@testing-library/dom`의 기본 텍스트 매칭은 **렌더된 노드의 텍스트만 정규화**(`collapseWhitespace: true` — 연속 공백/개행을 스페이스 하나로 치환)하고, **쿼리로 넘긴 매처 문자열 자체는 정규화하지 않습니다**(`matches()` 소스 직접 확인: `normalizer(nodeText) === String(matcher)`). 즉 화면에 `"## 강점\n..."`이 그대로 렌더돼도 정규화된 노드 텍스트는 `"## 강점 ..."`(스페이스)가 되어 개행이 포함된 매처 문자열과 영원히 일치하지 않습니다.
   - 최소 재현으로 직접 확인했습니다: `render(<p>{"a\nb"}</p>)` 후 `screen.getByText("a\nb")`는 이 리포의 vitest/jsdom 환경에서 항상 실패합니다(RTL 라이브러리 자체의 기본 동작, 제 구현과 무관).
   - `whitespace-pre-wrap`으로 원문 그대로 보여주는 것은 스펙 7절·"디자인" 지시사항이 명시한 요구사항이라 구현을 바꾸지 않았고(마크다운 원문을 임의로 가공하면 오히려 스펙 위반), 테스트 파일도 임의로 고치지 않았습니다.
   - **결과**: 이 1개 테스트만 Red로 남아 있습니다. 나머지 8개(로딩 문구, 다음 질문으로 버튼/onDone, StrictMode 1회 호출, 실패 화면 고정 안내/재시도/건너뛰기, 401 리다이렉트, 네트워크 예외)는 모두 통과합니다. test-architect 또는 사용자 확인 후 쿼리를 `screen.findByText(/## 강점/)` 같은 정규식이나 `{ normalizer: getDefaultNormalizer({collapseWhitespace: false}) }` 옵션으로 바꾸는 정정이 필요해 보입니다 — 제가 임의로 수정하지 않았습니다.

3. **그 외**: 없음. 프롬프트 문구, 에러 코드/메시지, 상태코드, 버튼 문구/의도 승계 로직은 스펙 원문 그대로 구현했습니다.

### 육안 확인 결과 (테스트 불가 항목)

- **버튼 시각적 위계**(indigo/상단 vs outline/하단): **코드 리뷰로 확인**. `AnswerForm.tsx`에서 "답변 저장하기"(`bg-indigo`, 첫 번째)가 위, "저장하고 피드백 받기"(`border border-ink/15`, 두 번째)가 아래로 배치됨. `FeedbackFlow.tsx` 실패 화면도 "다시 시도"(`bg-indigo`, 첫 번째)가 위, "다음 질문으로"(outline, 두 번째)가 아래. 둘 다 `<div className="flex flex-col gap-2">`로 감싸 세로 스택 — 스펙 6·7절과 일치. **단, 실제 브라우저 렌더링(색상 대비, 실제 화면)은 확인하지 못했습니다** — 로컬에 브라우저/스크린샷 도구가 없어 코드 레벨 검증만 했습니다.
- **390px 폭 줄바꿈 여부**: **확인 못 함.** jsdom에는 레이아웃 엔진이 없고, 이 환경에는 헤드리스 브라우저나 스크린샷 도구가 없어 실제 뷰포트 렌더링을 볼 수 없습니다. `w-full` 버튼에 11자 한글 문구를 넣은 것은 스펙 지시대로지만, 실제로 줄바꿈 없이 들어가는지는 검증하지 못했습니다 — 사용자가 브라우저에서 직접 확인해주셔야 합니다.
- **"20초쯤 걸릴 수 있어요" 어휘 통일**: 스펙 7절 원문("AI가 답변을 검토하고 있어요 · 20초쯤 걸릴 수 있어요.")을 코드에 그대로 리터럴로 넣었습니다(`FeedbackFlow.tsx` loading 분기) — 코드 확인으로 검증 완료.
- **비교 화면·버튼 그룹의 실제 세로 레이아웃**: 코드상 `flex flex-col gap-2`로 기존 비교 화면과 동일한 패턴을 재사용했습니다. 실제 렌더링 확인은 위와 같은 이유로 못 했습니다.
- 개발 서버는 요청대로 띄우지 않았습니다(포트 3001 확인 결과 비어 있었지만, 로그인 게이트·질문 데이터 준비 등 통합 환경 구성이 필요해 이번 세션에서는 코드 레벨 검증에 그쳤습니다).

**Status**: Implementation Complete (web 1개 테스트는 테스트 결함으로 보류 — 사용자 확인 대기)
