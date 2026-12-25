"use client";
import { Minus, Plus } from "lucide-react";
import { cn } from "./cn";
import { stepValue } from "@/lib/ui/quantity-input";

/**
 * Champ quantité avec grands boutons − / + (confortables au doigt sur téléphone).
 * Contrôlé : la valeur reste une saisie texte (virgule acceptée), le calcul passe par decimal.js.
 */
export function Stepper({
  value,
  onChange,
  label,
  id,
  name,
  step = "1",
  unit,
  invalid,
  className,
  size = "md",
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  id?: string;
  name?: string;
  step?: string;
  unit?: string;
  invalid?: boolean;
  className?: string;
  size?: "sm" | "md";
}) {
  const btn = cn(
    "grid shrink-0 place-items-center rounded-lg border border-border bg-surface-2 text-fg transition-colors hover:border-border-strong hover:bg-surface-3 active:bg-accent-soft touch-manipulation",
    size === "md" ? "h-11 w-11 lg:h-9 lg:w-9" : "h-9 w-9 lg:h-8 lg:w-8",
  );
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <button
        type="button"
        className={btn}
        aria-label={`Retirer ${step.replace(".", ",")} — ${label}`}
        tabIndex={-1}
        onClick={() => onChange(stepValue(value, `-${step}`))}
      >
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <input
        id={id}
        name={name}
        aria-label={label}
        value={value}
        inputMode="decimal"
        autoComplete="off"
        placeholder="—"
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        aria-invalid={invalid || undefined}
        className={cn(
          "w-16 min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-center text-base font-medium text-fg placeholder:text-muted focus:border-accent focus:outline-none aria-[invalid=true]:border-danger lg:text-sm num",
          size === "md" ? "h-11 lg:h-9" : "h-9 lg:h-8",
        )}
      />
      <button
        type="button"
        className={btn}
        aria-label={`Ajouter ${step.replace(".", ",")} — ${label}`}
        tabIndex={-1}
        onClick={() => onChange(stepValue(value, step))}
      >
        <Plus className="h-4 w-4" aria-hidden />
      </button>
      {unit && <span className="ml-0.5 text-xs text-muted">{unit}</span>}
    </div>
  );
}
