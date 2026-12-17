import { BAND_MAX } from "../constants";
import { formatBand } from "../logic/bandScores";
import type { IeltsScoreRecord } from "../types";

/** 卡片约 380px 宽，画布按这个尺寸定，文字基本不缩放 */
const WIDTH = 400;
const HEIGHT = 200;
const PADDING = { top: 18, right: 16, bottom: 26, left: 28 };
/** 第一个和最后一个点离坐标轴留出空间，数值标签不压在轴上 */
const INSET_X = 22;
/** y 轴从 3 分起，大多数分数集中在 4–8；更低的分数画在底线上，数值照常标出 */
const Y_MIN = 3;
const GRID_BANDS = [3, 4, 5, 6, 7, 8, 9];

function scale(count: number) {
  const innerWidth = WIDTH - PADDING.left - PADDING.right - INSET_X * 2;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const x = (index: number) =>
    PADDING.left + INSET_X + (count === 1 ? innerWidth / 2 : (index / (count - 1)) * innerWidth);
  const y = (value: number) =>
    PADDING.top +
    innerHeight -
    ((Math.max(value, Y_MIN) - Y_MIN) / (BAND_MAX - Y_MIN)) * innerHeight;
  return { x, y };
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** §7.5 第 3 条：分数趋势折线图（按时间从早到晚）；实线为总分，虚线为目标分数 */
export function BandTrendChart({
  title,
  records,
  targetBand = null,
}: {
  title: string;
  records: IeltsScoreRecord[];
  targetBand?: number | null;
}) {
  if (records.length === 0) {
    return (
      <figure className="ielts-trend ielts-trend-empty">
        <figcaption>
          <strong>{title}</strong>
        </figcaption>
        <p className="muted">还没有分数记录。点「全面批改」或「评估分数」后会自动记录。</p>
      </figure>
    );
  }
  const s = scale(records.length);
  const path = records
    .map((r, i) => `${i === 0 ? "M" : "L"}${s.x(i).toFixed(1)},${s.y(r.overall).toFixed(1)}`)
    .join(" ");
  const labelEvery = Math.max(1, Math.ceil(records.length / 8));

  return (
    <figure className="ielts-trend">
      <figcaption>
        <strong>{title}</strong>
        <span className="muted">
          {records.length} 次 · 最近 {formatBand(records.at(-1)!.overall)}{" "}
          分（仅供参考，非官方评分）
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}总分趋势`}>
        {GRID_BANDS.map((band) => (
          <g key={band}>
            <line
              className="ielts-trend-grid"
              x1={PADDING.left}
              x2={WIDTH - PADDING.right}
              y1={s.y(band)}
              y2={s.y(band)}
            />
            <text
              className="ielts-trend-axis"
              x={PADDING.left - 6}
              y={s.y(band) + 4}
              textAnchor="end"
            >
              {band}
            </text>
          </g>
        ))}
        {targetBand != null ? (
          <g>
            <line
              className="ielts-trend-target"
              x1={PADDING.left}
              x2={WIDTH - PADDING.right}
              y1={s.y(targetBand)}
              y2={s.y(targetBand)}
            />
            <text
              className="ielts-trend-target-label"
              x={WIDTH - PADDING.right}
              y={s.y(targetBand) - 4}
              textAnchor="end"
            >
              目标 {formatBand(targetBand)}
            </text>
          </g>
        ) : null}
        <path className="ielts-trend-line" d={path} />
        {records.map((r, i) => (
          <g key={r.id}>
            <circle
              className={`ielts-trend-dot ${r.essayDeleted ? "ielts-trend-dot-deleted" : ""}`}
              cx={s.x(i)}
              cy={s.y(r.overall)}
              r={4}
            >
              <title>{`${new Date(r.createdAt).toLocaleString("zh-CN", { hour12: false })} · ${r.essayLabel}${r.essayDeleted ? "（作文已删除）" : ""}：总分 ${formatBand(r.overall)}`}</title>
            </circle>
            <text
              className="ielts-trend-value"
              x={s.x(i)}
              y={s.y(r.overall) - 8}
              textAnchor="middle"
            >
              {formatBand(r.overall)}
            </text>
            {i % labelEvery === 0 || i === records.length - 1 ? (
              <text
                className="ielts-trend-axis"
                x={s.x(i)}
                y={HEIGHT - PADDING.bottom + 16}
                textAnchor="middle"
              >
                {shortDate(r.createdAt)}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
    </figure>
  );
}
