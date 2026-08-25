# 진행 상황

PRD([`prd.md`](./prd.md)) 기준 현재 상태와 다음 액션만 기록합니다. 지난 완료 이력은 git 로그로 추적 가능하므로 여기 누적하지 않습니다.

## 현재 상태

Phase 0(모노레포 스캐폴딩)·Phase 1(Supabase 프로젝트/스키마/CLI 마이그레이션)이 끝났고, Phase 2~3은 아래 5개 기능이 백엔드+UI 모두 구현된 상태다 — **이력서 업로드**, **이메일 기반 방문자 게이트 v2**, **AI 질문 생성**, **클라이언트 데이터 계층 서버 우선 전환**, **답변 저장 + 스트릭**. 각 기능의 결정 근거와 구현 내역은 `.claude/artifacts/{spec,test,developer}/` 산출물과 git 로그 참고. 현재 테스트는 web 137 / api 125 전부 Green, typecheck 통과.

**2026-08-13 로컬에서 end-to-end 확인됨**: 게이트 인증 → 이력서 업로드 → Bedrock 질문 생성까지 실제로 동작한다(`questions` 테이블에 `origin='ai'` 15행 생성, 이력서 내용을 반영한 질문). 그 전까지 막고 있던 건 코드가 아니라 AWS IAM 권한이었다(아래 "로컬 셋업 함정" 참고).

게이트·오늘의 질문 화면은 이력서 화면의 "Prep Desk / Boarding Pass" 디자인 시스템으로 정비됐다 — 카드 프리미티브는 `apps/web/src/app/paperCard.module.scss`, 화면 공통 셸은 `globals.css`의 `.screen-shell`(콘텐츠 중심을 뷰포트 35%에 두고 `dvh` 사용 — 모바일 키보드 대응), 질문 표시는 `today/QuestionCard.tsx`가 공유한다.

**서 있는 결정**

- **Phase 2~3 순서**: 백엔드 API를 전부 끝내고 UI를 붙이는 대신, 기능별로 **UI + 백엔드를 함께(vertical slice)** 진행. AI 답변 피드백은 답변이 쌓인 뒤에나 의미가 있어 가장 마지막
- **Notion 연동은 이 범위 밖** — 질문 생성은 이력서 소스만 지원

**열려 있는 문제**

- ⚠️ **prefetch 미답변 카운트 쿼리 미검증** — PostgREST `answers!left` + `.is("answers.id", null)` 조합이 실제 Supabase DB에서 의도대로 도는지 확인 안 됨(테스트는 mock으로만 통과). 지금은 `answers`가 0행이라 맞고 틀림을 구분할 수 없다 — **답변 저장 기능이 붙어 실제 답변이 쌓인 뒤에 검증할 것**

## 다음 액션 (순서대로)

1. **AI 답변 피드백 API + UI** — 답변 저장이 끝나 착수 가능해졌다
2. **Phase 4 배포 — EC2 코로케이션** (nginx로 `/api`를 같은 도메인에, Express는 `127.0.0.1:3001` 바인딩). 착수 전 체크: ① AWS Budget Alert 설정 ② 로컬에서 `next build && next start` 프로덕션 빌드 확인. 상시 과금이므로 기능 구현이 끝난 뒤에 켠다 — 조기 배포로 얻을 환경 차이 검증이 코로케이션(동일 오리진)에선 거의 없음
3. **Notion 연동** — 2차로 미룸 (백엔드+UI 둘 다 필요하고, 질문 생성/피드백 어느 쪽에도 기능적 의존성이 없어 순서상 이유가 없음. 이력서 하나만으로도 vertical slice 검증 가능)

> 완료 항목을 지우면서 번호가 계속 바뀝니다 — 다른 문서에서 "progress.md N번"으로 참조하지 마세요.

**별도 트랙 (순서 무관)**: API Gateway + Lambda 실습 — CDK로 HTTP API + Lambda를 한 번 올려 event 형태 확인 + 콜드스타트 실측 후 `remove`로 정리. 상시 비용 없음

## 클라이언트 데이터 계층 전환 후 남은 일

전환 자체는 완료됐다. 산출물: `.claude/artifacts/{spec,test,developer}/클라이언트-데이터-계층-전환_*.md`.

**로컬 검증에서 확인된 것** (2026-08-12): 게이트 세션 생성(Server Action → `Set-Cookie` 파싱 → 브라우저 전달)과 이력서 업로드가 실제로 동작함 — 전환에서 가장 위험했던 쿠키 전달 경로가 검증됨.

**로컬 검증 완료 (2026-08-25)** — 전환 관련 미확인 항목이 모두 해소됐다.

- **브라우저가 `apps/api`를 직접 호출하지 않음** — 프로덕션 빌드의 클라이언트 번들 전체에서 `localhost:3001`/`NEXT_PUBLIC_API_BASE_URL`이 0건(대조로 상대경로 `/api/questions/generate`는 정상 포함). 특정 화면만 열어보는 DevTools Network보다 강한 검증이다
- **`bodySizeLimit` 동작** — 3MB 이력서 업로드 성공. 기본 한도가 1MB라 설정이 없었으면 거부됐을 크기
- **게이트 통과 시 중복 네비게이션 없음** — dev에서는 `/today?_rsc=` 요청이 2번 나가지만 **프로덕션 빌드(`next start`)에서는 1번**. dev 아티팩트(StrictMode 이중 렌더링)이므로 고칠 것 없음. 앞으로 "요청이 두 번 나간다" 의심이 생기면 **dev가 아니라 프로덕션 빌드로 대조**할 것

**테스트로 방어되지 않는 3개 지점**은 `.claude/artifacts/test/클라이언트-데이터-계층-전환_test.md`의 "v1에서 제거한 테스트 케이스와 그 이유" 절 참고.

**로컬 셋업 함정 두 개** (둘 다 겪고 해결함, 새 환경에서 재발 가능)

1. `apps/api/.env`에 **AWS 자격증명이 필요하다** — `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`. 없으면 질문 생성이 500(`CredentialsProviderError`)이고, 키만 넣고 IAM 정책(`bedrock:InvokeModel`, `Resource: "*"`)을 안 붙이면 403 `AccessDeniedException`이 난다. 원본 AWS 에러는 `GenerationFailedError`가 감싸서 HTTP 응답에 안 보이므로 `InvokeModelCommand`를 직접 호출해 확인할 것. ⚠️ `apps/api/.env.example`에 이 두 키가 없어서 예제만 보고 세팅하면 다시 빠진다 — 프로덕션은 IAM Role을 쓰므로(PRD 3.1) "로컬 개발 전용" 주석과 함께 추가하는 게 맞다(미반영).
2. `apps/web/.env.local`이 필요하다(`API_BASE_URL`). 없으면 모든 요청이 `undefined/api/...`로 나가 "일시적인 오류가 발생했습니다"만 뜬다. `cp apps/web/.env.example apps/web/.env.local` 후 dev 서버 재시작.

## 시드 질문 점검 결과 (2026-08-25)

시드 40개를 웹 조사와 대조해 다듬었다. **저장소에는 시드 데이터가 없고 DB에만 있어(초기 마이그레이션에 insert 없음), 이 수정도 git에 기록이 남지 않는다** — DB를 새로 만들면 함께 사라진다는 점 인지할 것.

**한 것**: 프론트엔드와 무관하거나 백엔드 편향인 4개 교체(DB 인덱스 → TypeScript 런타임/타입 불일치, REST API 설계 → 백엔드 API 대응, 모니터링 설계 → 프론트엔드 에러 추적, 부하 테스트 → 체감과 지표 괴리 진단), 분류가 어긋난 1개 이동(알림 피로: 트러블슈팅 → 프론트엔드 설계). 분포는 기술 기본기 8 / 프로젝트 경험 8 / 협업 8 / 트러블슈팅 7 / 프론트엔드 설계 9 (`/today`는 생성 순서로 뽑으므로 연습에 영향 없음).

**프롬프트 규칙 2개 추가**(`questionGeneration.ts`): AI 즉답형 개념 설명 회피(6번), AI 도구 검증 경험 1~2개 포함(7번). 실제 Bedrock 드라이런으로 둘 다 지켜지는 것 확인. 규칙이 조용히 사라지지 않도록 `questions.test.ts`에 단언 추가.

**남긴 판단**: 시드에 남은 암기형 2개(브라우저 렌더링 과정, 동기/비동기 차이)는 지우지 않았다 — 실제 면접에서 여전히 자주 나와 연습 가치가 있고, 40개 중 2개면 비율도 낮다.

## 논의 필요 — 다중 사용자 제한을 언제 풀 것인가

**발단** (2026-08-12): 게이트 401 버그를 논의하다가 "등록되지 않은 이메일이면 새 유저 id를 만들어주면 되지 않나"는 안이 나왔다. **이번엔 채택하지 않았다** — 아무 이메일이나 계정을 만들어주면 PRD 3.7의 존재 이유(접근 통제)가 사라지고, 사용자별 데이터 격리·Notion Public OAuth 전환(PRD 3.4 주의사항) 같은 작업이 줄줄이 따라오는 **다중 사용자 지원**이라 PRD가 2차로 미뤄둔 범위이기 때문.

**다만 "언제 풀 것인가"는 미결이다.** 결정할 때 같이 봐야 할 것:

- PRD 2절 "2차 이후"에 다중 사용자가 이미 있음 — 이걸 1차로 당길지
- 당긴다면 게이트를 Cognito 등 정식 인증으로 옮길지, 이메일 게이트를 유지한 채 화이트리스트만 늘릴지 (PRD 3.7은 "사용자·트래픽이 늘어나면 그때 Cognito"라고만 적어둠)
- Notion Internal Token → Public OAuth 전환 필요 (PRD 3.4 경고 블록)
- 사용자별 알림 시간 개인화가 따라오면 EventBridge 고정 cron 구조 재검토 (PRD 3.8)
- EC2 단일 인스턴스 코로케이션(deploy-topology-review.md 3절)은 "사용자 1명" 전제 위의 결정이라 함께 흔들림

**지금 결론**: 1차는 1인 전용 유지. 위 항목들이 서로 엮여 있어 "새 id 자동 생성" 같은 국소 변경으로 접근하면 안 되고, 별도 논의로 다룰 것.

## `shared-types`에 런타임 코드를 넣을 때 함께 해야 할 일

`packages/shared-types`는 지금 **빌드 단계가 없고**, `package.json`의 `main`/`types`가 컴파일 산출물이 아니라 TypeScript 소스(`./src/index.ts`)를 직접 가리킨다.

**지금 문제없는 이유**: 이 패키지에 `interface`/`type`만 있고 실행되는 코드가 한 줄도 없다. 소비하는 9곳 전부 `import type`이라 컴파일 후 import 문 자체가 사라지고, 런타임이 이 패키지를 열어보는 일이 발생하지 않는다. 즉 `main`이 실행 불가능한 `.ts`를 가리켜도 그 약속이 이행을 요구받지 않는다.

**깨지는 시점**: 값(실행되는 것 — zod 스키마, 상수, 함수 등)이 하나라도 들어오는 순간. 소비하는 쪽이 `import type`을 못 쓰게 되고, 그 import는 컴파일 후에도 남아 런타임이 `main`을 따라 `.ts`를 열려다 실패한다.

**그때 해야 할 것**

- `main`을 `./dist/index.js`, `types`를 `./dist/index.d.ts`로 변경
- 빌드 스크립트 추가(현재 `packages/*`에는 빌드 스크립트가 없다 — `apps/web`·`apps/api`만 있음)
- `turbo.json`의 `build` 태스크가 이미 `dependsOn: ["^build"]`라 순서는 자동으로 잡히지만, 실제로 도는지 확인 필요

**언제 걸리나**: [`deploy-topology-review.md`](./deploy-topology-review.md) 4절에 후순위로 남아 있는 **zod 스키마 도입**(런타임 검증과 타입을 한 정의에서 생성, `apps/api`에 요청 검증이 없는 공백도 함께 메움)이 바로 이 조건에 해당한다. zod를 검토할 때 이 전환을 같이 계획할 것.

> 참고: "빌드가 없으니 패키지가 아니라 `shared/` 폴더로 두는 게 맞지 않나"는 검토했고 **기각**했다. pnpm workspaces에서 패키지를 정의하는 건 빌드 여부가 아니라 `package.json` 유무(의존성 경계)이고, 이 저장소의 `packages/config`도 이미 빌드 없는 패키지다. 무엇보다 일반 폴더로 옮기면 `apps/api`의 `rootDir: "src"` 제약을 벗어난 import가 되어 tsc 빌드가 깨지고, 이를 피하려 `paths` 별칭을 쓰면 런타임 해석기(`tsconfig-paths` 등)를 따로 붙여야 한다 — 지금은 pnpm 심볼릭 링크 하나로 양쪽이 해결된다.

## 참고

- `frontend-design` Claude Code 플러그인 설치됨 (UI 작업 시 활용)
- 클라이언트 데이터 계층은 서버 우선(RSC 읽기 + Server Actions)으로 확정, TanStack Query 도입 안 함 — 근거는 [`deploy-topology-review.md`](./deploy-topology-review.md) 4절
