import type { TrendPoint } from "../logic/typingService";

const WIDTH = 640;
const HEIGHT = 200;
const PADDING = { top: 16, right: 16, bottom: 28, left: 40 };
const GRID_LINES = 4;

function scale(points: TrendPoint[]) {
  const max = Math.max(...points.map((p) => p.wpm), 1);
  const top = Math.ceil(max / 10) * 10;
  const innerWidth = WIDTH - PADDING.left - PADDING.right;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const x = (index: number) =>
    PADDING.left +
    (points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth);
  const y = (value: number) => PADDING.top + innerHeight - (value / top) * innerHeight;
  return { top, x, y };
}

function linePath(
  points: TrendPoint[],
  pick: (p: TrendPoint) => number,
  s: ReturnType<typeof scale>,
) {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${s.x(i).toFixed(1)},${s.y(pick(p)).toFixed(1)}`)
    .join(" ");
}

/** §6.1.8：简单的 WPM 趋势折线图（按时间从早到晚），实线为 WPM，虚线为净速度 */
export function WpmTrendChart({ points }: { points: TrendPoint[] }) {
  if (points.length === 0) return null;
  const s = scale(points);
  const grid = Array.from({ length: GRID_LINES + 1 }, (_, i) => (s.top / GRID_LINES) * i);

  return (
    <figure className="wpm-trend">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`最近 ${points.length} 次测试的 WPM 趋势`}
      >
        {grid.map((value) => (
          <g key={value}>
            <line
              className="wpm-trend-grid"
              x1={PADDING.left}
              x2={WIDTH - PADDING.right}
              y1={s.y(value)}
              y2={s.y(value)}
            />
            <text
              className="wpm-trend-axis"
              x={PADDING.left - 6}
              y={s.y(value) + 4}
              textAnchor="end"
            >
              {value}
            </text>
          </g>
        ))}
        <path className="wpm-trend-net" d={linePath(points, (p) => p.netWpm, s)} />
        <path className="wpm-trend-line" d={linePath(points, (p) => p.wpm, s)} />
        {points.map((p, i) => (
          <circle key={p.createdAt} className="wpm-trend-dot" cx={s.x(i)} cy={s.y(p.wpm)} r={3.5}>
            <title>{`${new Date(p.createdAt).toLocaleString("zh-CN")}：${p.wpm.toFixed(1)} WPM`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="muted">
        最近 {points.length} 次测试（从左到右由早到晚）· 实线 WPM · 虚线净速度
      </figcaption>
    </figure>
  );
}
