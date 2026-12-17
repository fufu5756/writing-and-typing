import { ErrorBoundary } from "../../../app/ErrorBoundary";
import { PageShell } from "../../../shared/components/PageShell";
import { PhraseBookList } from "../components/PhraseBookList";

function IeltsPhrasePageInner() {
  return (
    <PageShell title="雅思作文 · 短语本" back={{ to: "/ielts", label: "作文列表" }}>
      <p className="muted">
        词汇替换、句式和易错点。可以修改或删除。这些内容只留在雅思区，小说区的 AI 看不到。
      </p>
      <PhraseBookList />
    </PageShell>
  );
}

export function IeltsPhrasePage() {
  return (
    <ErrorBoundary moduleName="雅思作文">
      <IeltsPhrasePageInner />
    </ErrorBoundary>
  );
}
