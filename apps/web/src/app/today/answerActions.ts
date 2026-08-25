"use server";

import { revalidatePath } from "next/cache";
import type { Answer, Streak } from "@daily-interview-coach/shared-types";
import { apiPost, apiPut } from "../../lib/apiClient";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 7절("프론트엔드 — 통신 방식:
 * Server Action") + Acceptance Criteria E.
 *
 * `gate/actions.ts`/`resumeActions.ts`와 동일한 패턴: `apiPost`/`apiPut`(SSR 전용 헬퍼)로
 * apps/api를 호출하고, 401(`kind:"unauthenticated"`)은 그대로 위로 올려 호출부(클라이언트)가
 * `router.replace`하게 한다. 성공 시 `revalidatePath("/today")`로 다음 방문을 위한 서버 캐시를
 * 무효화한다 — 이 코드베이스에서 이벤트 핸들러발 Server Action이 revalidatePath만으로 현재
 * 화면을 자동 갱신하는지는 선례가 없어(스펙 7절), `AnswerForm.tsx`가 안전하게 `router.refresh()`도
 * 함께 호출한다(이중 안전장치).
 */

const GENERIC_FAILURE_MESSAGE = "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.";

export type SubmitAnswerResult =
  | { kind: "success"; answer: Answer; streak: Streak; streakUpdateFailed: boolean }
  | { kind: "unauthenticated"; redirectTo: string }
  | { kind: "already_answered"; existingAnswer: Answer }
  | { kind: "failed"; message: string };

export async function submitAnswer(questionId: string, body: string): Promise<SubmitAnswerResult> {
  try {
    const result = await apiPost(
      "/api/answers",
      {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId, body }),
      },
      "/today",
    );

    if (result.kind === "unauthenticated") {
      return { kind: "unauthenticated", redirectTo: result.redirectTo };
    }

    const responseBody = await result.response.json();

    if (!result.response.ok) {
      if (responseBody.error === "already_answered") {
        return { kind: "already_answered", existingAnswer: responseBody.existingAnswer };
      }
      return { kind: "failed", message: responseBody.message ?? "오류가 발생했습니다." };
    }

    revalidatePath("/today");
    return {
      kind: "success",
      answer: responseBody.answer,
      streak: responseBody.streak,
      streakUpdateFailed: responseBody.streakUpdateFailed,
    };
  } catch {
    // 네트워크 단절, apps/api 무응답, JSON 파싱 실패를 모두 동일하게 처리한다.
    return { kind: "failed", message: GENERIC_FAILURE_MESSAGE };
  }
}

export type ReplaceAnswerResult =
  | { kind: "success"; answer: Answer }
  | { kind: "unauthenticated"; redirectTo: string }
  | { kind: "failed"; message: string };

export async function replaceAnswer(answerId: string, body: string): Promise<ReplaceAnswerResult> {
  try {
    const result = await apiPut(
      `/api/answers/${answerId}`,
      {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      },
      "/today",
    );

    if (result.kind === "unauthenticated") {
      return { kind: "unauthenticated", redirectTo: result.redirectTo };
    }

    const responseBody = await result.response.json();

    if (!result.response.ok) {
      return { kind: "failed", message: responseBody.message ?? "오류가 발생했습니다." };
    }

    revalidatePath("/today");
    return { kind: "success", answer: responseBody.answer };
  } catch {
    return { kind: "failed", message: GENERIC_FAILURE_MESSAGE };
  }
}
