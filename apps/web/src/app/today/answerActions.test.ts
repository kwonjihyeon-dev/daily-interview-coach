// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, Streak } from "@daily-interview-coach/shared-types";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 7절(Server Action) +
 * Acceptance Criteria E.
 *
 * `apps/web/src/app/api/questions/generate/route.test.ts`와 동일한 방식으로, `apiClient.ts`
 * (`apiPost`/`apiPut`)와 `next/cache`(`revalidatePath`)만 모킹하고 Server Action 함수를
 * 직접 호출해 반환값을 검증한다. "use server" 지시어는 단순 문자열이라 Vitest(node 환경)에서
 * 별도 트랜스폼 없이 일반 async 함수처럼 호출 가능하다.
 *
 * 얇은 코드이므로 AC E에 나열된 시나리오만 다루고 행복 경로를 여러 변형으로 늘리지 않는다.
 */

const apiPostMock = vi.hoisted(() => vi.fn());
const apiPutMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/apiClient", () => ({
  apiPost: apiPostMock,
  apiPut: apiPutMock,
}));

const revalidatePathMock = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { replaceAnswer, submitAnswer } from "./answerActions";

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

function buildAnswer(overrides: Partial<Answer> = {}): Answer {
  return {
    id: "a1",
    questionId: "q1",
    userId: "user-1",
    body: "제 강점은 꾸준함입니다",
    createdAt: "2026-08-13T09:00:00+09:00",
    ...overrides,
  };
}

function buildStreak(overrides: Partial<Streak> = {}): Streak {
  return { userId: "user-1", current: 3, longest: 5, lastDate: "2026-08-13", ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("submitAnswer", () => {
  describe("정상 시나리오", () => {
    it("apps/api가 201로 성공하면 apiPost를 올바른 인자로 호출하고, revalidatePath('/today') 이후 kind:'success'를 반환한다", async () => {
      // Given
      const answer = buildAnswer();
      const streak = buildStreak();
      apiPostMock.mockResolvedValue({
        kind: "ok",
        response: jsonResponse(201, { answer, streak, streakUpdateFailed: false }),
      });

      // When
      const result = await submitAnswer("q1", "제 강점은 꾸준함입니다");

      // Then
      expect(apiPostMock).toHaveBeenCalledWith(
        "/api/answers",
        {
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ questionId: "q1", body: "제 강점은 꾸준함입니다" }),
        },
        "/today",
      );
      expect(revalidatePathMock).toHaveBeenCalledWith("/today");
      expect(result).toEqual({ kind: "success", answer, streak, streakUpdateFailed: false });
    });
  });

  describe("엣지 케이스", () => {
    it("apps/api가 409 already_answered를 반환하면 existingAnswer를 그대로 담아 반환하고 revalidatePath는 호출되지 않는다", async () => {
      // Given
      const existingAnswer = buildAnswer({ body: "이전에 쓴 답변" });
      apiPostMock.mockResolvedValue({
        kind: "ok",
        response: jsonResponse(409, {
          error: "already_answered",
          message: "이미 답변한 질문입니다.",
          existingAnswer,
        }),
      });

      // When
      const result = await submitAnswer("q1", "새로 쓴 답변");

      // Then
      expect(result).toEqual({ kind: "already_answered", existingAnswer });
      expect(revalidatePathMock).not.toHaveBeenCalled();
    });

    it("201 응답에 streakUpdateFailed:true가 포함되면 그 값을 그대로 반환한다", async () => {
      // Given
      const answer = buildAnswer();
      const streak = buildStreak();
      apiPostMock.mockResolvedValue({
        kind: "ok",
        response: jsonResponse(201, { answer, streak, streakUpdateFailed: true }),
      });

      // When
      const result = await submitAnswer("q1", "내용");

      // Then
      expect(result).toEqual({ kind: "success", answer, streak, streakUpdateFailed: true });
    });

    it("apiPost 결과가 kind:'unauthenticated'이면 그대로 반환한다", async () => {
      // Given
      apiPostMock.mockResolvedValue({
        kind: "unauthenticated",
        redirectTo: "/gate?reason=expired&next=%2Ftoday",
      });

      // When
      const result = await submitAnswer("q1", "내용");

      // Then
      expect(result).toEqual({
        kind: "unauthenticated",
        redirectTo: "/gate?reason=expired&next=%2Ftoday",
      });
      expect(revalidatePathMock).not.toHaveBeenCalled();
    });
  });

  describe("에러 케이스", () => {
    it("apps/api가 400 body_too_long을 반환하면 kind:'failed'와 그 message를 반환한다", async () => {
      // Given
      apiPostMock.mockResolvedValue({
        kind: "ok",
        response: jsonResponse(400, {
          error: "body_too_long",
          message: "답변은 5,000자를 초과할 수 없습니다.",
        }),
      });

      // When
      const result = await submitAnswer("q1", "가".repeat(5001));

      // Then
      expect(result).toEqual({
        kind: "failed",
        message: "답변은 5,000자를 초과할 수 없습니다.",
      });
    });

    it("apiPost 호출 자체가 예외를 던지면 일반 안내 문구로 kind:'failed'를 반환한다", async () => {
      // Given
      apiPostMock.mockRejectedValue(new TypeError("Failed to fetch"));

      // When
      const result = await submitAnswer("q1", "내용");

      // Then
      expect(result).toEqual({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
    });
  });
});

describe("replaceAnswer", () => {
  describe("정상 시나리오", () => {
    it("apps/api가 200으로 성공하면 apiPut을 올바른 인자로 호출하고, revalidatePath('/today') 이후 kind:'success'를 반환한다", async () => {
      // Given
      const answer = buildAnswer({ body: "새로 다듬은 답변" });
      apiPutMock.mockResolvedValue({ kind: "ok", response: jsonResponse(200, { answer }) });

      // When
      const result = await replaceAnswer("a1", "새로 다듬은 답변");

      // Then
      expect(apiPutMock).toHaveBeenCalledWith(
        "/api/answers/a1",
        {
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "새로 다듬은 답변" }),
        },
        "/today",
      );
      expect(revalidatePathMock).toHaveBeenCalledWith("/today");
      expect(result).toEqual({ kind: "success", answer });
    });
  });

  describe("엣지 케이스", () => {
    it("apiPut 결과가 kind:'unauthenticated'이면 그대로 반환하고 revalidatePath는 호출되지 않는다", async () => {
      // Given
      apiPutMock.mockResolvedValue({
        kind: "unauthenticated",
        redirectTo: "/gate?reason=expired&next=%2Ftoday",
      });

      // When
      const result = await replaceAnswer("a1", "내용");

      // Then
      expect(result).toEqual({
        kind: "unauthenticated",
        redirectTo: "/gate?reason=expired&next=%2Ftoday",
      });
      expect(revalidatePathMock).not.toHaveBeenCalled();
    });
  });

  describe("에러 케이스", () => {
    it("apps/api가 404 answer_not_found를 반환하면 kind:'failed'와 그 message를 반환한다", async () => {
      // Given
      apiPutMock.mockResolvedValue({
        kind: "ok",
        response: jsonResponse(404, {
          error: "answer_not_found",
          message: "답변을 찾을 수 없습니다.",
        }),
      });

      // When
      const result = await replaceAnswer("a1", "내용");

      // Then
      expect(result).toEqual({ kind: "failed", message: "답변을 찾을 수 없습니다." });
    });

    it("apiPut 호출 자체가 예외를 던지면 일반 안내 문구로 kind:'failed'를 반환한다", async () => {
      // Given
      apiPutMock.mockRejectedValue(new TypeError("Failed to fetch"));

      // When
      const result = await replaceAnswer("a1", "내용");

      // Then
      expect(result).toEqual({
        kind: "failed",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
    });
  });
});
