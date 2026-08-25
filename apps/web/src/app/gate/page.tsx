import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sanitizeNextPath } from "../../lib/sanitizeNextPath";
import { VISITOR_COOKIE_NAME, isValidVisitorEmailCookieValue } from "../../lib/visitorCookie";
import styles from "../paperCard.module.scss";
import { GateForm } from "./GateForm";

/**
 * 대상 스펙: .claude/artifacts/spec/이메일-방문자-게이트_spec.md "게이트 페이지" 절.
 *
 * Server Component. 이미 유효한(형식 검사 통과) 쿠키가 있으면 폼을 그리지 않고 즉시
 * next(안전성 검증 후) 또는 "/"로 리다이렉트한다.
 *
 * 단 `reason=expired`일 때는 쿠키가 있어도 리다이렉트하지 않는다. 이 파라미터는
 * `apiClient`가 apps/api의 401을 받아 붙이는 것으로, "서버가 이 쿠키를 거부했다"는 뜻이다.
 * 여기서 "유효함"의 정의가 두 개라는 점이 문제가 된다 — 이 페이지와 `proxy.ts`는 쿠키
 * **형식만** 검사하고(매 네비게이션마다 DB를 조회하지 않으려는 의도적 설계), apps/api는
 * DB를 조회한다. 형식은 맞지만 `users` 테이블에 없는 이메일이면 둘의 판단이 어긋나,
 * 리다이렉트를 막지 않을 경우 사용자는 아무 안내 없이 원래 화면으로 튕기고 게이트 폼에
 * 영영 도달하지 못한다(쿠키를 직접 지워야만 탈출 가능).
 */
interface GatePageProps {
  searchParams: Promise<{ next?: string; reason?: string }>;
}

export default async function GatePage(props: GatePageProps) {
  const searchParams = await props.searchParams;
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(VISITOR_COOKIE_NAME)?.value;

  // 서버가 쿠키를 거부해 되돌아온 경우(reason=expired)에는 쿠키 형식이 유효해도 통과시키지
  // 않는다 — 통과시키면 401을 낸 화면으로 다시 보내 무한히 튕기게 된다.
  const isRejectedByServer = searchParams.reason === "expired";

  if (!isRejectedByServer && isValidVisitorEmailCookieValue(cookieValue)) {
    redirect(sanitizeNextPath(searchParams.next));
  }

  const nextPath = sanitizeNextPath(searchParams.next);

  return (
    <main className="screen-shell">
      <div className={`${styles.card} relative w-full max-w-md p-8 sm:p-10`}>
        <span aria-hidden className={styles.cornerFold} />
        <div className={`${styles.ticket} space-y-6`}>
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] text-mute">
              <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-indigo" />
              출입 확인 · ACCESS
            </p>
            <h1 className="font-display text-xl font-semibold leading-snug text-ink">
              등록된 이메일을 입력하세요
            </h1>
            <p className="text-sm leading-relaxed text-mute">
              한 사람을 위해 만든 도구예요. 등록된 주소만 들어올 수 있습니다.
            </p>
          </div>

          {searchParams.reason === "expired" && (
            <p className="rounded-sm bg-clay-dim px-3 py-2 text-sm leading-relaxed text-clay">
              인증 정보를 확인할 수 없습니다. 등록된 이메일을 다시 입력해주세요.
            </p>
          )}

          <GateForm nextPath={nextPath} />
        </div>
      </div>
    </main>
  );
}
