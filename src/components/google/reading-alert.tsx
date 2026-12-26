import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";
import type { ReadingProblem } from "@/lib/services/marketing/google-fiche";

const at = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/** Fiche reliée qu'ALTAIR ne lit plus : dit depuis quand et où réparer, au lieu de laisser croire que tout est à jour. */
export function GoogleReadingAlert({ problems }: { problems: ReadingProblem[] }) {
  if (!problems.length) return null;
  return (
    <div className="mb-4" data-google-reading>
      <Alert tone="warning" title="ALTAIR ne lit plus votre fiche Google : ce qui suit peut être ancien.">
        <ul className="space-y-1">
          {problems.map((p) => (
            <li key={p.id}>
              {p.name}
              {p.since ? ` (dernière lecture le ${at(p.since)})` : ""} : {p.reason}
            </li>
          ))}
        </ul>
        <LienIci href="/administration/connexions" className="mt-1 inline-block underline">
          Vérifier la connexion Google
        </LienIci>
      </Alert>
    </div>
  );
}
