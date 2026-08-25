import { NextResponse, type NextRequest } from "next/server";
import { apiPost } from "../../../../../lib/apiClient";

/**
 * 대상 스펙: .claude/artifacts/spec/답변-피드백_spec.md (v2) 5절(Route Handler
 * `/api/answers/[id]/feedback`) + Acceptance Criteria D.
 *
 * `questions/generate/route.ts`와 동일한 패스스루 패턴 — 바디 없이 apps/api를 호출하고
 * 상태코드/바디를 그대로 통과시킨다. Next 16.3부터 동적 세그먼트의 `params`는
 * `Promise<{id}>`이므로(`apps/web/node_modules/next/dist/docs/01-app/03-api-reference/
 * 03-file-conventions/route.md:82-91`) `await params`로 풀어 전달한다.
 */

const INTERNAL_ERROR_MESSAGE = "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;
    const result = await apiPost(`/api/answers/${id}/feedback`);

    if (result.kind === "unauthenticated") {
      return NextResponse.json(
        { error: "unauthorized", message: "인증되지 않은 요청입니다." },
        { status: 401 },
      );
    }

    const body = await result.response.json();
    return NextResponse.json(body, { status: result.response.status });
  } catch {
    return NextResponse.json(
      { error: "internal_error", message: INTERNAL_ERROR_MESSAGE },
      { status: 500 },
    );
  }
}
