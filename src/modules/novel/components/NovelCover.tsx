import { useEffect, useState } from "react";
import { loadCoverUrl } from "../logic/coverService";
import { placeholderCoverColor, placeholderCoverInitial } from "../logic/placeholderCover";

interface NovelCoverProps {
  title: string;
  coverFile: string | null;
  className?: string;
}

/** 有封面显示图片；没有或文件丢失时显示「标题首字 + 柔和底色」占位封面（§5.2） */
export function NovelCover({ title, coverFile, className = "" }: NovelCoverProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    if (coverFile) {
      void loadCoverUrl(coverFile).then((loaded) => {
        if (!cancelled) setUrl(loaded);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [coverFile]);

  if (url) {
    return <img className={`novel-cover ${className}`} src={url} alt={`《${title}》封面`} />;
  }
  return (
    <div
      className={`novel-cover novel-cover-placeholder ${className}`}
      style={{ background: placeholderCoverColor(title) }}
      aria-label={`《${title}》默认封面`}
    >
      <span>{placeholderCoverInitial(title)}</span>
    </div>
  );
}
