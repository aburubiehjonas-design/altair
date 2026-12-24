"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Phrase d'explication d'une page : deux lignes au plus sur téléphone. Si elle est plus longue, « Lire la suite » la
 * déplie : coupée sans recours, elle cachait des consignes utiles, par exemple sur les dates limites (C03-160).
 */
export function PageDescription({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const watch = new ResizeObserver(() => setCut(el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2));
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  return (
    <>
      <p
        ref={ref}
        data-page-desc
        data-ouvert={open || undefined}
        className={`mt-1 max-w-3xl text-sm leading-snug text-muted ${open ? "" : "line-clamp-2 sm:line-clamp-none"}`}
      >
        {children}
      </p>
      {(cut || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="text-sm font-medium text-accent underline sm:hidden pointer-coarse:min-h-11"
        >
          {open ? "Réduire" : "Lire la suite"}
        </button>
      )}
    </>
  );
}
