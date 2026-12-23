const pad = (n: number) => String(n).padStart(2, "0");

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeKey = (d = new Date()) => `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Local noon, so a clock change can never move the day. */
export const parseDay = (key: string) => new Date(`${key.slice(0, 10)}T12:00:00`);

export function addDays(key: string, days: number) {
  const d = parseDay(key);
  d.setDate(d.getDate() + days);
  return dayKey(d);
}

export const daysBetween = (from: string, to: string) =>
  Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);

export function monthDays(month: Date) {
  const year = month.getFullYear();
  const m = month.getMonth();
  const offset = (new Date(year, m, 1).getDay() + 6) % 7;
  const size = Math.ceil((offset + new Date(year, m + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: size }, (_, i) => new Date(year, m, i + 1 - offset));
}

export function formatDay(key: string, today = dayKey()) {
  const distance = daysBetween(today, key);
  if (distance === 0) return "Today";
  if (distance === 1) return "Tomorrow";
  if (distance === -1) return "Yesterday";
  if (distance > 1 && distance < 7) return parseDay(key).toLocaleDateString("en-GB", { weekday: "long" });
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return parseDay(key).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
  });
}

export function formatMoment(at: string, today = dayKey()) {
  return `${formatDay(at, today)}, ${at.slice(11, 16)}`;
}
