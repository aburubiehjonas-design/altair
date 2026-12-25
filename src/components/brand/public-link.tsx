import Link from "next/link";
import { Alert, Button } from "@/components/ui/primitives";
import { AltairWordmark } from "./logo";

/**
 * Pages publiques ouvertes depuis un lien reçu par e-mail (demande de prix, devis, désabonnement, dossier de contrôle) :
 * le logo en haut, comme sur /bienvenue (audit total v0.700 AX-14, v0.702).
 */
export function PublicLinkBrand() {
  return (
    <div className="mb-6 flex justify-center" data-public-brand>
      <AltairWordmark />
    </div>
  );
}

/** Lien expiré ou faux : un titre, l'explication, et un bouton pour ne pas rester sur un cadre vide. */
export function PublicLinkInvalid({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-center shadow-xs"
      data-link-invalid
    >
      <h1 className="text-lg font-semibold text-fg">Ce lien n&apos;est plus valable</h1>
      <p className="mt-2 text-sm text-muted">{children}</p>
      <Link
        href="/"
        className="mt-4 inline-flex h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2"
      >
        Aller sur le site ALTAIR
      </Link>
    </div>
  );
}

/** Réseau coupé à l'ouverture du lien : le dire et proposer de réessayer, au lieu d'un « Chargement… » sans fin. */
export function PublicLinkOffline({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="space-y-3" data-link-offline>
      <Alert tone="danger" title="La page n'a pas pu être chargée. Vérifiez votre connexion, puis réessayez." />
      <Button type="button" className="h-11 w-full" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}
