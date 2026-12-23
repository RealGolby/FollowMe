import clsx from "clsx";
import { CalendarDays, Trash2 } from "lucide-react";
import { useState } from "react";

import { draftTodo } from "@/app/drafts";
import { deleteTodo, go, saveTodo, useFilter, useIndex, useWorkspace } from "@/app/store";
import { dayKey, formatDay, timeKey } from "@/domain/dates";
import type { Todo } from "@/domain/types";
import { FilterHint, FilterMenu } from "@/ui/filter-menu";
import { Button, Empty, IconButton, Tick } from "@/ui/kit";

export function TodosPage() {
  const { todos } = useWorkspace();
  const { inScope } = useFilter();
  const [showDone, setShowDone] = useState(false);
  const today = dayKey();
  const mine = todos.filter((t) => inScope(t.videoId));
  const open = mine.filter((t) => !t.doneAt).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const done = mine.filter((t) => t.doneAt).sort((a, b) => b.doneAt!.localeCompare(a.doneAt!));
  const groups: [string, Todo[]][] = [
    ["Overdue", open.filter((t) => t.dueDate && t.dueDate < today)],
    ["Today", open.filter((t) => t.dueDate === today)],
    ["Upcoming", open.filter((t) => t.dueDate && t.dueDate > today)],
    ["No date", open.filter((t) => !t.dueDate)],
  ];
  return (
    <div className="max-w-[900px]">
      <header className="page-head">
        <h1>To-dos</h1>
        <FilterMenu />
      </header>
      <AddTodo videoId={null} withDate />
      {!open.length && (
        <Empty title="Nothing left to do">Add one above, or inside a video to keep it with that video.</Empty>
      )}
      {!open.length && todos.some((t) => !t.doneAt && !inScope(t.videoId)) && <FilterHint />}
      {groups.map(
        ([label, items]) =>
          items.length > 0 && (
            <section key={label} className="-mx-3.5 mt-7">
              <h2 className={clsx("mb-1 px-3.5 text-[15px]", label === "Overdue" && "text-late")}>{label}</h2>
              {items.map((t) => (
                <TodoRow key={t.id} todo={t} />
              ))}
            </section>
          ),
      )}
      {done.length > 0 && (
        <section className="-mx-3.5 mt-7">
          <Button tone="quiet" small className="ml-1" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? "Hide finished" : `Show finished (${done.length})`}
          </Button>
          {showDone && done.map((t) => <TodoRow key={t.id} todo={t} />)}
        </section>
      )}
    </div>
  );
}

export function AddTodo({ videoId, withDate }: { videoId: string | null; withDate?: boolean }) {
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  return (
    <form
      className="mt-1 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        void saveTodo(draftTodo(title, videoId, day || null));
        setTitle("");
      }}
    >
      <input
        className={clsx("input", withDate && "!min-h-12 !px-4 !text-base")}
        aria-label="New to-do"
        placeholder="Add a to-do"
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      {withDate && (
        <input
          type="date"
          className="input !w-40"
          aria-label="Due date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      )}
    </form>
  );
}

export const toggleTodo = (todo: Todo) => void saveTodo({ ...todo, doneAt: todo.doneAt ? null : timeKey() });

export function TodoRow({ todo, compact, plain }: { todo: Todo; compact?: boolean; plain?: boolean }) {
  const { video } = useIndex();
  const [title, setTitle] = useState<string | null>(null);
  const [dating, setDating] = useState(false);
  const linked = compact ? undefined : video.get(todo.videoId ?? "");
  const late = !todo.doneAt && todo.dueDate && todo.dueDate < dayKey();

  function commit() {
    if (title?.trim() && title.trim() !== todo.title) void saveTodo({ ...todo, title });
    setTitle(null);
  }
  return (
    <div className={clsx("row", compact && "!min-h-10 !px-2")}>
      <Tick
        checked={!!todo.doneAt}
        label={todo.doneAt ? `Reopen ${todo.title}` : `Finish ${todo.title}`}
        onChange={() => toggleTodo(todo)}
      />
      <div className="min-w-0 flex-1">
        {title === null ? (
          <button
            type="button"
            className={clsx(
              "block w-full text-left [overflow-wrap:anywhere]",
              todo.doneAt && "text-faint line-through",
            )}
            title="Edit"
            onClick={() => setTitle(todo.title)}
          >
            {todo.title}
          </button>
        ) : (
          <input
            autoFocus
            className="w-full bg-transparent outline-none"
            aria-label="To-do"
            maxLength={300}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setTitle(null);
            }}
          />
        )}
        {linked && (
          <button
            type="button"
            className="block max-w-full truncate text-[12.5px] text-faint hover:text-ink"
            onClick={() => go({ name: "video", id: linked.id })}
          >
            {linked.title}
          </button>
        )}
      </div>
      {dating ? (
        <input
          autoFocus
          type="date"
          className="input !min-h-8 !w-36 !py-1"
          aria-label="Due date"
          defaultValue={todo.dueDate ?? ""}
          onBlur={(e) => {
            const dueDate = e.target.value || null;
            if (dueDate !== todo.dueDate) void saveTodo({ ...todo, dueDate });
            setDating(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      ) : todo.dueDate ? (
        <button
          type="button"
          className={clsx("text-[13px] whitespace-nowrap", late ? "text-late" : "text-soft")}
          title="Change the due date"
          onClick={() => setDating(true)}
        >
          {formatDay(todo.dueDate)}
        </button>
      ) : (
        <IconButton label="Set a due date" className="reveal" onClick={() => setDating(true)}>
          <CalendarDays size={16} />
        </IconButton>
      )}
      {!plain && (
        <IconButton label="Delete to-do" className="reveal -mr-1.5" onClick={() => void deleteTodo(todo.id)}>
          <Trash2 size={15} />
        </IconButton>
      )}
    </div>
  );
}
