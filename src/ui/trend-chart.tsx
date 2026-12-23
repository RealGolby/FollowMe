import { useEffect, useRef, useState } from "react";

import { daysBetween, formatDay } from "@/domain/dates";
import { formatCompact, formatNumber, ticks } from "@/domain/numbers";

interface Point {
  day: string;
  value: number;
}
const HEIGHT = 128;
const PAD = { top: 10, right: 8, bottom: 20, left: 44 };

/** One line on its own scale. Days are spaced by real time, so gaps between entries stay visible. */
export function TrendChart({ label, points }: { label: string; points: Point[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  if (points.length < 2) {
    return (
      <div ref={box} className="mt-3 flex items-center text-[13px] text-faint" style={{ height: HEIGHT }}>
        {points.length ? "One more count and the trend appears here." : "No counts in this period."}
      </div>
    );
  }
  const values = points.map((p) => p.value);
  const axis = ticks(Math.min(...values), Math.max(...values), 2);
  const [low, high] = [axis[0]!, axis.at(-1)!];
  const span = daysBetween(points[0]!.day, points.at(-1)!.day);
  const x = (p: Point) => PAD.left + (daysBetween(points[0]!.day, p.day) / span) * (width - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - low) / (high - low || 1)) * (HEIGHT - PAD.top - PAD.bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(1)} ${y(p.value).toFixed(1)}`).join("");
  const base = HEIGHT - PAD.bottom;
  const marked = points[active ?? points.length - 1]!;

  return (
    <div
      ref={box}
      className="relative mt-3 rounded-md"
      tabIndex={0}
      role="img"
      aria-label={`${label}: ${points.map((p) => `${formatDay(p.day)} ${formatNumber(p.value)}`).join(", ")}`}
      onPointerMove={(event) => {
        const at = event.clientX - box.current!.getBoundingClientRect().left;
        const distances = points.map((p) => Math.abs(x(p) - at));
        setActive(distances.indexOf(Math.min(...distances)));
      }}
      onPointerLeave={() => setActive(null)}
      onBlur={() => setActive(null)}
      onKeyDown={(event) => {
        const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        setActive(Math.min(points.length - 1, Math.max(0, (active ?? points.length - 1) + step)));
      }}
    >
      <svg width={width} height={HEIGHT} className="block" aria-hidden>
        {axis.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--faint)" className="tabular">
              {formatCompact(v)}
            </text>
          </g>
        ))}
        <path d={line} fill="none" stroke="var(--chart)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {active !== null && (
          <line x1={x(marked)} x2={x(marked)} y1={PAD.top} y2={base} stroke="var(--faint)" strokeWidth="1" />
        )}
        <circle cx={x(marked)} cy={y(marked.value)} r="4.5" fill="var(--chart)" stroke="#17191d" strokeWidth="2" />
        <text x={PAD.left} y={HEIGHT - 4} fontSize="11" fill="var(--faint)">
          {formatDay(points[0]!.day)}
        </text>
        <text x={width - PAD.right} y={HEIGHT - 4} textAnchor="end" fontSize="11" fill="var(--faint)">
          {formatDay(points.at(-1)!.day)}
        </text>
      </svg>
      {active !== null && (
        <div
          className="tooltip"
          style={{ top: -30, left: Math.min(Math.max(x(marked), 44), width - 44), translate: "-50% 0" }}
        >
          <b className="tabular">{formatNumber(marked.value)}</b>
          {formatDay(marked.day)}
        </div>
      )}
    </div>
  );
}
