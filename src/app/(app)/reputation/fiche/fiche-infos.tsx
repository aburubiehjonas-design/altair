/** Ma fiche Google : coordonnées affichées par Google et points à compléter. */
import { insecable, notesEtHeures } from "@/lib/format/espaces";
import { Check } from "lucide-react";
import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/primitives";
import { type Fiche } from "./fiche-commun";

export function InfosFiche({ f }: { f: Fiche }) {
  return (
    <Card data-fiche-info>
      <CardTitle hint="Telle que Google l'affiche.">Ma fiche</CardTitle>
      {!f.info ? (
        <p className="text-sm text-muted">Donnée manquante : {f.infoReason}</p>
      ) : (
        <dl className="space-y-2 text-sm">
          {(
            [
              ["Nom", f.info.title],
              ["Catégories", f.info.categories.join(", ") || null],
              ["Adresse", f.info.address],
              ["Téléphone", f.info.phone],
              ["Site", f.info.website],
              ["Horaires", f.info.hours && notesEtHeures(f.info.hours)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-2">
              <dt className="text-muted">{k}</dt>
              <dd className={`min-w-0 [overflow-wrap:anywhere] ${v ? "" : "text-muted"}`}>{v ?? "Non renseigné"}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

export function FicheACompleter({ f, est }: { f: Fiche; est: { id: string } }) {
  return (
    <Card data-fiche-todo>
      <CardTitle hint="Une fiche complète remonte plus souvent dans Google Maps.">
        {f.completeness.pct === null ? "Fiche complète" : `Fiche complète à ${f.completeness.pct} %`}
      </CardTitle>
      {f.completeness.pct === null ? (
        <p className="text-sm text-muted">Donnée manquante : {f.infoReason}</p>
      ) : !f.completeness.todo.length ? (
        <p className="text-sm font-semibold text-success">Rien à compléter.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {f.completeness.todo.map((t) => (
            <li key={t.label} className="flex gap-2">
              <span aria-hidden className="text-danger">
                ○
              </span>
              {insecable(t.label)}
            </li>
          ))}
          {f.completeness.done.map((t) => (
            <li key={t.label} className="flex gap-2 text-muted">
              <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              {insecable(t.label)}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">
        {f.completeness.todo.length ? "À compléter" : "À modifier"} dans{" "}
        <Link href={`/referencement?e=${est.id}`} className="underline">
          Référencement
        </Link>{" "}
        : ce que vous enregistrez part sur votre fiche Google.
      </p>
    </Card>
  );
}
