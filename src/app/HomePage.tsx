import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ResumeEntry } from "../shared/resume/lastWriting";
import { useSettingsStore } from "../shared/settings/settingsStore";
import { APP_MODULES } from "./modules";
import { ColorModeControl } from "../shared/theme/ColorModeControl";
import { loadResumeEntry } from "./resume";

export function HomePage() {
  const appTitle = useSettingsStore((s) => s.settings.appTitle);
  const [stats, setStats] = useState<Record<string, string>>({});
  const [resume, setResume] = useState<ResumeEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadResumeEntry()
      .then((entry) => {
        if (!cancelled) setResume(entry);
      })
      .catch((error: unknown) => console.warn("[home] 读取上次写作位置失败", error));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        APP_MODULES.map(async (m) => [m.id, await m.getStatLabel()] as const),
      );
      if (!cancelled) {
        setStats(Object.fromEntries(entries));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="home-page">
      <header className="home-top">
        <div />
        <div className="home-top-actions">
          <ColorModeControl compact />
          <Link to="/settings" className="settings-gear" aria-label="设置" title="设置">
            ⚙
          </Link>
        </div>
      </header>

      <div className="home-hero">
        <h1 className="home-title">{appTitle}</h1>
        <p className="home-subtitle">本地多功能打字空间 · 写作、练习、辅导互不干扰</p>
      </div>

      {resume && (
        <Link to={resume.path} className="home-resume" aria-label="继续上次写作">
          <span className="home-resume-kicker">继续上次写作</span>
          <span className="home-resume-title">{resume.title}</span>
          <span className="home-resume-detail">{resume.detail}</span>
          <span className="home-resume-go" aria-hidden>
            →
          </span>
        </Link>
      )}

      <div className="home-cards">
        {APP_MODULES.map((mod) => (
          <Link key={mod.id} to={mod.path} className="home-card">
            <div className="home-card-kicker">{mod.name}</div>
            <h2 className="home-card-title">{mod.subtitle}</h2>
            <p className="home-card-desc">{mod.description}</p>
            <div className="home-card-stat">{stats[mod.id] ?? "加载中…"}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
