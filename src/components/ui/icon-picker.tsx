"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useRef, useState } from "react";
import { iconSrc } from "@/lib/purchasing/product-images";
import { garderDansEcran } from "@/lib/web/volets-flottants";
import { cn } from "./cn";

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
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Échap ou un geste ailleurs referme la grille (audit 360°, chantier 11) : elle cachait les lignes du dessous.
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) {
        if (!box.current?.contains(e.target as Node)) setOpen(false);
      } else if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface hover:border-accent disabled:opacity-50 touch-manipulation"
      >
        <Img src={iconSrc(value)} alt="" className="h-8 w-8 rounded-md object-cover" loading="lazy" />
      </button>
      {open && (
        <div
          ref={(grille) => {
            if (grille) garderDansEcran(grille);
          }}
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
