import { Link } from "react-router-dom";
import { PhraseBookList } from "./PhraseBookList";

export function PhraseBookPanel({ onClose }: { onClose: () => void }) {
  return (
    <aside className="phrase-book-panel" aria-label="短语本">
      <div className="phrase-book-panel-header">
        <h2>短语本</h2>
        <div className="phrase-book-actions">
          <Link to="/ielts/phrases" className="btn btn-ghost">
            全部短语
          </Link>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭短语本">
            ×
          </button>
        </div>
      </div>
      <div className="phrase-book-panel-body">
        <PhraseBookList />
      </div>
    </aside>
  );
}
