import { convertFileSrc } from "@tauri-apps/api/core";
import clsx from "clsx";
import { FileVideo } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatLength } from "@/domain/files";

/** A still from the video. It loads only near the screen, so a folder with hundreds of files stays light. */
export function FilePreview({ path, small }: { path: string; small?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [length, setLength] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: "400px" });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={box} className={clsx("preview", small && "small")}>
      {failed ? (
        <FileVideo size={small ? 18 : 30} className="text-faint" />
      ) : (
        near && (
          <video
            className={wide ? "object-contain" : "object-cover"}
            src={`${convertFileSrc(path)}#t=1`}
            preload="metadata"
            muted
            tabIndex={-1}
            onLoadedMetadata={({ currentTarget: v }) => {
              setLength(v.duration);
              setWide(v.videoWidth > v.videoHeight);
            }}
            onError={() => setFailed(true)}
          />
        )
      )}
      {!small && length !== null && <span className="preview-length tabular">{formatLength(length)}</span>}
    </span>
  );
}
