import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, Eye, ListFilter } from "lucide-react";
import type { ReactNode } from "react";

import { setFormat, showEverything, toggleChannel, toggleProject, useApp, useWorkspace } from "@/app/store";
import type { Format } from "@/domain/types";
import { Button, PlatformGlyph } from "@/ui/kit";

const FORMATS: [Format | "all", string][] = [
  ["all", "Shorts and long videos"],
  ["short", "Only Shorts"],
  ["long", "Only long videos"],
];

/** Names of what the filter leaves out right now. */
function useHidden() {
  const { projects, channels } = useWorkspace();
  const format = useApp((s) => s.format);
  const hidden = [...projects, ...channels].filter((x) => x.archived).map((x) => x.name);
  if (format !== "all") hidden.push(format === "short" ? "long videos" : "Shorts");
  return hidden;
}

/** The same filter on every page. What it hides stays hidden until it's switched back on. */
export function FilterMenu() {
  const { projects, channels } = useWorkspace();
  const format = useApp((s) => s.format);
  const hidden = useHidden();
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        <Button title={hidden.length ? `Hidden: ${hidden.join(", ")}` : "Choose what every page shows"}>
          <ListFilter size={16} />
          Filter
          {hidden.length > 0 && <span className="filter-count tabular">{hidden.length}</span>}
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu filter-menu" align="end" sideOffset={6} collisionPadding={12}>
          {projects.length > 0 && <Menu.Label>Projects</Menu.Label>}
          {projects.map((p) => (
            <Toggle key={p.id} checked={!p.archived} onToggle={() => toggleProject(p)}>
              <i className="dot mx-1.5" style={{ background: p.color }} />
              {p.name}
            </Toggle>
          ))}
          {channels.length > 0 && <Menu.Label>Channels</Menu.Label>}
          {channels.map((c) => (
            <Toggle key={c.id} checked={!c.archived} onToggle={() => toggleChannel(c)}>
              <PlatformGlyph platform={c.platform} size={21} />
              {c.name}
            </Toggle>
          ))}
          <Menu.Label>Format</Menu.Label>
          <Menu.RadioGroup value={format} onValueChange={(value) => setFormat(value as Format | "all")}>
            {FORMATS.map(([value, label]) => (
              <Menu.RadioItem key={value} value={value} onSelect={(event) => event.preventDefault()}>
                {label}
                <Mark />
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
          {hidden.length > 0 && (
            <>
              <Menu.Separator className="my-1.5 h-px bg-line" />
              <Menu.Item onSelect={showEverything}>
                <Eye size={16} className="text-soft" />
                Show everything
              </Menu.Item>
            </>
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

const Mark = () => (
  <Menu.ItemIndicator className="ml-auto">
    <Check size={16} strokeWidth={2.6} />
  </Menu.ItemIndicator>
);

function Toggle({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <Menu.CheckboxItem
      checked={checked}
      onCheckedChange={onToggle}
      // Stays open, so several can be switched in one go.
      onSelect={(event) => event.preventDefault()}
    >
      {children}
      <Mark />
    </Menu.CheckboxItem>
  );
}

/** Under an empty page, so nobody looks for videos that are only hidden. */
export function FilterHint() {
  const hidden = useHidden();
  if (!hidden.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-3 px-3.5 text-soft">
      Hidden by the filter: {hidden.join(", ")}
      <Button small onClick={showEverything}>
        Show everything
      </Button>
    </p>
  );
}
