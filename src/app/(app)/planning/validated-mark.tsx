import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";

/**
 * Pastille verte minuscule « shift validé » (v0.331) : s'ajoute sur la carte ou la barre du shift
 * sans toucher à sa couleur (la couleur reste celle du poste ou de l'équipe).
 */
export function ValidatedMark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Shift validé"
      title="Shift validé (heures réelles enregistrées)"
      data-shift-validated-mark
      className={cn(
        "inline-grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full bg-success text-white",
        className,
      )}
    >
      <Check aria-hidden className="h-2 w-2" strokeWidth={4} />
    </span>
  );
}
