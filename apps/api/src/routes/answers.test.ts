import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import answersRouter from "./answers";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 3절(`POST /api/answers`) +
 * 4절(`PUT /api/answers/:id`) + Acceptance Criteria A, B.
 *
 * ## 이 파일이 다루는 것 / 다루지 않는 것 (계약 검증 — 가볍게)
 *
 * `../lib/streaks`(`toKstDateString`/`computeNextStreak`/`fetchStreak`/`upsertStreak`)는
 * **모듈 전체를 모킹**한다 — 이 네 함수의 실제 동작(날짜 경계, DB 매핑)은
 * `lib/streaks.test.ts`가 이미 촘촘히 검증하므로, 이 파일은 "라우트가 이 함수들을 올바른
 * 인자로 호출하고 반환값을 응답 계약(`{answer, streak, streakUpdateFailed}`)대로 반영하는지"만
 * 본다. 이렇게 하면 `Date.now()`(시스템 시계) 의존 없이 결정적으로 테스트할 수 있다.
 *
 * `../middleware/requireAuthenticatedUser`(인증)와 `../lib/supabaseClient`(DB, `questions`/
 * `answers` 테이블)는 `resume.test.ts`/`questions.test.ts`와 동일한 패턴으로 모킹한다.
 * `answers` 테이블의 unique_violation(23505)은 이 mock으로 시뮬레이션한다(실제 DB 제약
 * 마이그레이션은 아직 미적용 — developer 단계 몫).
 *
 * `PUT /api/answers/:id`가 `../lib/streaks`의 어떤 함수도 호출하지 않는지는(4절 6단계, 스펙의
 * 명시적 결정) 이 파일에서 반드시 단언한다 — 빠뜨리면 과거 답변 수정 시 스트릭이 잘못
 * 앞당겨지는 회귀를 잡지 못한다.
 */

type MockedUser = { id: string; email: string };

const TEST_USER: MockedUser = {
  id: "1a2b3c4d-1111-4111-8111-111111111111",
  email: "visitor@example.com",
};
const OTHER_USER_ID = "2b2b2b2b-2222-4222-8222-222222222222";

const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NOW_UTC = "2026-08-13T00:00:00+00:00";

/** DB(UTC ISO 8601) → KST(+09:00) ISO 8601 (resume.ts의 toKstIso와 동일 규칙) */
function toKst(utcIso: string): string {
  const utcDate = new Date(utcIso);
  const kstDate = new Date(utcDate.getTime() + 9 * 60 * 60 * 1000);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${kstDate.getUTCFullYear()}-${pad(kstDate.getUTCMonth() + 1)}-${pad(kstDate.getUTCDate())}T${pad(kstDate.getUTCHours())}:${pad(kstDate.getUTCMinutes())}:${pad(kstDate.getUTCSeconds())}+09:00`;
}

// ---------------------------------------------------------------------------
// 인증 미들웨어 모킹
// ---------------------------------------------------------------------------
const authMock = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
}));
vi.mock("../middleware/requireAuthenticatedUser", () => authMock);

// ---------------------------------------------------------------------------
// lib/streaks 모듈 전체 모킹
// ---------------------------------------------------------------------------
const streaksLibMock = vi.hoisted(() => ({
  toKstDateString: vi.fn(),
  computeNextStreak: vi.fn(),
  fetchStreak: vi.fn(),
  upsertStreak: vi.fn(),
}));
vi.mock("../lib/streaks", () => streaksLibMock);

// ---------------------------------------------------------------------------
// Supabase 클라이언트 모킹 (questions/answers 테이블, questions.test.ts와 동일한
// 제네릭 체이너블 Proxy 패턴)
// ---------------------------------------------------------------------------
const supabaseMock = vi.hoisted(() => {
  const questionsResolve = vi.fn();
  const answersSelectResolve = vi.fn();
  const answersInsert = vi.fn();
  const answersInsertResolve = vi.fn();
  const answersUpdate = vi.fn();
  const answersUpdateResolve = vi.fn();

  type RawResult = { data: unknown; error: unknown };

  function chainable(terminal: () => unknown | Promise<unknown>): unknown {
    const target: Record<string, unknown> = {};
    const proxy: unknown = new Proxy(target, {
      get(_t, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
            Promise.resolve(terminal()).then(resolve, reject);
        }
        if (prop === "single" || prop === "maybeSingle") {
          return () => ({
            then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
              Promise.resolve(terminal()).then((raw) => {
                const r = raw as RawResult;
                const unwrapped = Array.isArray(r.data) ? (r.data[0] ?? null) : (r.data ?? null);
                resolve({ data: unwrapped, error: r.error ?? null });
              }, reject),
          });
        }
        return (..._args: unknown[]) => proxy;
      },
    });
    return proxy;
  }

  function answersBuilder(): unknown {
    const base = chainable(() => answersSelectResolve());
    return new Proxy(base as object, {
      get(target, prop, receiver) {
        if (prop === "insert") {
          return (row: unknown) => {
            answersInsert(row);
            return chainable(() => answersInsertResolve(row));
          };
        }
        if (prop === "update") {
          return (patch: unknown) => {
            answersUpdate(patch);
            return chainable(() => answersUpdateResolve(patch));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  const from = vi.fn((table: string) => {
    if (table === "questions") return chainable(() => questionsResolve());
    if (table === "answers") return answersBuilder();
    throw new Error(`answers.test.ts의 supabase mock이 예상하지 못한 테이블: ${table}`);
  });

  return {
    from,
    questionsResolve,
    answersSelectResolve,
    answersInsert,
    answersInsertResolve,
    answersUpdate,
    answersUpdateResolve,
  };
});
vi.mock("../lib/supabaseClient", () => ({ supabase: { from: supabaseMock.from } }));

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/answers", answersRouter);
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

  // 기본값: q1은 TEST_USER 소유의 존재하는 질문이다.
  supabaseMock.questionsResolve.mockResolvedValue({
    data: { id: "q1", user_id: TEST_USER.id },
    error: null,
  });

  // 기본값: insert는 보낸 row에 created_at을 붙여 그대로 돌려준다(성공 echo).
  supabaseMock.answersInsertResolve.mockImplementation((row: unknown) => ({
    data: { ...(row as Record<string, unknown>), created_at: NOW_UTC },
    error: null,
  }));

  // 기본값: lib/streaks는 항상 "streakUpdateFailed:false"가 되는 방향으로 동작한다.
  streaksLibMock.toKstDateString.mockReturnValue("2026-08-13");
  streaksLibMock.fetchStreak.mockResolvedValue({
    userId: TEST_USER.id,
    current: 0,
    longest: 0,
    lastDate: null,
  });
  streaksLibMock.computeNextStreak.mockReturnValue({
    current: 1,
    longest: 1,
    lastDate: "2026-08-13",
  });
  streaksLibMock.upsertStreak.mockResolvedValue({
    userId: TEST_USER.id,
    current: 1,
    longest: 1,
    lastDate: "2026-08-13",
  });
});

describe("POST /api/answers", () => {
  describe("정상 시나리오", () => {
    it("유효한 질문에 답변하면 201과 함께 answer/streak/streakUpdateFailed:false를 반환하고 answers에 insert된다", async () => {
      // Given
      const app = buildApp();
      const previousStreak = { userId: TEST_USER.id, current: 2, longest: 5, lastDate: "2026-08-12" };
      const nextStreak = { current: 3, longest: 5, lastDate: "2026-08-13" };
      streaksLibMock.fetchStreak.mockResolvedValue(previousStreak);
      streaksLibMock.computeNextStreak.mockReturnValue(nextStreak);
      streaksLibMock.upsertStreak.mockResolvedValue({ userId: TEST_USER.id, ...nextStreak });

      // When
      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "제 강점은..." });

      // Then
      expect(res.status).toBe(201);
      expect(res.body.answer).toMatchObject({
        questionId: "q1",
        userId: TEST_USER.id,
        body: "제 강점은...",
        createdAt: toKst(NOW_UTC),
      });
      expect(res.body.answer.id).toMatch(new RegExp(`^${UUID_PATTERN}$`));
      expect(res.body.streak).toEqual({ userId: TEST_USER.id, ...nextStreak });
      expect(res.body.streakUpdateFailed).toBe(false);

      // And: answers 테이블에 실제로 insert된다
      expect(supabaseMock.answersInsert).toHaveBeenCalledTimes(1);
      const insertedRow = supabaseMock.answersInsert.mock.calls[0][0] as Record<string, unknown>;
      expect(insertedRow).toMatchObject({
        question_id: "q1",
        user_id: TEST_USER.id,
        body: "제 강점은...",
      });

      // And: 스트릭 파이프라인이 올바른 인자로 호출된다
      expect(streaksLibMock.fetchStreak).toHaveBeenCalledWith(TEST_USER.id);
      expect(streaksLibMock.computeNextStreak).toHaveBeenCalledWith(previousStreak, "2026-08-13");
      expect(streaksLibMock.upsertStreak).toHaveBeenCalledWith(TEST_USER.id, nextStreak);
    });
  });

  describe("엣지 케이스", () => {
    it("questionId 키가 없으면 400 invalid_question_id를 반환하고 아무 것도 저장되지 않는다", async () => {
      const app = buildApp();

      const res = await request(app).post("/api/answers").send({ body: "내용" });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_question_id");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("body가 문자열이 아니면(숫자) 400 invalid_body를 반환한다", async () => {
      const app = buildApp();

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: 12345 });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_body");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("body가 공백만(줄바꿈 포함)이면 400 empty_body를 반환한다", async () => {
      const app = buildApp();

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "   \n  " });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("empty_body");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("body의 trim 이후 길이가 5001자면 400 body_too_long을 반환한다", async () => {
      const app = buildApp();

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "가".repeat(5001) });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("body_too_long");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("questionId가 존재하지 않거나 다른 사용자 소유면 404 question_not_found를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.questionsResolve.mockResolvedValue({ data: null, error: null });

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "not-mine", body: "내용" });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe("question_not_found");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("이미 답변이 있는 질문이면(unique_violation) 409 already_answered와 existingAnswer를 반환하고 스트릭은 변경되지 않는다", async () => {
      const app = buildApp();
      const existingRow = {
        id: "a1",
        question_id: "q1",
        user_id: TEST_USER.id,
        body: "이전에 쓴 답변",
        created_at: NOW_UTC,
      };
      supabaseMock.answersInsertResolve.mockResolvedValue({
        data: null,
        error: { code: "23505", message: "duplicate key value violates unique constraint" },
      });
      supabaseMock.answersSelectResolve.mockResolvedValue({ data: existingRow, error: null });

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "새로 쓴 답변" });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("already_answered");
      expect(res.body.existingAnswer).toMatchObject({
        id: "a1",
        questionId: "q1",
        userId: TEST_USER.id,
        body: "이전에 쓴 답변",
      });
      expect(res.body.existingAnswer.body).not.toBe("새로 쓴 답변");
      expect(streaksLibMock.upsertStreak).not.toHaveBeenCalled();
    });

    it("unique_violation 감지 후 기존 답변 재조회 자체가 DB 에러로 실패하면 409가 아니라 500 internal_error를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.answersInsertResolve.mockResolvedValue({
        data: null,
        error: { code: "23505", message: "duplicate key value violates unique constraint" },
      });
      supabaseMock.answersSelectResolve.mockResolvedValue({
        data: null,
        error: { message: "connection refused" },
      });

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "새로 쓴 답변" });

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("internal_error");
    });

    it("스트릭 upsert가 실패해도 201로 응답하고, streak에는 갱신 전 값을, streakUpdateFailed:true를 반환한다", async () => {
      const app = buildApp();
      const previousStreak = { userId: TEST_USER.id, current: 4, longest: 8, lastDate: "2026-08-12" };
      streaksLibMock.fetchStreak.mockResolvedValue(previousStreak);
      streaksLibMock.upsertStreak.mockRejectedValue(new Error("connection refused"));
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "내용" });

      expect(res.status).toBe(201);
      expect(res.body.answer).toBeDefined();
      expect(res.body.streak).toEqual(previousStreak);
      expect(res.body.streakUpdateFailed).toBe(true);
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });

  describe("에러 케이스", () => {
    it("req.user가 없으면 401 unauthorized를 반환한다", async () => {
      const app = buildApp();
      authMock.requireAuthenticatedUser.mockImplementation((_req: Request, res: Response) => {
        res.status(401).json({ error: "unauthorized", message: "인증되지 않은 요청입니다." });
      });

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "내용" });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe("unauthorized");
      expect(supabaseMock.answersInsert).not.toHaveBeenCalled();
    });

    it("insert가 unique_violation이 아닌 다른 DB 에러로 실패하면 500 internal_error를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.answersInsertResolve.mockResolvedValue({
        data: null,
        error: { code: "57P03", message: "connection refused" },
      });
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

      const res = await request(app)
        .post("/api/answers")
        .send({ questionId: "q1", body: "내용" });

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("internal_error");
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });
});

describe("PUT /api/answers/:id", () => {
  function existingAnswerRow(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: "a1",
      question_id: "q1",
      user_id: TEST_USER.id,
      body: "이전에 쓴 답변",
      created_at: "2026-08-10T00:00:00+00:00",
      ...overrides,
    };
  }

  beforeEach(() => {
    supabaseMock.answersSelectResolve.mockResolvedValue({ data: existingAnswerRow(), error: null });
    supabaseMock.answersUpdateResolve.mockImplementation((patch: unknown) => ({
      data: { ...existingAnswerRow(), ...(patch as Record<string, unknown>) },
      error: null,
    }));
  });

  describe("정상 시나리오", () => {
    it("본문을 교체하면 200과 갱신된 answer를 반환하고 created_at은 원래 값에서 변경되지 않는다", async () => {
      const app = buildApp();

      const res = await request(app)
        .put("/api/answers/a1")
        .send({ body: "새로 다듬은 답변" });

      expect(res.status).toBe(200);
      expect(res.body.answer).toMatchObject({
        id: "a1",
        questionId: "q1",
        userId: TEST_USER.id,
        body: "새로 다듬은 답변",
        createdAt: toKst("2026-08-10T00:00:00+00:00"),
      });

      // And: SET 절에는 body만 포함된다(created_at/question_id/user_id를 손대지 않음)
      const updatePatch = supabaseMock.answersUpdate.mock.calls[0][0] as Record<string, unknown>;
      expect(updatePatch).toEqual({ body: "새로 다듬은 답변" });
    });
  });

  describe("엣지 케이스", () => {
    it("id가 존재하지 않으면 404 answer_not_found를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.answersSelectResolve.mockResolvedValue({ data: null, error: null });

      const res = await request(app).put("/api/answers/unknown-id").send({ body: "내용" });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe("answer_not_found");
      expect(supabaseMock.answersUpdate).not.toHaveBeenCalled();
    });

    it("id가 다른 사용자(u2) 소유면 404 answer_not_found를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.answersSelectResolve.mockResolvedValue({ data: null, error: null }); // user_id 필터로 조회되지 않음

      const res = await request(app).put("/api/answers/a1").send({ body: "내용" });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe("answer_not_found");
      expect(supabaseMock.answersUpdate).not.toHaveBeenCalled();
    });

    it("body가 공백만이면 400 empty_body를 반환한다", async () => {
      const app = buildApp();

      const res = await request(app).put("/api/answers/a1").send({ body: "   " });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("empty_body");
      expect(supabaseMock.answersUpdate).not.toHaveBeenCalled();
    });

    it("body의 trim 이후 길이가 5001자면 400 body_too_long을 반환한다", async () => {
      const app = buildApp();

      const res = await request(app)
        .put("/api/answers/a1")
        .send({ body: "가".repeat(5001) });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("body_too_long");
      expect(supabaseMock.answersUpdate).not.toHaveBeenCalled();
    });

    it("body의 trim 이후 길이가 정확히 5000자면 400으로 거부되지 않고 정상 교체된다(경계값)", async () => {
      const app = buildApp();
      const exactBody = "가".repeat(5000);

      const res = await request(app).put("/api/answers/a1").send({ body: exactBody });

      expect(res.status).toBe(200);
      expect(res.body.answer.body).toBe(exactBody);
    });

    it("성공하면 streaks 관련 함수(fetchStreak/computeNextStreak/upsertStreak)가 어느 것도 호출되지 않는다", async () => {
      const app = buildApp();

      const res = await request(app).put("/api/answers/a1").send({ body: "새로 다듬은 답변" });

      expect(res.status).toBe(200);
      expect(streaksLibMock.fetchStreak).not.toHaveBeenCalled();
      expect(streaksLibMock.computeNextStreak).not.toHaveBeenCalled();
      expect(streaksLibMock.upsertStreak).not.toHaveBeenCalled();
    });
  });

  describe("에러 케이스", () => {
    it("req.user가 없으면 401 unauthorized를 반환한다", async () => {
      const app = buildApp();
      authMock.requireAuthenticatedUser.mockImplementation((_req: Request, res: Response) => {
        res.status(401).json({ error: "unauthorized", message: "인증되지 않은 요청입니다." });
      });

      const res = await request(app).put("/api/answers/a1").send({ body: "내용" });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe("unauthorized");
      expect(supabaseMock.answersUpdate).not.toHaveBeenCalled();
    });

    it("update 쿼리 자체가 DB 에러로 실패하면 500 internal_error를 반환한다", async () => {
      const app = buildApp();
      supabaseMock.answersUpdateResolve.mockResolvedValue({
        data: null,
        error: { message: "connection refused" },
      });
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

      const res = await request(app).put("/api/answers/a1").send({ body: "내용" });

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("internal_error");

      consoleErrorSpy.mockRestore();
    });
  });
});
