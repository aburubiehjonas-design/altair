/** Préparation de la paie : ce qui reste à vérifier avant l'envoi. */
import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { type MoisPaie } from "./paie-commun";

export function AVerifier({ rows, estId }: { rows: MoisPaie["rows"]; estId: string }) {
  const planned = rows.reduce((t, r) => t + r.days.planned, 0);
  const pending = rows.reduce((t, r) => t + r.pendingClock, 0);
  const absentClocked = rows.flatMap((r) => r.absentClocked).sort();
  const incomplete = rows.reduce((t, r) => t + r.incompleteDays.length, 0);
  if (!(planned > 0 || pending > 0 || incomplete > 0 || absentClocked.length > 0)) return null;
  return (
    <Alert tone="warning" title="À vérifier avant l'envoi">
      {planned > 0 && (
        <>{pluriel(planned, "journée comptée")} d&apos;après le planning faute de shift validé ou de pointage. </>
      )}
      {pending > 0 && (
        <>
          {pluriel(pending, "pointage")} hors ligne à valider dans{" "}
          <Link href={`/pointeuse?e=${estId}`} className="underline">
            Aujourd&apos;hui
          </Link>{" "}
          (non comptés).{" "}
        </>
      )}
      {incomplete > 0 && (
        <>
          {pluriel(incomplete, "journée")} où il manque une arrivée ou un départ (heures pointées non comptées, ou en
          partie seulement) : à corriger dans{" "}
          <Link
            href={`/pointeuse/emargement?e=${estId}&d=${rows.flatMap((r) => r.incompleteDays).sort()[0]}`}
            className="underline"
          >
            Émargement
          </Link>
          .{" "}
        </>
      )}
      {absentClocked.length > 0 && (
        <>
          {pluriel(absentClocked.length, "absence validée", "absences validées")} alors que l&apos;arrivée est pointée
          (aucune heure comptée) : à trancher dans{" "}
          <Link href={`/pointeuse/emargement?e=${estId}&d=${absentClocked[0]}`} className="underline">
            Émargement
          </Link>
          .
        </>
      )}
    </Alert>
  );
}
