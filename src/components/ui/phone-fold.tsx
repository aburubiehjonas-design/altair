import { ChevronDown } from "lucide-react";
import { Ensuite } from "./ensuite";

/**
 * Bloc replié au téléphone seulement (audit total v0.700 AX-15, v0.703) : les longues pages Finance montrent d'abord les
 * chiffres clés ; le détail s'ouvre d'un toucher. Rien n'est retiré : à partir de 640 px (navigateurs qui savent styler
 * le contenu d'un <details>), le bloc est toujours ouvert et son bouton disparaît. Ailleurs, il reste un <details>
 * ordinaire. Règles dans globals.css (.phone-fold).
 */
export function PhoneFold({
  label,
  className,
  open,
  children,
}: {
  label: string;
  /** Marge au téléphone seulement, par ex. « max-sm:mt-6 » (au-delà, le bloc est transparent). */
  className?: string;
  /** Ouvert d'emblée au téléphone : quelque chose reste à remplir ou à corriger dedans. */
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={open} className={className ? `phone-fold group ${className}` : "phone-fold group"} data-phone-fold>
      <summary className="phone-fold-summary flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg">
        {label}
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-4">
        <Ensuite>{children}</Ensuite>
      </div>
    </details>
  );
}
