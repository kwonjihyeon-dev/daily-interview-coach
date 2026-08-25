import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import streaksRouter from "./streaks";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 5절(`GET /api/streaks/me`) +
 * Acceptance Criteria D.
 *
 * `answers.test.ts`와 동일하게 `../lib/streaks`(여기서는 `fetchStreak`만 실제로 쓰임)를
 * 모듈 전체 모킹한다 — "행이 없으면 기본값을 반환한다"는 `fetchStreak` 자체의 계약이고
 * `lib/streaks.test.ts`가 이미 검증하므로, 이 파일은 "라우트가 fetchStreak의 반환값을
 * 그대로 `{streak}`로 응답하는지"만 본다(계약 검증, 가볍게).
 */

type MockedUser = { id: string; email: string };

const TEST_USER: MockedUser = {
  id: "1a2b3c4d-1111-4111-8111-111111111111",
  email: "visitor@example.com",
};

const authMock = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
}));
vi.mock("../middleware/requireAuthenticatedUser", () => authMock);

const streaksLibMock = vi.hoisted(() => ({
  toKstDateString: vi.fn(),
  computeNextStreak: vi.fn(),
  fetchStreak: vi.fn(),
  upsertStreak: vi.fn(),
}));
vi.mock("../lib/streaks", () => streaksLibMock);

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/streaks", streaksRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();

  authMock.requireAuthenticatedUser.mockImplementation(
    (req: Request & { user?: MockedUser }, _res: Response, next: NextFunction) => {
      req.user = TEST_USER;
      next();
    },
  );
});

describe("GET /api/streaks/me", () => {
  describe("정상 시나리오", () => {
    it("streaks 행이 있으면 fetchStreak의 결과를 그대로 200 {streak}로 반환한다", async () => {
      const app = buildApp();
      const streak = { userId: TEST_USER.id, current: 3, longest: 5, lastDate: "2026-08-13" };
      streaksLibMock.fetchStreak.mockResolvedValue(streak);

      const res = await request(app).get("/api/streaks/me");

      expect(res.status).toBe(200);
      expect(res.body.streak).toEqual(streak);
      expect(streaksLibMock.fetchStreak).toHaveBeenCalledWith(TEST_USER.id);
    });
  });

  describe("엣지 케이스", () => {
    it("streaks 행이 없으면(fetchStreak가 기본값을 반환) 200과 함께 current:0/longest:0/lastDate:null을 반환한다", async () => {
      const app = buildApp();
      const defaultStreak = { userId: TEST_USER.id, current: 0, longest: 0, lastDate: null };
      streaksLibMock.fetchStreak.mockResolvedValue(defaultStreak);

      const res = await request(app).get("/api/streaks/me");

      expect(res.status).toBe(200);
      expect(res.body.streak).toEqual(defaultStreak);
    });
  });

  describe("에러 케이스", () => {
    it("인증되지 않은 요청이면 401 unauthorized를 반환한다", async () => {
      const app = buildApp();
      authMock.requireAuthenticatedUser.mockImplementation((_req: Request, res: Response) => {
        res.status(401).json({ error: "unauthorized", message: "인증되지 않은 요청입니다." });
      });

      const res = await request(app).get("/api/streaks/me");

      expect(res.status).toBe(401);
      expect(res.body.error).toBe("unauthorized");
      expect(streaksLibMock.fetchStreak).not.toHaveBeenCalled();
    });

    it("fetchStreak가 예외를 던지면 500 internal_error를 반환한다", async () => {
      const app = buildApp();
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      streaksLibMock.fetchStreak.mockRejectedValue(new Error("connection refused"));

      const res = await request(app).get("/api/streaks/me");

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("internal_error");

      consoleErrorSpy.mockRestore();
    });
  });
});
