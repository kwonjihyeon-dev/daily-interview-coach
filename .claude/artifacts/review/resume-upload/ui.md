# 이력서 업로드 UI 코드 독해 가이드

- **목적**: 결함 찾기(audit)가 아니라 **이해(comprehension)** — `ResumeUploadForm.tsx`가 무엇을 하는지 머릿속에 지도 그리기
- **대상 파일**: `apps/web/src/app/ResumeUploadForm.tsx`, 진입점 `apps/web/src/app/page.tsx`
- **관련 스펙**: `이력서-업로드-UI_spec.md`(v1.1), `질문-생성_spec.md`(v2), `클라이언트-데이터-계층-전환_spec.md`
- **줄 번호는 적지 않는다**: 이전 버전은 본문에 줄 번호를 박아뒀는데 코드가 바뀔 때마다 조용히 낡았다(실제로 4절 설명이 한동안 틀린 채 방치됐다). 함수·상태 이름으로만 가리킨다.

## 0. 먼저 알아둘 것 — 한 파일에 스펙이 둘 겹쳐 있다

`ResumeUploadForm.tsx`는 두 기능이 한 컴포넌트에 얹혀 있다. 파일을 열면 "문서보다 코드가 많네?" 하게 되는 이유:

- **본연(이력서 업로드, v1.1)**: 파일 선택 → 검증 → 업로드 → 성공/에러
- **나중에 얹힘(질문 생성 자동 트리거, v2)**: 업로드 성공하면 **자동으로** 질문 생성 API 호출

이 둘을 분리해서 읽으면 훨씬 쉽다.

## 1. 읽는 순서 (위→아래가 곧 이해 순서)

1. **파일 상단 주석** — 아키텍처(Server Action + Route Handler)와 상태 설계 의도 요약. 여기부터.
2. **모듈 상수·순수 함수** — `validateResumeFile`(검증), `buildResumePreview`(100자 미리보기), `formatFileSize`. 상태와 무관한 순수 로직이라 부담 없음.
3. **상태 선언** — 이 컴포넌트의 심장 (2번 지도 참고).
4. **흐름 함수 5개** — `selectFile` → `submitResumeUpload` → `generateQuestions`+`useEffect` → `resetForm` → `proceedToToday`.
5. **렌더 분기** — `uploadedSource` 유무로 성공 패널 vs 폼.

> `submitResumeUpload`는 **폼 제출 핸들러**이고, 거기서 호출하는 `uploadResume`은 **Server Action**(`./resumeActions`)이다. 이름이 헷갈리기 쉬운데, 원래 로컬 핸들러가 `uploadResume`이었다가 Server Action과 이름이 겹쳐 핸들러 쪽을 리네임했다.

## 2. 상태 지도 (여기만 이해하면 절반은 끝)

| 상태 | 의미 | 이게 바뀌면 |
|------|------|------------|
| `selectedFile` | 현재 고른 파일 | 제출 버튼 활성 판단 |
| `errorMessage` | **표시용** 에러 문자열 | 폼 하단 alert |
| `errorSource` | 에러 **출처**(client/server) | 버튼 잠금 여부 판단 |
| `isUploading` | 업로드 요청 진행 중 | 버튼/인풋 비활성 |
| `uploadedSource` | 업로드 성공 결과 | **truthy면 화면이 성공 패널로 전환** |
| `questionGenerationStatus` | 질문 생성 단계(idle/generating/ready/error) | 성공 패널 안 CTA/문구 |
| `generationErrorMessage` | 질문 생성 실패 문구 | 에러 상태 문구 |

파생값 2개(계산만, state 아님): `isClientValidationError`(= errorSource가 client), `isSubmitDisabled`(= 파일없음 || 업로드중 || 클라검증실패).

**핵심 통찰**: `errorMessage`(뭘 보여줄까)와 `errorSource`(누가 낸 에러냐)를 **일부러 분리**했다. 이유 — "서버 에러 후엔 재선택 없이 즉시 재시도 가능, 클라 검증 에러는 파일 바꿔야 잠금 해제"라는 서로 다른 동작. 버튼 잠금은 `errorSource`만 본다.

## 3. 시간순 흐름 (사용자 여정 = 코드 여정)

```
파일 선택 ─selectFile─▶ validateResumeFile
                         ├ 통과 → errorSource=null (제출 가능)
                         └ 실패 → errorMessage+errorSource="client" (버튼 잠김)
제출 클릭 ─submitResumeUpload─▶ uploadResume(FormData)  ※ Server Action
                         ├ kind:"unauthenticated" → router.replace(redirectTo)
                         ├ kind:"failed" → errorMessage+errorSource="server" (재시도 가능)
                         └ kind:"success" → setUploadedSource(...)  ← 화면이 성공 패널로 전환
                                     │
       (자동) uploadedSource 변화 ─useEffect─▶ generateQuestions()
                         ├ generating → "질문을 생성 중입니다"
                         ├ ready      → "면접 진행하기" 버튼 활성
                         └ error      → 실패 문구 + "다시 시도"
"면접 진행하기" ─proceedToToday─▶ (ready일 때만) router.push("/today")
"다른 파일 업로드" ─resetForm─▶ 모든 상태 초기화
```

## 4. 처음 보면 갸웃할 관용구 2개 (이해의 함정)

- **`uploadedSourceRef`를 `useEffect`로 동기화**
  `generateQuestions`가 async라, **응답이 도착한 시점엔 이미 사용자가 리셋했거나 다른 파일을 올렸을 수** 있다. 그때 낡은 응답이 화면을 덮어쓰지 않도록 최신 값을 ref로 들고 있다가, 응답 처리 시 `ref.current.id !== sourceId`면 그냥 `return`한다. → **stale-response 가드**.
  ※ 예전에는 이 대입이 렌더 본문에 있었고 이 문서도 그렇게 설명했으나, React 19에서 렌더 중 ref 대입이 금지되어 `useEffect`로 옮겨졌다(`ccb8361`).

- **`generationRequestedSourceIdRef` + useEffect**
  자동 트리거가 **같은 sourceId로 두 번** 안 돌게 막는 장치. React StrictMode(개발 모드)에서 effect가 2번 실행돼도 질문 생성 POST는 1회만 나가야 하니까. "이미 이 sourceId로 요청했나?"를 ref로 기억.

## 5. 서버와 어떻게 대화하나 (한 줄 모델)

**브라우저는 `apps/api`를 직접 호출하지 않는다.** 두 요청이 각각 다른 경로로 나간다.

| 요청 | 경로 | 왜 이 방식인가 |
|---|---|---|
| 이력서 업로드 | **Server Action** `uploadResume`(`./resumeActions`) | 변이의 기본 경로. 성공 시 페이지 재렌더링이 자연스럽게 따라온다 |
| 질문 생성 | **Route Handler** `POST /api/questions/generate` (상대경로 `fetch`) | Bedrock 호출이 수십 초라, Server Action 큐(클라이언트당 직렬)에 넣으면 그동안 다른 액션이 전부 대기한다 |

둘 다 `apps/api`로는 Next 서버가 대신 요청한다. 프로덕션에서 Express를 `127.0.0.1`에 바인딩하면 브라우저가 도달할 수 없기 때문에, 이건 선호가 아니라 필수 구조다([`deploy-topology-review.md`](../../../docs/deploy-topology-review.md) 3·4절).

질문 생성 `fetch`에 `credentials:"include"`가 없는 것도 이 때문이다 — 동일 출처 요청이라 브라우저가 쿠키를 기본으로 싣는다. 업로드는 `FormData`를 그대로 Server Action에 넘긴다(Content-Type 수동 설정 없음).

> ⚠️ **Server Action 바디는 기본 1MB 제한**이라 5MB 이력서를 받으려면 `next.config.js`의 `experimental.serverActions.bodySizeLimit` 설정이 필요하다. 이 값이 빠지면 업로드가 프레임워크 레벨에서 거부되어, 액션 내부 try/catch로는 잡히지 않고 호출부 catch로 떨어진다.
