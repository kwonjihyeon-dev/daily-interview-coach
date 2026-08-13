import { ResumeUploadForm } from "./ResumeUploadForm";

export default function HomePage() {
  return (
    <main className="screen-shell">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
        매일 면접 코치
      </h1>
      <ResumeUploadForm />
    </main>
  );
}
