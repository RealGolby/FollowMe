import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import clsx from "clsx";
import { Check, X, type LucideIcon } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import { PLATFORM_LABEL, type Platform, type Project } from "@/domain/types";

export function Button({
  tone,
  small,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "quiet" | "danger"; small?: boolean }) {
  return <button type="button" className={clsx("btn", tone, small && "small", className)} {...props} />;
}

export function IconButton({
  label,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={clsx("icon-btn", className)} aria-label={label} title={label} {...props} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" disabled={disabled} aria-pressed={key === value} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function GrowingText(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    const fit = () => {
      element.style.height = "0";
      element.style.height = `${element.scrollHeight}px`;
    };
    fit();
    // Text wraps differently once the width changes or the font arrives.
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

export function Dialog({
  title,
  description,
  width,
  locked,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  width?: number;
  /** Ignores clicks outside, so a half-filled form isn't lost. */
  locked?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-backdrop" />
        <DialogPrimitive.Content
          className="dialog"
          style={{ "--width": width ? `${width}px` : undefined } as CSSProperties}
          onInteractOutside={(event) => locked && event.preventDefault()}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="mb-5 flex items-start gap-4">
            <div className="mr-auto">
              <DialogPrimitive.Title className="text-xl">{title}</DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className="mt-1 text-soft">{description}</DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close asChild>
              <IconButton label="Close">
                <X size={18} />
              </IconButton>
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Confirm({
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} description={description} width={440} onClose={onClose}>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          tone="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

export type MenuEntry = { label: string; icon: LucideIcon; onSelect: () => void } | null;
export function ActionMenu({ trigger, entries }: { trigger: ReactNode; entries: MenuEntry[] }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" align="end" sideOffset={6}>
          {entries.map((entry, i) =>
            entry ? (
              <Menu.Item key={entry.label} onSelect={entry.onSelect}>
                <entry.icon size={16} className="text-soft" />
                {entry.label}
              </Menu.Item>
            ) : (
              <Menu.Separator key={i} className="my-1.5 h-px bg-line" />
            ),
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Tick({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button type="button" role="checkbox" className="tick" aria-checked={checked} aria-label={label} onClick={onChange}>
      <Check size={13} strokeWidth={3} />
    </button>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-3.5 py-6">
      <h3 className="text-base">{title}</h3>
      {children && <p className="mt-1 max-w-md text-soft">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ProjectChip({ project }: { project?: Project }) {
  if (!project) return null;
  return (
    <span className="chip min-w-0">
      <i className="dot" style={{ background: project.color }} />
      <span className="truncate">{project.name}</span>
    </span>
  );
}

const shapes: Record<Platform, ReactNode> = {
  youtube: (
    <path
      fillRule="evenodd"
      d="M6 5h12a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4Zm4 3.8v6.4l5.6-3.2Z"
    />
  ),
  tiktok: (
    <path d="M13 3h3.2c.3 2.3 1.7 3.8 4.1 4v3.200c-1.500 0-2.900-.4-4.100-1.200V15.300A6.150 6.150 0 1 1 10.900 9.200v3.400a2.850 2.850 0 1 0 2.100 2.750Z" />
  ),
  instagram: (
    <path
      fillRule="evenodd"
      d="M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V8a3 3 0 0 0-3-3Zm4 2.500a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9Zm0 2a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Zm4.800-3.500a1.200 1.200 0 1 1 0 2.400 1.200 1.200 0 0 1 0-2.400Z"
    />
  ),
  facebook: (
    <path d="M13.700 21.500v-8h2.700l.500-3.300h-3.200V8.200c0-1 .4-1.700 1.800-1.700H17V3.600a19 19 0 0 0-2.200-.1c-2.700 0-4.300 1.600-4.300 4.400v2.300H7.500v3.300h3v8Z" />
  ),
  x: (
    <path d="M3.500 4h4.700l4.200 5.700L17.400 4h2.500l-6.300 7.300L20.500 20h-4.700l-4.500-6-5.200 6H3.500l6.700-7.700Zm3.600 1.800 9.600 12.400h.9L8 5.800Z" />
  ),
};

export function PlatformGlyph({ platform, size = 26, muted }: { platform: Platform; size?: number; muted?: boolean }) {
  return (
    <span
      className={clsx("glyph", muted && "muted")}
      style={{ width: size, height: size }}
      role="img"
      aria-label={PLATFORM_LABEL[platform]}
      title={PLATFORM_LABEL[platform]}
    >
      <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="currentColor" aria-hidden>
        {shapes[platform]}
      </svg>
    </span>
  );
}
