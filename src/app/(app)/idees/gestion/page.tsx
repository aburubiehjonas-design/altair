import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listTesters, pulseStats, triageQueue } from "@/lib/services/core/feedback";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { RESPONSE_DAYS, moduleLabel, yesShare } from "@/lib/feedback/rules";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { IdeaLink, KindBadge, frDay } from "../ui";
import { DeleteIdeaForm } from "../forms";
import { IdeasNav } from "../nav";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Idées à trier" };

export default async function TriagePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("feedback.manage");
  const deleted = (await searchParams).supprimee === "1";
  const [rows, pulses, testers] = await Promise.all([triageQueue(s.ctx), pulseStats(s.ctx), listTesters(s.ctx)]);
  const late = rows.filter((r) => r.late).length;
  return (
    <>
      <PageHeader
        eyebrow="Idées et suggestions"
        title="À trier"
        description={`Les retours qui attendent une première réponse, les plus anciens d'abord. Engagement : une réponse sous ${RESPONSE_DAYS} jours. Ouvrez un retour pour répondre, changer son statut ou le regrouper avec un doublon.`}
      />
      <IdeasNav current="/idees/gestion" manage />
      {deleted && (
        <div className="mb-4">
          <Alert tone="success" title="Idée supprimée, avec ses votes, ses commentaires et sa capture." />
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="Tout est trié">Chaque retour a reçu une réponse. Bravo !</EmptyState>
      ) : (
        <Card className="overflow-x-auto p-0">
          {late > 0 && (
            <p className="mb-3 rounded-lg bg-warning/8 px-3 py-2 text-sm font-medium text-warning">
              {pluriel(late, "retour")} dépassent le délai de {RESPONSE_DAYS} jours.
            </p>
          )}
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Retour</th>
                <th>Type</th>
                <th>Partie</th>
                <th>Par</th>
                <th>Reçu le</th>
                <th className="text-right">Voix</th>
                <th>
                  <span className="sr-only">Supprimer</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <IdeaLink id={r.id} number={r.number} title={r.title} />
                    {r.hasScreenshot && <span className="ml-1 text-xs text-muted">(capture)</span>}
                  </td>
                  <td>
                    <KindBadge kind={r.kind} />
                  </td>
                  <td className="text-muted">{moduleLabel(r.module)}</td>
                  <td>{r.authorName}</td>
                  <td>
                    {frDay(r.createdAt)} {r.late && <Badge tone="warning">en retard</Badge>}
                  </td>
                  <td className="num text-right">{r.votes}</td>
                  <td>
                    <DeleteIdeaForm id={r.id} number={r.number} back="/idees/gestion" compact />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card className="mt-6">
        <CardTitle hint="« Cela vous a fait gagner du temps ? », posée une fois par partie et par version, au plus une fois par jour. Réponses anonymes, 90 derniers jours. Les parties avec le plus de « non » d'abord.">
          Micro-questions après usage
        </CardTitle>
        {!pulses.length ? (
          <p className="text-sm text-muted">
            Pas encore de réponse. La question apparaît en bas d&apos;écran après quelques visites d&apos;une même
            partie.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Partie</th>
                  <th className="text-right">Oui</th>
                  <th className="text-right">Non</th>
                  <th className="text-right">Part de oui</th>
                  <th>Derniers commentaires</th>
                </tr>
              </thead>
              <tbody>
                {pulses.map((p) => {
                  const share = yesShare(p.yes, p.total);
                  return (
                    <tr key={p.module}>
                      <td className="font-medium">{p.label}</td>
                      <td className="num text-right">{p.yes}</td>
                      <td className="num text-right">{p.no}</td>
                      <td className="num text-right">
                        {share === null ? (
                          "Donnée manquante"
                        ) : (
                          <Badge tone={share >= 70 ? "success" : share >= 40 ? "warning" : "danger"}>{share} %</Badge>
                        )}
                      </td>
                      <td className="text-sm">
                        {!p.comments.length ? (
                          <span className="text-muted">Aucun</span>
                        ) : (
                          <ul className="space-y-1">
                            {p.comments.map((c, i) => (
                              <li key={i}>
                                <Badge tone={c.answer === "oui" ? "success" : "danger"}>{c.answer}</Badge> {c.comment}{" "}
                                <span className="text-xs text-muted">
                                  ({frDay(c.createdAt)}, v{c.appVersion})
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {pulses.some((p) => p.total < 5) && (
              <p className="mt-2 text-xs text-muted">
                Moins de 5 réponses sur une partie : à lire comme une tendance, pas comme un résultat.
              </p>
            )}
          </div>
        )}
      </Card>
      <Card className="mt-6">
        <CardTitle hint="Volontaires prévenus quand une idée passe « En cours », pour l'essayer en premier. Chacun rejoint ou quitte le programme depuis la feuille de route.">
          Testeurs ALTAIR ({testers.length})
        </CardTitle>
        {!testers.length ? (
          <p className="text-sm text-muted">
            Personne pour l&apos;instant. Invitez votre équipe à cliquer sur « Devenir testeur » dans la{" "}
            <Link href="/idees/feuille-de-route" className="text-accent hover:underline">
              feuille de route
            </Link>
            .
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Testeur</th>
                  <th>Rôle</th>
                  <th>Depuis le</th>
                  <th className="text-right">Idées</th>
                  <th className="text-right">Commentaires</th>
                </tr>
              </thead>
              <tbody>
                {testers.map((t) => (
                  <tr key={t.userId}>
                    <td className="font-medium">{t.name}</td>
                    <td className="text-muted">{ROLE_LABEL[t.role]}</td>
                    <td>{frDay(t.since)}</td>
                    <td className="num text-right">{t.ideas}</td>
                    <td className="num text-right">{t.comments}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
