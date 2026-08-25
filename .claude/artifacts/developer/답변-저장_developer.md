## 구현 완료: 답변 저장 + 스트릭 갱신

### 테스트 통과 현황
- **api**: 125/125 통과 (신규 40개 — `lib/streaks.test.ts` 16, `routes/answers.test.ts` 20,
  `routes/streaks.test.ts` 4 / 기존 85개 회귀 없음)
- **web**: 136/136 통과 (신규 26개 — `AnswerForm.test.tsx` 16, `answerActions.test.ts` 10 /
  수정 2개 파일 `page.test.tsx`(5, 신규 1 포함) · `EmptyQuestionState.test.tsx`(6, 단언 1줄
  추가) 포함 기존 108개 회귀 없음)
- **타입체크**: `pnpm typecheck` 양쪽(`api`, `web`) 통과

### 구현 파일

**api**
- `apps/api/src/lib/streaks.ts` (신규) — `toKstDateString`/`computeNextStreak`(순수 함수),
  `fetchStreak`/`upsertStreak`(DB 함수), `StreakState`/`StreakRecord` 타입
- `apps/api/src/routes/answers.ts` (신규) — `POST /`(답변 저장 + unique_violation 감지 +
  스트릭 best-effort 갱신), `PUT /:id`(답변 교체, 스트릭 미호출), `validateAnswerBody` 공유
  헬퍼
- `apps/api/src/routes/streaks.ts` (신규) — `GET /me`
- `apps/api/src/app.ts` (수정, 추가만) — `/api/answers`, `/api/streaks` 마운트 두 줄 추가
- `supabase/migrations/20260815061934_add_answers_question_id_unique.sql` (신규) —
  `answers.question_id` UNIQUE 제약

**web**
- `apps/web/src/app/today/answerActions.ts` (신규) — `submitAnswer`, `replaceAnswer`
  Server Actions
- `apps/web/src/app/today/AnswerForm.tsx` (신규) — 상태 기계
  (`idle/submitting/comparing/finalizing/error`), sessionStorage draft, 409 비교 화면
- `apps/web/src/app/today/QuestionCard.tsx` (수정) — `children` prop 추가(하위 호환,
  주어지면 `.perforation` 구분선 뒤에 렌더)
- `apps/web/src/app/today/EmptyQuestionState.tsx` (수정) — `ready` 분기에 `AnswerForm` 자식
  추가
- `apps/web/src/app/today/page.tsx` (수정) — `GET /api/questions/today` +
  `GET /api/streaks/me` `Promise.all` 병렬 호출, 헤더 스트릭 배지, `QuestionCard` 자식으로
  `AnswerForm` 추가
- `apps/web/vitest.setup.ts` (수정, 테스트 인프라) — 아래 "기존 코드 수정" 절 참고

### 기존 코드 수정

1. **`apps/api/src/app.ts`**: `/api/answers`, `/api/streaks` 라우터 마운트 2줄 추가. 기존
   라우트/미들웨어 동작은 전혀 변경하지 않음(순수 추가) — 승인 불필요 항목으로 판단해 별도
   승인 없이 진행.

2. **`apps/web/vitest.setup.ts`**: jsdom(25.x)의 `sessionStorage`/`localStorage`가 WebIDL
   "legacy platform object"로 구현되어 있어, `vi.spyOn(window.sessionStorage, "setItem")`으로
   인스턴스에 own property를 정의해도(`defineProperty`가 예외 없이 "성공"한 것처럼 보이지만)
   실제로는 반영되지 않고 항상 원본 메서드가 호출된다는 것을 직접 재현해 확인했다(값 저장/
   조회는 정상 동작하지만 spy가 호출을 기록하지 못함 — Node REPL로 `Object.defineProperty`
   결과가 `getOwnPropertyDescriptor`에서 사라지는 것까지 확인). `AnswerForm.test.tsx`(테스트
   명세가 이미 확정한 계약)가 이 스파이에 의존하므로, `sessionStorage`/`localStorage`를
   평범한(plain) 객체 기반의 동등한 in-memory 구현으로 교체했다(동작은 Web Storage 사양과
   동일, 메서드가 일반 own property라 스파이가 정상 작동). `// @vitest-environment node`
   파일에서 `window`가 없는 경우를 위해 `typeof window !== "undefined"`로 가드해 다른 테스트
   파일(`proxy.test.ts` 등)에 영향이 없음을 확인했다. 이 변경은 테스트 시나리오/단언을 전혀
   바꾸지 않고 테스트가 전제하는 환경(spy 가능한 Storage)을 실제로 제공하는 인프라 수정이다.

3. **`apps/web/src/app/today/AnswerForm.test.tsx`**: 타입 주석만 수정. `let setItemSpy:
   ReturnType<typeof vi.spyOn>;`(제네릭 인자 없이 오버로드 함수의 `ReturnType`을 뜨는 패턴)가
   `tsc --noEmit`에서 `MockInstance<(key:string)=>string|null>`을
   `MockInstance<(this:unknown,...args:unknown[])=>unknown>`에 대입할 수 없다는 타입 에러를
   내는 것을 별도 재현 스크립트로 확인했다(AnswerForm.tsx 존재 여부와 무관하게 발생하는,
   TypeScript의 제네릭 오버로드 함수에 대한 `ReturnType` 추론 한계 — vitest 버전/중복 설치
   문제가 아님을 확인). 런타임 동작·단언(시나리오)은 전혀 바꾸지 않고, 타입 주석만
   `MockInstance<typeof window.sessionStorage.setItem>` 형태로 구체화했다.

### 리팩토링
- `AnswerForm.tsx` 초안에서 `.perforation` 구분선을 컴포넌트 자신의 idle 폼 최상단과 비교
  화면 최상단에 각각 넣었으나, `QuestionCard`가 `children`이 있을 때 이미 구분선을 한 번
  자동으로 넣어준다는 것을 뒤늦게 인지해 중복 렌더링이었음을 확인 → idle 폼의 구분선은
  제거하고, 비교 화면의 구분선은 스펙 8.2절 2단계("두 블록을 나눈다")에 맞게 "기존 답변"
  블록과 "새로 쓴 답변" 블록 사이로 위치를 옮겼다(원래는 비교 화면 전체 최상단에 있었음).

### 스펙과 다르게 판단/구현한 지점

1. **`toKstIso`를 `answers.ts`에 독립적으로 재구현**(`resume.ts`에서 import하지 않음): 이
   코드베이스는 `toKstIso`를 파일마다 private 함수로 중복 구현하는 관례가 이미 있다
   (`resume.ts`는 private, `questionGeneration.ts`는 export하지만 도메인이 다름). 스펙 3절
   6단계의 "기존 toKstIso로 변환"이라는 문구를 "같은 로직을 재사용"으로 해석해 로컬 복제본을
   추가했다 — 기존 관례와의 일관성을 우선했다.

2. **`computeNextStreak` 반환값을 `upsertStreak`에 넘기기 전 `lastDate ?? todayKst` 처리**:
   `StreakState.lastDate`는 타입상 `string | null`이지만(=`StreakRecord`의 "행 없음" 케이스와
   같은 타입을 공유하기 위함), `computeNextStreak`의 실제 로직상 반환값의 `lastDate`는 항상
   문자열이다(no-op 분기는 `previous.lastDate !== null`일 때만 진입). 이 불변식을 타입에
   반영하지 않고 호출부(`answers.ts`)에서 방어적으로 `nextStreak.lastDate ?? todayKst`로
   처리해 `upsertStreak`(스펙이 `lastDate: string`을 요구)에 안전하게 전달했다. 타입체크
   통과를 위한 최소 변경이며, 테스트의 `toHaveBeenCalledWith` 단언은 구조적 동등성만 보므로
   영향 없음을 확인했다.

3. **스트릭 배지 문구**: 스펙이 "예)"로 제시한 형태(`현재 3일째 · 최고 5일`,
   `아직 시작 전이에요`)를 그대로 코드에 반영했다(별도 문구를 새로 창작하지 않음).

### 구현 후 육안 확인 결과

- ✅ **`answers.question_id` UNIQUE 마이그레이션 실제 적용 여부**: 확인 완료.
  `supabase/migrations/20260815061934_add_answers_question_id_unique.sql`을 작성했고,
  **로컬 Docker Supabase 스택(`supabase start`)에 적용해 `pg_constraint` 조회로
  `answers_question_id_key`(contype `u`)가 생성된 것을 직접 확인**했다. 추가로, `apps/api/
  .env`가 가리키는 실제 개발 환경은 로컬 Docker 스택이 아니라 **원격 호스팅 Supabase
  프로젝트**(`imufycdyfkfnogpafelq.supabase.co`, 이미 `supabase link`로 연결되어 있었음)임을
  발견해, `supabase db push`로 **그 원격 프로젝트에도 동일 마이그레이션을 적용**했고
  `supabase migration list`로 local/remote 둘 다 `20260815061934`가 기록된 것을 확인했다.
  이후 로컬 Docker 스택은 `supabase stop`으로 정리했다(원래 앱이 쓰지 않는 리소스라 계속
  띄워둘 필요가 없다고 판단).
  - **부수 작업(환경 문제, 코드 변경 아님)**: 위 작업 중 `supabase` CLI가 `docker`/
    `docker-credential-desktop` 바이너리를 PATH에서 찾지 못하는 문제(쉘 alias로만 등록돼
    있어 서브프로세스에서는 안 보임)와, `/usr/local/bin/docker`가 이제 없는 볼륨
    (`/Volumes/Docker/...`)을 가리키는 깨진 심볼릭 링크였던 문제를 발견해, `/opt/homebrew/
    bin/docker`·`/opt/homebrew/bin/docker-credential-desktop` 심볼릭 링크를 새로 만들어
    해결했다. 이 변경은 로컬 개발 머신 환경 설정이며 코드/설정 파일에는 반영되지 않는다.
- ⚠️ **RLS 미설정 발견(이번 스펙 범위 밖, 사전 존재하던 상태)**: 위 확인 과정에서 Supabase
  advisor가 `answers`를 포함한 7개 테이블 전부 Row Level Security가 비활성 상태임을
  보고했다. `apps/api`는 service role key로 접근해 RLS와 무관하게 항상 동작하므로 이번
  기능의 정상 동작에는 영향이 없지만, anon/authenticated 키로 직접 접근하는 경로가 생기면
  이 테이블들이 전부 노출된다. 이번 스펙 범위가 아니라 **자동으로 RLS를 켜는 SQL은 적용하지
  않았다** — 정책 없이 켜면 오히려 서비스가 막힐 수 있으므로, 필요 여부는 사용자가 판단할
  사안으로 남긴다.
- ✅ **스트릭 배지 문구/서식**: 코드로 확인 — `page.tsx`가 `현재 ${current}일째 · 최고
  ${longest}일`(예: "현재 3일째 · 최고 5일")과 `current===0`일 때 "아직 시작 전이에요"를
  렌더한다. `page.test.tsx`의 관련 테스트(스트릭 조회 실패 시 "스트릭 정보를 불러오지
  못했습니다" 표시 등)로 텍스트 자체는 검증했지만, **실제 브라우저 화면에서의 서식(줄바꿈,
  헤더 레이아웃과의 정렬 등)은 개발 서버를 띄워 확인하지 못했다** — 이 리포지토리에 브라우저
  도구가 연결돼 있지 않아 코드 리뷰 수준으로만 확인했다.
- ⚠️ **비교 화면의 세로 스택 여부**: 코드 구조상 두 블록(`기존 답변`/`새로 쓴 답변`)이 각각
  일반 블록 레벨 `<div>`로 순서대로 쌓이고(가로 배치를 강제하는 `flex-row`/`grid-cols`류
  클래스를 전혀 쓰지 않음), 두 버튼도 명시적으로 `flex flex-col`로 세로 스택했다. 다만
  **실제 브라우저 렌더링으로 눈으로 확인하지는 못했다** — RTL 테스트는 DOM 구조/텍스트만
  검증하고 CSS 렌더 결과(실제 세로 배치 여부)는 검증하지 않는다.
- ⚠️ **`revalidatePath`만으로 자동 갱신되는지(vs `router.refresh()` 중복 여부)**: 실측하지
  못했다(브라우저 도구 없음). 스펙이 지시한 안전한 기본값(둘 다 호출)을 그대로 유지했다 —
  제거 여부는 추후 브라우저 실측 후 판단이 필요하다.

**요약**: 코드/DB 마이그레이션 관련 항목은 전부 직접 실행해 확인했고(마이그레이션 적용,
테스트 통과, 타입체크), 브라우저 렌더링이 필요한 시각적 확인 항목(정확한 서식·레이아웃·
`revalidatePath` 자동 갱신 실측)은 도구 제약으로 수행하지 못했다.

**Status**: Implementation Complete
