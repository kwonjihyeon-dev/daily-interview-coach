import { Router, type Request, type Response } from "express";
import { requireAuthenticatedUser } from "../middleware/requireAuthenticatedUser";
import { fetchStreak } from "../lib/streaks";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-저장_spec.md (v3) 5절(`GET /api/streaks/me`).
 *
 * `requireAuthenticatedUser`는 resume.ts/questions.ts와 동일하게 이 라우터 내부에서
 * 직접 체이닝한다. 이 라우트는 `fetchStreak`의 결과를 그대로 응답에 반영하는 것 외에
 * 별도의 로직을 갖지 않는다(부수효과 없음 — 행이 없어도 insert하지 않는다).
 */

const router: ReturnType<typeof Router> = Router();

function sendError(res: Response, status: number, error: string, message: string): void {
  res.status(status).json({ error, message });
}

async function getMyStreak(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    sendError(res, 401, "unauthorized", "인증되지 않은 요청입니다.");
    return;
  }

  try {
    const streak = await fetchStreak(user.id);
    res.status(200).json({ streak });
  } catch (err) {
    console.error("[streaks] me 조회 실패:", err);
    sendError(res, 500, "internal_error", "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.");
  }
}

router.get("/me", requireAuthenticatedUser, getMyStreak);

export default router;
