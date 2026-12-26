import Link from "next/link";
import { ACTIVITY_QUESTIONS, type Activity } from "@/lib/administratif/catalogue";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Tant que « Mon activité » n'est pas remplie, tous les papiers possibles sont réclamés, même ceux sans objet : la liste le
 * dit et mène aux questions, déjà ouvertes (C05-129).
 */
export function ActivityAsk({ activity, est, editable }: { activity: Activity; est: string; editable: boolean }) {
  const unknown = ACTIVITY_QUESTIONS.filter((x) => activity[x.flag] === null);
  if (!unknown.length || !editable) return null;
  return (
    <p className="mb-3 text-sm text-muted" data-activity-ask>
      Certains papiers ne vous concernent peut-être pas (
      {unknown.map((x) => x.label.toLocaleLowerCase("fr")).join(", ")}
      ).
      <Link
        href={`/administratif/controles?e=${est}&activite=1`}
        className="flex min-h-11 items-center font-semibold text-accent hover:underline"
      >
        {pluriel(unknown.length, "réponse à donner", "réponses à donner")}
      </Link>
    </p>
  );
}
