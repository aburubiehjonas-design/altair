import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { fillProductVatAction } from "./actions";

/**
 * Produits déjà importés sans TVA : un bouton la met d'après leur famille ; ceux que rien ne permet de ranger se choisissent
 * à plusieurs, dans la liste des références sans TVA (`toChoose`, `listed` : cette liste est affichée).
 */
export function FillVat({
  known,
  unknown,
  toChoose,
  listed,
}: {
  known: number;
  unknown: number;
  toChoose: number;
  listed: boolean;
}) {
  if (!known && !toChoose && !listed) return null;
  return (
    <div
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3"
      data-fill-vat
    >
      <p className="text-sm">
        <span className="font-semibold">{pluriel(known + unknown, "produit")} sans TVA.</span>{" "}
        <span className="text-muted">
          {known
            ? "Aliments, eaux et sodas à 5,5 %, alcools et matériel à 20 %. Vos taux déjà choisis ne changent pas."
            : listed
              ? "Touchez « Sélectionner », cochez les références, puis « TVA »."
              : "Leur famille ne suffit pas à trouver le taux : choisissez-le pour plusieurs références à la fois."}
        </span>
      </p>
      {known > 0 ? (
        <ActionForm
          action={fillProductVatAction}
          submit={`Mettre la TVA sur ${pluriel(known, "produit")}`}
          pending="Mise à jour…"
          className="space-y-0"
        />
      ) : listed ? (
        <Link href="/achats/mercuriales" className={buttonClass("secondary", "sm") + " h-11"}>
          Tout afficher
        </Link>
      ) : (
        <Link
          href="/achats/mercuriales?vue=references&tva=aucune"
          className={buttonClass("secondary", "sm") + " h-11"}
          data-vat-to-choose
        >
          Choisir la TVA
        </Link>
      )}
    </div>
  );
}
