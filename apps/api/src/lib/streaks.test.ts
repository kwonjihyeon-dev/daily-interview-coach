import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeNextStreak,
  fetchStreak,
  toKstDateString,
  upsertStreak,
  type StreakState,
} from "./streaks";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 2절("스트릭 계산 규칙") +
 * 6절("공개 인터페이스 정리") + Acceptance Criteria C.
 *
 * ## 이 파일의 테스트 밀도 — "순수 함수"와 "DB 함수"를 다르게 취급한다
 *
 * `toKstDateString`/`computeNextStreak`는 인자만으로 결정되는 순수 함수이고, 날짜 경계
 * (KST 자정, 월/연 경계, 윤년)는 실제로 버그가 자주 나는 지점이라 이 두 함수는 브랜치·경계값을
 * 촘촘하게 덮는다. `nowMs`는 항상 명시적 epoch ms로 전달하고 `vi.useFakeTimers`는 쓰지 않는다
 * (시스템 시계에 의존하지 않기 위함).
 *
 * `fetchStreak`/`upsertStreak`는 DB(Supabase)에 의존하는 함수라 여기서는 가볍게(계약 검증
 * 수준)만 다룬다 — `../lib/supabaseClient`만 모킹하고, "행이 없으면 기본값을 반환한다"(GET
 * /api/streaks/me의 AC D 엣지케이스가 실제로 기대는 지점) 같은 lib 자체의 계약만 확인한다.
 * `routes/answers.test.ts`/`routes/streaks.test.ts`는 이 모듈(`../lib/streaks`) 전체를
 * 모킹해 라우트의 "호출·응답 반영" 계약만 검증하므로, 이 두 함수의 실제 DB 상호작용 검증은
 * 오직 이 파일에서만 이뤄진다 — 두 계층 중 하나만 했으면 생겼을 검증 공백을 이렇게 메운다.
 */

const TEST_USER_ID = "1a2b3c4d-1111-4111-8111-111111111111";

// ---------------------------------------------------------------------------
// Supabase 클라이언트 모킹 (streaks 테이블 전용, questions.test.ts와 동일한 제네릭
// 체이너블 Proxy 패턴 — 구체적인 쿼리 빌더 메서드 조합에 결합하지 않기 위함)
// ---------------------------------------------------------------------------
const supabaseMock = vi.hoisted(() => {
  const selectResolve = vi.fn();
  const upsertResolve = vi.fn();
  const upsertSpy = vi.fn();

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

  function streaksBuilder(): unknown {
    const base = chainable(() => selectResolve());
    return new Proxy(base as object, {
      get(target, prop, receiver) {
        if (prop === "upsert") {
          return (payload: unknown, options?: unknown) => {
            upsertSpy(payload, options);
            return chainable(() => upsertResolve(payload));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  const from = vi.fn((table: string) => {
    if (table === "streaks") return streaksBuilder();
    throw new Error(`streaks.test.ts의 supabase mock이 예상하지 못한 테이블: ${table}`);
  });

  return { from, selectResolve, upsertResolve, upsertSpy };
});
vi.mock("../lib/supabaseClient", () => ({ supabase: { from: supabaseMock.from } }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("toKstDateString", () => {
  describe("KST 자정 경계", () => {
    it("UTC 2026-08-12T14:59:59.000Z(KST 2026-08-12 23:59:59, 자정 1초 전)이면 '2026-08-12'를 반환한다", () => {
      const nowMs = Date.parse("2026-08-12T14:59:59.000Z");
      expect(toKstDateString(nowMs)).toBe("2026-08-12");
    });

    it("UTC 2026-08-12T15:00:00.000Z(KST 2026-08-13 00:00:00, 자정 정각)이면 '2026-08-13'을 반환한다", () => {
      const nowMs = Date.parse("2026-08-12T15:00:00.000Z");
      expect(toKstDateString(nowMs)).toBe("2026-08-13");
    });
  });
});

describe("computeNextStreak", () => {
  describe("5가지 분기(스펙 2.2절 표)", () => {
    it("lastDate가 오늘(중복 답변)이면 변경 없이 그대로 반환한다", () => {
      const previous: StreakState = { current: 6, longest: 6, lastDate: "2026-08-13" };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual(previous);
    });

    it("lastDate가 오늘보다 미래(이상 상황, 방어적)이면 변경 없이 그대로 반환한다", () => {
      const previous: StreakState = { current: 3, longest: 3, lastDate: "2026-08-14" };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual(previous);
    });

    it("lastDate가 오늘의 어제(연속 답변)이면 current가 +1되고 longest는 기존 값을 유지한다(기존 longest가 더 큼)", () => {
      const previous: StreakState = { current: 5, longest: 10, lastDate: "2026-08-12" };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual({
        current: 6,
        longest: 10,
        lastDate: "2026-08-13",
      });
    });

    it("연속 답변으로 current가 기존 longest와 같아지면 longest도 함께 갱신된다(신기록)", () => {
      const previous: StreakState = { current: 10, longest: 10, lastDate: "2026-08-12" };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual({
        current: 11,
        longest: 11,
        lastDate: "2026-08-13",
      });
    });

    it("lastDate가 null(최초 답변)이면 current/longest가 1로 시작한다", () => {
      const previous: StreakState = { current: 0, longest: 0, lastDate: null };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual({
        current: 1,
        longest: 1,
        lastDate: "2026-08-13",
      });
    });

    it("2일 이상 공백(스트릭 끊김)이면 current는 1로 리셋되지만 longest는 줄어들지 않는다", () => {
      const previous: StreakState = { current: 6, longest: 6, lastDate: "2026-08-10" };
      expect(computeNextStreak(previous, "2026-08-13")).toEqual({
        current: 1,
        longest: 6,
        lastDate: "2026-08-13",
      });
    });
  });

  describe("날짜 경계 — 월/연/윤년", () => {
    it("연 경계(2026-12-31 → 2027-01-01)에서 문자열 비교로 오판하지 않고 연속으로 처리한다", () => {
      const previous: StreakState = { current: 2, longest: 10, lastDate: "2026-12-31" };
      expect(computeNextStreak(previous, "2027-01-01")).toEqual({
        current: 3,
        longest: 10,
        lastDate: "2027-01-01",
      });
    });

    it("윤년 2월 29일(2028-02-29) → 3월 1일 경계에서 연속으로 처리한다", () => {
      const previous: StreakState = { current: 4, longest: 4, lastDate: "2028-02-29" };
      expect(computeNextStreak(previous, "2028-03-01")).toEqual({
        current: 5,
        longest: 5,
        lastDate: "2028-03-01",
      });
    });

    it("평년(비윤년) 2월 28일(2027-02-28) → 3월 1일 경계에서도 연속으로 처리한다(2월에 29일이 없는 해)", () => {
      const previous: StreakState = { current: 1, longest: 3, lastDate: "2027-02-28" };
      expect(computeNextStreak(previous, "2027-03-01")).toEqual({
        current: 2,
        longest: 3,
        lastDate: "2027-03-01",
      });
    });
  });
});

describe("fetchStreak", () => {
  describe("정상 시나리오", () => {
    it("행이 있으면 snake_case 컬럼을 camelCase StreakRecord로 매핑해 반환한다", async () => {
      supabaseMock.selectResolve.mockResolvedValue({
        data: { user_id: TEST_USER_ID, current: 3, longest: 5, last_date: "2026-08-13" },
        error: null,
      });

      const result = await fetchStreak(TEST_USER_ID);

      expect(result).toEqual({
        userId: TEST_USER_ID,
        current: 3,
        longest: 5,
        lastDate: "2026-08-13",
      });
    });
  });

  describe("엣지 케이스", () => {
    it("행이 없으면 기본값({current:0, longest:0, lastDate:null})을 반환한다(자동 insert 없음)", async () => {
      supabaseMock.selectResolve.mockResolvedValue({ data: null, error: null });

      const result = await fetchStreak(TEST_USER_ID);

      expect(result).toEqual({
        userId: TEST_USER_ID,
        current: 0,
        longest: 0,
        lastDate: null,
      });
    });
  });

  describe("에러 케이스", () => {
    it("DB 조회 자체가 에러면 예외를 던진다", async () => {
      supabaseMock.selectResolve.mockResolvedValue({
        data: null,
        error: { message: "connection refused" },
      });

      await expect(fetchStreak(TEST_USER_ID)).rejects.toBeTruthy();
    });
  });
});

describe("upsertStreak", () => {
  describe("정상 시나리오", () => {
    it("올바른 payload(user_id/current/longest/last_date)로 upsert를 호출하고 매핑된 StreakRecord를 반환한다", async () => {
      const next = { current: 3, longest: 5, lastDate: "2026-08-13" };
      supabaseMock.upsertResolve.mockImplementation((payload: unknown) => ({
        data: payload,
        error: null,
      }));

      const result = await upsertStreak(TEST_USER_ID, next);

      expect(supabaseMock.upsertSpy).toHaveBeenCalledTimes(1);
      const [payload] = supabaseMock.upsertSpy.mock.calls[0] as [Record<string, unknown>];
      expect(payload).toMatchObject({
        user_id: TEST_USER_ID,
        current: 3,
        longest: 5,
        last_date: "2026-08-13",
      });
      expect(result).toEqual({ userId: TEST_USER_ID, ...next });
    });
  });

  describe("에러 케이스", () => {
    it("DB upsert 자체가 에러면 예외를 던진다", async () => {
      supabaseMock.upsertResolve.mockResolvedValue({
        data: null,
        error: { message: "connection refused" },
      });

      await expect(
        upsertStreak(TEST_USER_ID, { current: 1, longest: 1, lastDate: "2026-08-13" }),
      ).rejects.toBeTruthy();
    });
  });
});
