import Link from "next/link";
import { EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { PermissionDeniedError } from "@/lib/auth/permissions";

/**
 * Page d'un autre établissement (AC-04, audit Achats du 18/12/2026, v0.588) : un gérant qui ouvre le lien d'une commande ou
 * d'un inventaire d'un établissement qui n'est pas le sien voyait la page d'erreur technique. Il voit maintenant pourquoi,
 * et un retour vers sa liste. Rien n'est montré de la page demandée.
 */
export function OtherEstablishment({ what, back, backLabel }: { what: string; back: string; backLabel: string }) {
  return (
    <div data-other-establishment>
      <PageHeader title="Accès réservé" />
      <EmptyState
        title={`${/^(commande|demande)/.test(what) ? "Cette" : /^[aeiouh]/.test(what) ? "Cet" : "Ce"} ${what} appartient à un autre établissement.`}
        action={
          <Link href={back} className={buttonClass("secondary")}>
            {backLabel}
          </Link>
        }
      >
        Votre compte ne donne pas accès à cet établissement. Demandez à la direction de vous l&apos;ouvrir si besoin.
      </EmptyState>
    </div>
  );
}

/** Lecture refusée parce que l'établissement n'est pas celui de la personne : `null` (page dédiée) ; autre erreur relancée. */
export async function unlessOtherEstablishment<T>(load: Promise<T>): Promise<T | typeof OTHER> {
  try {
    return await load;
  } catch (e) {
    if (e instanceof PermissionDeniedError && e.permission === "establishment") return OTHER;
    throw e;
  }
}
export const OTHER = Symbol("autre-établissement");
