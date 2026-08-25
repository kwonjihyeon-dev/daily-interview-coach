// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 5절(Route Handler
 * `/api/answers/[id]/feedback`) + Acceptance Criteria D.
 *
 * `questions/generate/route.test.ts`와 동일한 이유(얇은 프록시, 핵심 리스크는 apps/api와의
 * 응답 계약이 어긋나는 것 하나뿐)로 계약 검증만 최소한으로 확인한다(행복 경로 1개 + 에러
 * 경로 2개). Next 16.3부터 동적 세그먼트의 `params`는 `Promise<{id}>`이므로
 * (`apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md:82-91`)
 * `await params`로 풀어 전달한다.
 */

const apiPostMock = vi.hoisted(() => vi.fn());
vi.mock("../../../../../lib/apiClient", () => ({
  apiPost: apiPostMock,
}));

import { POST } from "./route";

function buildRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/answers/a1/feedback", { method: "POST" });
}

function buildParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function fakeUpstreamResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/answers/[id]/feedback (Route Handler)", () => {
  describe("정상 시나리오", () => {
    it("apiPost가 {kind:'ok'}를 반환하면 apps/api의 상태 코드(201)와 JSON 바디를 그대로 통과시킨다", async () => {
      // Given
      const upstreamBody = {
        feedback: {
          id: "f1",
          answerId: "a1",
          feedbackText: "## 강점\n...",
          createdAt: "2026-08-25T09:00:00+09:00",
        },
      };
      apiPostMock.mockResolvedValue({
        kind: "ok",
        response: fakeUpstreamResponse(201, upstreamBody),
      });

      // When
      const res = await POST(buildRequest(), buildParams("a1"));

      // Then
      expect(apiPostMock).toHaveBeenCalledWith("/api/answers/a1/feedback");
      expect(res.status).toBe(201);
      await expect(res.json()).resolves.toEqual(upstreamBody);
    });
  });

  describe("에러 케이스", () => {
    it("apiPost가 {kind:'unauthenticated'}를 반환하면 401과 {error:'unauthorized', message:'인증되지 않은 요청입니다.'}를 반환한다", async () => {
      // Given
      apiPostMock.mockResolvedValue({
        kind: "unauthenticated",
        redirectTo: "/gate?reason=expired&next=%2Ftoday",
      });

      // When
      const res = await POST(buildRequest(), buildParams("a1"));

      // Then
      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toEqual({
        error: "unauthorized",
        message: "인증되지 않은 요청입니다.",
      });
    });

    it("apiPost 호출이 예외를 던지면(apps/api 프로세스 다운 등) 500과 일시적 오류 메시지를 반환한다", async () => {
      // Given
      apiPostMock.mockRejectedValue(new Error("ECONNREFUSED"));

      // When
      const res = await POST(buildRequest(), buildParams("a1"));

      // Then
      expect(res.status).toBe(500);
      await expect(res.json()).resolves.toEqual({
        error: "internal_error",
        message: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      });
    });
  });
});
