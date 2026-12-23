"use client";
import { Img } from "@/components/ui/img";
import { useState } from "react";
import { iconSrc } from "@/lib/purchasing/product-images";
import { cn } from "./cn";

/** Au téléphone, une vignette au milieu de l'écran ouvrait la grille hors du bord droit : on la recule d'autant. */
function intoView(el: HTMLDivElement | null) {
  if (!el) return;
  const over = el.getBoundingClientRect().right + 8 - document.documentElement.clientWidth;
  if (over > 0) el.style.marginLeft = `${-over}px`;
}

/**
 * Choix d'une illustration (fiches techniques v0.221, familles de produits v0.308) : la vignette ouvre une grille d'icônes
 * livrées dans `public/produits`.
 */
export function IconPicker({
  icons,
  value,
  onChange,
  label,
  disabled,
}: {
  icons: readonly string[];
  value: string;
  onChange: (v: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface hover:border-accent disabled:opacity-50 touch-manipulation"
      >
        <Img src={iconSrc(value)} alt="" className="h-8 w-8 rounded-md object-cover" />
      </button>
      {open && (
        <div
          ref={intoView}
          className="absolute left-0 top-14 z-20 grid max-h-80 w-[min(22rem,80vw)] grid-cols-6 gap-1 overflow-y-auto rounded-2xl border border-border bg-surface p-2 shadow-float sm:grid-cols-8"
          role="listbox"
          aria-label="Icônes"
        >
          {icons.map((i) => (
            <button
              key={i}
              type="button"
              role="option"
              aria-selected={i === value}
              aria-label={i}
              onClick={() => {
                onChange(i);
                setOpen(false);
              }}
              className={cn(
                "grid aspect-square place-items-center rounded-lg hover:bg-surface-2",
                i === value && "bg-accent/10 ring-2 ring-accent",
              )}
            >
              <Img src={iconSrc(i)} alt="" className="h-7 w-7 rounded-md object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
