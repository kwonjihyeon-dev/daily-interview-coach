import { supabase } from "./supabaseClient";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 2절("스트릭 계산 규칙") +
 * 6절("공개 인터페이스 정리").
 *
 * `toKstDateString`/`computeNextStreak`는 인자만으로 결과가 결정되는 순수 함수라 DB 접근과
 * 분리했다(테스트 용이성). `fetchStreak`/`upsertStreak`만 `streaks` 테이블에 접근한다.
 */

export interface StreakState {
  current: number;
  longest: number;
  lastDate: string | null; // YYYY-MM-DD, DB의 `date` 컬럼 값 그대로
}

export interface StreakRecord extends StreakState {
  userId: string;
}

/** 서버 실행 시각(UTC epoch ms, 기본값 Date.now())을 KST 캘린더 날짜(YYYY-MM-DD)로 변환 */
export function toKstDateString(nowMs: number = Date.now()): string {
  const kstDate = new Date(nowMs + 9 * 60 * 60 * 1000);
  const yyyy = kstDate.getUTCFullYear();
  const mm = String(kstDate.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(kstDate.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** 어제 날짜(YYYY-MM-DD)를 UTC 기준 Date 연산으로 구한다 — 월/연 경계·윤년은 Date 객체가 알아서 처리한다 */
function previousDateString(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const yyyy = prev.getUTCFullYear();
  const mm = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(prev.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function computeNextStreak(previous: StreakState, todayKst: string): StreakState {
  // 오늘 이미 답변했거나(하루 중복 답변) lastDate가 미래인 이상 상황(방어적) — 변경 없음
  if (previous.lastDate !== null && previous.lastDate >= todayKst) {
    return previous;
  }

  const yesterdayKst = previousDateString(todayKst);
  const nextCurrent = previous.lastDate === yesterdayKst ? previous.current + 1 : 1;

  return {
    current: nextCurrent,
    longest: Math.max(previous.longest, nextCurrent),
    lastDate: todayKst,
  };
}

function mapRow(userId: string, row: { current: number; longest: number; last_date: string | null } | null): StreakRecord {
  if (!row) {
    return { userId, current: 0, longest: 0, lastDate: null };
  }
  return { userId, current: row.current, longest: row.longest, lastDate: row.last_date };
}

/** streaks 행을 조회한다. 행이 없으면 기본값을 반환한다(자동 insert 없음 — GET은 부수효과를 갖지 않는다) */
export async function fetchStreak(userId: string): Promise<StreakRecord> {
  const { data, error } = await supabase
    .from("streaks")
    .select("current, longest, last_date")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`streaks 조회 실패: ${JSON.stringify(error)}`);
  }

  return mapRow(userId, data);
}

/** streaks 행을 upsert한다(PK가 user_id 단일 컬럼이라 upsert가 성립). */
export async function upsertStreak(
  userId: string,
  next: { current: number; longest: number; lastDate: string },
): Promise<StreakRecord> {
  const { data, error } = await supabase
    .from("streaks")
    .upsert(
      { user_id: userId, current: next.current, longest: next.longest, last_date: next.lastDate },
      { onConflict: "user_id" },
    )
    .select("current, longest, last_date")
    .single();

  if (error) {
    throw new Error(`streaks upsert 실패: ${JSON.stringify(error)}`);
  }

  return mapRow(userId, data);
}
