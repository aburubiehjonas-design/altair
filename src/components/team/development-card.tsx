import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { employeeDevelopment } from "@/lib/services/team/team-development";
import { TRAINING_STATE_LABEL, frDate, reviewKindLabel } from "@/lib/team/development";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { teamDevelopmentVisible } from "@/lib/modules/packs";

/** Carte « Parcours » de la fiche salarié : intégration, formations, prochain entretien, compétences (v0.161). */
export async function DevelopmentCard({ employeeId }: { employeeId: string }) {
  if (!teamDevelopmentVisible()) return null; // développement de l'équipe masqué (demande du porteur, 05/12/2026)
  const { ctx } = await requirePage("team.view");
  // Sans droit : pas de carte. Autre erreur : journalisée et signalée, jamais masquée (TEC-008).
  const d = await employeeDevelopment(ctx, employeeId).catch((e: unknown) => {
    if (e instanceof PermissionDeniedError) return null;
    console.error("[fiche salarié] parcours illisible", e);
    return "missing" as const;
  });
  if (!d) return null;
  if (d === "missing")
    return (
      <Card className="xl:col-span-2" data-development-card>
        <CardTitle>Parcours</CardTitle>
        <p className="text-sm text-muted">Donnée manquante : le parcours n&apos;a pas pu être lu. Rechargez la page.</p>
      </Card>
    );
  return (
    <Card className="xl:col-span-2" data-development-card>
      <CardTitle hint="Intégration, formations, entretiens, compétences">Parcours</CardTitle>
      <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-xs text-muted">Intégration</p>
          <p>
            {d.onboarding
              ? `${d.onboarding.done} / ${d.onboarding.total} étapes${d.onboarding.late ? ` · ${d.onboarding.late} en retard` : ""}`
              : "Aucun parcours"}
          </p>
          <Link href="/equipe/integration" className="text-xs font-medium text-accent hover:underline">
            Voir
          </Link>
        </div>
        <div>
          <p className="text-xs text-muted">Formations</p>
          {!d.trainings.length ? (
            <p>Aucune enregistrée</p>
          ) : (
            <ul>
              {d.trainings.map((t) => (
                <li key={t.id}>
                  {t.title}{" "}
                  <Badge tone={t.state === "expiree" ? "danger" : t.state === "a_renouveler" ? "warning" : "neutral"}>
                    {t.superseded ? "Renouvelée" : TRAINING_STATE_LABEL[t.state]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={`/equipe/formations?salarie=${employeeId}`}
            className="text-xs font-medium text-accent hover:underline"
          >
            Voir
          </Link>
        </div>
        <div>
          <p className="text-xs text-muted">Prochain entretien</p>
          <p>
            {d.nextReview ? (
              <>
                {reviewKindLabel(d.nextReview.kind)} :{" "}
                <span className={d.nextReview.late && !d.nextReview.planned ? "text-danger" : ""}>
                  {frDate(d.nextReview.dueOn)}
                </span>
                {d.nextReview.planned ? " (planifié)" : ""}
              </>
            ) : (
              "—"
            )}
          </p>
          {d.nextReview && (
            <Link href="/equipe/entretiens" className="text-xs font-medium text-accent hover:underline">
              Voir
            </Link>
          )}
        </div>
        <div>
          <p className="text-xs text-muted">Postes tenus en autonomie</p>
          <p>{d.skills.length ? d.skills.join(", ") : "Non évalué"}</p>
          <Link href="/equipe/competences" className="text-xs font-medium text-accent hover:underline">
            Voir
          </Link>
        </div>
      </div>
    </Card>
  );
}
