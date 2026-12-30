import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import { EmptyState, buttonClass } from "@/components/ui/primitives";
import { deLieu } from "@/lib/format/lieu";
import { frDate } from "@/lib/team/documents";
import { pluriel } from "@/lib/format/pluriel";
import type { HorsPlanning } from "@/lib/team/hors-planning";

const NOMS_MAX = 5;

/** Fiches sans contrat : elles n'apparaissent dans aucune semaine, et le planning n'en disait rien (tour 255). */
export function SansContrat({ liste }: { liste: HorsPlanning["sansContrat"] }) {
  if (!liste.length) return null;
  return (
    <div
      className="mb-2 rounded-xl border border-wait-line-3 bg-wait-cream px-3 py-2 text-meta text-wait-ink print:hidden"
      data-sans-contrat
    >
      <span>
        {liste.length === 1
          ? "Un salarié n'a pas de contrat dans ALTAIR et ne peut pas être planifié."
          : `${liste.length} salariés n'ont pas de contrat dans ALTAIR et ne peuvent pas être planifiés.`}{" "}
        Ajoutez le contrat sur la fiche :{" "}
      </span>
      {liste.slice(0, NOMS_MAX).map((e) => (
        <Link
          key={e.id}
          href={`/equipe/${e.id}?onglet=contrats`}
          className="mr-3 inline-flex min-h-6 items-center font-bold underline pointer-coarse:min-h-11"
        >
          {e.firstName} {e.lastName}
        </Link>
      ))}
      {liste.length > NOMS_MAX && (
        <LienIci href="/equipe" className="inline-flex min-h-6 items-center underline pointer-coarse:min-h-11">
          et {pluriel(liste.length - NOMS_MAX, "autre")}
        </LienIci>
      )}
    </div>
  );
}

/** Grille vide : dit pourquoi, et propose l'étape suivante. */
export function PersonneAPlanifier({
  hors,
  nom,
  canManage,
  periode,
  versDate,
}: {
  hors: HorsPlanning;
  nom: string;
  canManage: boolean;
  periode: "cette semaine" | "ce mois-ci";
  /** Adresse de la semaine ou du mois où commence le prochain contrat. */
  versDate: (date: string) => string;
}) {
  if (!hors.effectif)
    return (
      <EmptyState
        title="Commencez par votre équipe"
        action={
          canManage ? (
            <span className="flex flex-wrap justify-center gap-2" data-planning-sans-equipe>
              <Link href="/equipe/nouveau" className={buttonClass("primary", "sm")}>
                Ajouter un salarié
              </Link>
              <Link href="/equipe/importer" className={buttonClass("secondary", "sm")}>
                Importer mon équipe
              </Link>
            </span>
          ) : undefined
        }
      >
        Aucun salarié {deLieu(nom)} n&apos;est encore dans ALTAIR. Dès qu&apos;une personne a un contrat, elle apparaît
        ici.
      </EmptyState>
    );
  return (
    <EmptyState
      title="Personne à planifier"
      action={
        hors.prochain ? (
          <Link href={versDate(hors.prochain)} className={buttonClass("secondary", "sm")} data-prochain-contrat>
            Voir le planning au {frDate(hors.prochain)}
          </Link>
        ) : canManage ? (
          <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>
            Ajouter un salarié
          </Link>
        ) : undefined
      }
    >
      {hors.prochain
        ? `Aucun salarié ${deLieu(nom)} n'est sous contrat ${periode}. Le prochain contrat commence le ${frDate(hors.prochain)}.`
        : `Le planning affiche les salariés ${deLieu(nom)} sous contrat ${periode}.`}
    </EmptyState>
  );
}
