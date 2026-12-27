"use client";
/** Petite fenêtre ancrée sur l'élément touché, et styles communs des champs et des boutons. */
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { pageZoom } from "@/lib/web/page-zoom";

export function Popover({
  anchor,
  onClose,
  children,
  label,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect(),
        el = ref.current;
      const w = el?.offsetWidth ?? 300,
        h = el?.offsetHeight ?? 260;
      // Calcul à l'échelle de l'écran, puis retour en pixels CSS (zoom de l'application sur ordinateur).
      const z = pageZoom(el),
        vw = w * z,
        vh = h * z;
      let left = r.left,
        top = r.bottom + 6;
      if (left + vw > window.innerWidth - 8) left = Math.max(8, r.right - vw);
      if (top + vh > window.innerHeight - 8) top = Math.max(8, r.top - vh - 6);
      setPos({ top: top / z, left: left / z });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    ref.current?.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-planning-popover
      className="fixed z-50 w-[300px] rounded-tile border border-border bg-surface p-3 text-meta text-fg shadow-pop"
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
    >
      <DialogKeyboard escape={false} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-semibold">{label}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>,
    document.body,
  );
}

export const field =
  "h-8 w-full rounded-lg border border-border bg-surface px-2 text-meta text-fg focus:border-accent focus:outline-none";

export const small = "mb-0.5 block text-xs font-medium text-muted";

export const lbl = "mb-1 flex items-center gap-1.5 text-meta font-medium text-fg";

export const btn = "h-8 rounded-lg px-3 text-xs font-semibold disabled:opacity-50";

export const btnPrimary = cn(btn, "bg-accent text-white hover:bg-accent-strong");

export const btnGhost = cn(btn, "border border-border bg-surface text-fg hover:bg-surface-2");
