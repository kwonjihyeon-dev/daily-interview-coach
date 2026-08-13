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
 */
interface GatePageProps {
  searchParams: Promise<{ next?: string; reason?: string }>;
}

export default async function GatePage(props: GatePageProps) {
  const searchParams = await props.searchParams;
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(VISITOR_COOKIE_NAME)?.value;

  if (isValidVisitorEmailCookieValue(cookieValue)) {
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
              인증이 만료되었습니다. 이메일을 다시 입력해주세요.
            </p>
          )}

          <GateForm nextPath={nextPath} />
        </div>
      </div>
    </main>
  );
}
