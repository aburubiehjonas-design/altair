import { cn } from "@/components/ui/cn";
import { Alert } from "@/components/ui/primitives";
import { ASSISTANCE_BLOCKED } from "@/lib/services/core/assistance-guard";

/**
 * Pendant une assistance ALTAIR, le serveur refuse ces gestes (assistance-guard.ts) : la page reste lisible pour aider,
 * mais ses champs et ses boutons sont éteints au lieu d'être refusés après coup (C07-192). `fieldset disabled` éteint tout
 * ce qu'il contient, sans toucher aux volets ni aux liens.
 */
export function ReserveAuRestaurant({
  assistance,
  className,
  children,
}: {
  assistance: boolean;
  /** Espacement entre les blocs, quand la page les empile elle-même. */
  className?: string;
  children: React.ReactNode;
}) {
  if (!assistance) return children;
  return (
    <>
      <div className="mb-4" data-assistance-blocked>
        <Alert tone="info" title={ASSISTANCE_BLOCKED} />
      </div>
      <fieldset disabled className={cn("[&_button]:cursor-not-allowed [&_button]:opacity-50", className)}>
        {children}
      </fieldset>
    </>
  );
}
