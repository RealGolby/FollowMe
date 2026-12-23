import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AArrowDown, AArrowUp, ArrowLeft, ArrowRight, BookOpen, Copy, X } from "lucide-react";
import { useRef, useState } from "react";

import { copyText } from "@/app/store";
import { NOTE, spokenText, type Content } from "@/domain/script";
import { Button, IconButton } from "@/ui/kit";

interface Props {
  title: string;
  language: string;
  content: Content;
}

/** Shows notes in brackets fainter than the words you say. */
export function ScriptText({ children }: { children: string }) {
  return children.split(NOTE).map((part, i) =>
    i % 2 ? (
      <span key={i} className="text-faint">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function ReadAndCopy(props: Props) {
  const { content } = props;
  const [reading, setReading] = useState(false);
  const spoken = spokenText(content);
  return (
    <>
      <Button small disabled={!spoken} onClick={() => setReading(true)}>
        <BookOpen size={15} />
        Read
      </Button>
      {content.scenes.length ? (
        <Button small disabled={!spoken} onClick={() => void copyText(spoken, "Spoken lines")}>
          <Copy size={15} />
          Copy lines
        </Button>
      ) : (
        <Button small disabled={!content.text.trim()} onClick={() => void copyText(content.text.trim(), "Script")}>
          <Copy size={15} />
          Copy
        </Button>
      )}
      {reading && <Reader {...props} onClose={() => setReading(false)} />}
    </>
  );
}

/** Full-screen reading for recording a voice-over: the whole text, or one scene at a time. */
function Reader({ title, language, content, onClose }: Props & { onClose: () => void }) {
  const pages = content.scenes.length
    ? content.scenes.filter((s) => s.spoken.trim())
    : [{ spoken: content.text.trim(), visual: "" }];
  const [index, setIndex] = useState(0);
  const [size, setSize] = useState(44);
  const area = useRef<HTMLDivElement>(null);
  const page = pages[index]!;
  function step(by: number) {
    setIndex((i) => Math.min(pages.length - 1, Math.max(0, i + by)));
    area.current?.scrollTo({ top: 0 });
  }
  /** Scrolls through a long page before it turns to the next one. */
  function move(by: number) {
    const { scrollTop, scrollHeight, clientHeight } = area.current!;
    const left = by > 0 ? scrollHeight - clientHeight - scrollTop : scrollTop;
    if (left > 1) area.current!.scrollBy({ top: by * clientHeight * 0.6, behavior: "smooth" });
    else step(by);
  }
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
            move(forward ? 1 : -1);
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
          <div ref={area} className="flex min-h-0 flex-1 overflow-y-auto px-[9vw] py-6">
            <p
              className="selectable m-auto w-full max-w-[1150px] leading-[1.35] font-semibold tracking-tight whitespace-pre-wrap"
              lang={language}
              style={{ fontSize: size }}
            >
              <ScriptText>{page.spoken}</ScriptText>
            </p>
          </div>
          {pages.length > 1 && (
            <footer className="flex min-h-24 items-center justify-center gap-4 p-5 text-soft">
              <IconButton label="Previous scene" disabled={index === 0} onClick={() => step(-1)}>
                <ArrowLeft size={20} />
              </IconButton>
              <span className="tabular">
                {index + 1} of {pages.length}
              </span>
              <IconButton label="Next scene (Space)" disabled={index === pages.length - 1} onClick={() => step(1)}>
                <ArrowRight size={20} />
              </IconButton>
              {page.visual && <span className="absolute left-[9vw] max-w-[28vw] truncate">We see: {page.visual}</span>}
            </footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
