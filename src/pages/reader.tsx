import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AArrowDown, AArrowUp, ArrowLeft, ArrowRight, X } from "lucide-react";
import { useState } from "react";

import type { Scene } from "@/domain/types";
import { IconButton } from "@/ui/kit";

/** Full-screen reading, one scene at a time, for recording a voice-over. */
export function Reader({
  title,
  language,
  scenes: all,
  onClose,
}: {
  title: string;
  language: string;
  scenes: Scene[];
  onClose: () => void;
}) {
  const scenes = all.filter((s) => s.spoken.trim());
  const [index, setIndex] = useState(0);
  const [size, setSize] = useState(44);
  const scene = scenes[index]!;
  const step = (by: number) => setIndex((i) => Math.min(scenes.length - 1, Math.max(0, i + by)));
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          className="reader"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          tabIndex={-1}
          onKeyDown={(event) => {
            const forward = [" ", "ArrowRight", "ArrowDown", "PageDown"].includes(event.key);
            if (!forward && !["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) return;
            event.preventDefault();
            step(forward ? 1 : -1);
          }}
        >
          <header className="flex items-center gap-1 p-5">
            <DialogPrimitive.Title className="mr-auto truncate text-base">{title}</DialogPrimitive.Title>
            <IconButton label="Smaller text" onClick={() => setSize((s) => Math.max(24, s - 6))}>
              <AArrowDown size={20} />
            </IconButton>
            <IconButton label="Larger text" onClick={() => setSize((s) => Math.min(92, s + 6))}>
              <AArrowUp size={20} />
            </IconButton>
            <IconButton label="Close (Esc)" onClick={onClose}>
              <X size={20} />
            </IconButton>
          </header>
          <div className="flex min-h-0 flex-1 overflow-y-auto px-[9vw] py-6">
            <p
              className="selectable m-auto w-full max-w-[1150px] leading-[1.35] font-semibold tracking-tight whitespace-pre-wrap"
              lang={language}
              style={{ fontSize: size }}
            >
              {scene.spoken}
            </p>
          </div>
          <footer className="flex min-h-24 items-center justify-center gap-4 p-5 text-soft">
            <IconButton label="Previous scene" disabled={index === 0} onClick={() => step(-1)}>
              <ArrowLeft size={20} />
            </IconButton>
            <span className="tabular">
              {index + 1} of {scenes.length}
            </span>
            <IconButton label="Next scene (Space)" disabled={index === scenes.length - 1} onClick={() => step(1)}>
              <ArrowRight size={20} />
            </IconButton>
            {scene.visual && <span className="absolute left-[9vw] max-w-[28vw] truncate">We see: {scene.visual}</span>}
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
