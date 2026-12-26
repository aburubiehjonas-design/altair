import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import { EmptyState } from "@/components/ui/primitives";

/**
 * Aucun chiffre à montrer (C19-229) : un restaurant tout neuf voyait jusqu'à 77 « Donnée manquante » par page. Une phrase et
 * les premiers pas les remplacent, seulement quand rien n'est connu, ni sur la période ni sur les années comparées
 * (`allMissing`). Dès qu'un seul chiffre existe, la page complète revient et chaque manque est expliqué.
 */
export function FirstFigures({ children }: { children?: React.ReactNode }) {
  const link = "font-semibold text-accent hover:underline";
  return (
    <div className="mb-6" data-first-figures>
      <EmptyState title="Aucun chiffre sur cette période">
        {children ?? "Aucune vente, aucun achat, aucune charge et aucune heure de travail connus."} Cette page se
        remplit toute seule dès que vos données arrivent :{" "}
        <Link href="/ventes" className={link}>
          importer les ventes
        </Link>
        ,{" "}
        <LienIci href="/banque/pennylane" className={link}>
          relier Pennylane
        </LienIci>{" "}
        ou{" "}
        <Link href="/finance/charges" className={link}>
          saisir une charge
        </Link>
        .
      </EmptyState>
    </div>
  );
}
