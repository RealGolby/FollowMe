import { useEffect, useRef, useState } from "react";

const pending = new Set<() => void>();
/** Writes everything still waiting for a pause in typing. Runs before the window closes. */
export const flushAutosaves = () => [...pending].forEach((flush) => flush());

/** Keeps what is being typed locally and saves after a short pause, on blur and when the field goes away. */
export function useAutosave<T>(initial: T, save: (value: T) => void, delay = 500) {
  const [value, setValue] = useState(initial);
  const saver = useRef(save);
  const waiting = useRef<{ value: T } | null>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => {
    saver.current = save;
  });

  const [flush] = useState(() => () => {
    window.clearTimeout(timer.current);
    const next = waiting.current;
    waiting.current = null;
    pending.delete(flush);
    if (next) saver.current(next.value);
  });
  useEffect(() => flush, [flush]);

  function change(next: T) {
    setValue(next);
    waiting.current = { value: next };
    pending.add(flush);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, delay);
  }
  return [value, change, flush] as const;
}
