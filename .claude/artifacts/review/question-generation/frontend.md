# 오늘의 질문 노출 프론트엔드 — 핵심 로직

- **목적**: 결함 찾기(audit)가 아니라 **이해(comprehension)** — `/today` 페이지가 질문을 어떻게 가져오고, 소진 상태를 어떻게 처리하는지 지도 그리기
- **대상 파일**: `apps/web/src/app/today/page.tsx`, `EmptyQuestionState.tsx`, `QuestionCard.tsx`
- **관련 스펙**: `질문-생성_spec.md`(v2) "프론트엔드 — 신규 /today 페이지" 절, `클라이언트-데이터-계층-전환_spec.md`
- **연결점**: `resume-upload/ui.md`의 `proceedToToday()`가 여기로 이동시킴 / `question-generation/backend.md`의 `GET·POST /api/questions`를 호출
- **범위 주의**: `/today`에는 이후 **답변 저장 기능**(`AnswerForm.tsx`, 스트릭 배지)이 얹혔다. 이 문서는 **질문 노출·재생성**만 다루고, 답변 흐름은 `답변-저장_spec.md`를 참고할 것
- **줄 번호는 적지 않는다** — 코드가 바뀔 때 조용히 낡기 때문(`resume-upload/ui.md`와 같은 방침)

## 1. `page.tsx`는 Server Component — 서버에서 먼저 질문을 가져온다

`apiGet("/api/questions/today", ...)`와 `apiGet("/api/streaks/me", ...)`를 **`Promise.all`로 병렬** 호출한 뒤 분기한다:

```
unauthenticated → redirect(gate 페이지)
!response.ok    → 에러 문구만 렌더
question === null → <EmptyQuestionState /> (질문 소진, Client Component에 위임)
question 있음   → <QuestionCard>{<AnswerForm />}</QuestionCard>
```

**스트릭 조회 실패는 페이지 전체를 죽이지 않는다.** 배지 자리만 "스트릭 정보를 불러오지 못했습니다"로 대체하고 질문·답변 흐름은 그대로 진행한다 — 부가 기능 실패가 핵심 기능을 막지 않게 한 의도적 설계다. 질문 조회 실패는 반대로 에러 문구로 화면을 대체한다(그게 이 페이지의 존재 이유니까).

`QuestionCard`는 `children`을 받으면 질문 아래에 절취선(`.perforation`)을 긋고 이어 붙인다. `page.tsx`와 `EmptyQuestionState` 양쪽이 질문을 그려야 해서 공유하는 표시 전용 컴포넌트다.

## 2. 핵심 포인트 — 질문 소진 감지와 재생성은 서로 다른 컴포넌트가 처리

소진 여부는 **서버 컴포넌트가 최초 진입 시점에** 판단하지만(`body.question === null`), 실제 재생성은 **클라이언트 컴포넌트**(`EmptyQuestionState`)가 별도 라운드트립으로 처리한다. 서버 컴포넌트는 재생성 완료를 기다리지 않는다.

- `EmptyQuestionState`는 `apiClient.ts`가 `import "server-only"`라 사용할 수 없으므로, apps/web 자체의 **Route Handler**(`POST /api/questions/generate`, 상대경로)를 거친다. 브라우저가 `apps/api`를 직접 부르지 않으므로 `credentials:"include"`도 필요 없다 — 동일 출처라 쿠키가 기본으로 실린다.
- 질문 생성만 Route Handler인 이유는 **Bedrock 호출이 수십 초**라서다. Server Action은 클라이언트당 직렬 처리되므로, 여기에 넣으면 생성이 도는 동안 같은 탭의 다른 액션(예: 답변 저장)이 전부 대기한다(`클라이언트-데이터-계층-전환_spec.md` 설계 판단 3).

## 3. 핵심 포인트 — "다시 시도"는 `GET /today` 재호출이 아니다

`EmptyQuestionState`의 "다시 시도" 버튼은 `POST /api/questions/generate`를 **`sourceId` 없이(`{}`)** 직접 호출한다(v2 확정 지침). 별도로 `GET /today`를 다시 부르지 않는다.

- 이 호출을 받는 백엔드(`resolveSourceId`, `questions.ts`의 `resolveSourceId`)가 `sourceId` 키 자체가 없으면 `findLatestResumeSourceId`로 "가장 최근 업로드한 이력서"를 fallback으로 쓰는 로직 — 이게 실제로 소비되는 지점이 바로 여기다.
- 성공 시 응답의 `question`을 그대로 화면에 렌더(추가 fetch 없음), 실패 시 에러 문구 + 재시도 버튼 유지.
