import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ChallengeError, challengeBoard } from "@/lib/services/team/challenges";
import { CHALLENGE_METRICS, scoreText } from "@/lib/team/challenges";
import { fmtHours } from "@/lib/team/planning";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { deleteChallengeAction } from "../actions";

export const metadata: Metadata = { title: "Challenge" };
const fmtDay = (d: string) => d.split("-").reverse().join("/");

export default async function ChallengePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("sales.view");
  if (!hasPermission(s.ctx, "team.view")) notFound();
  const { id } = await params;
  let d;
  try {
    d = await challengeBoard(s.ctx, id, todayParis());
  } catch (e) {
    if (e instanceof ChallengeError) notFound();
    throw e;
  }
  const { challenge: c, board, state } = d;
  const metric = CHALLENGE_METRICS.find((m) => m.code === c.metric)!;
  const frozen = c.closedAt && c.results;
  const leader = board.rows.find((r) => r.rank === 1);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes · Challenge"
        title={c.name}
        description={`Du ${fmtDay(c.fromDay)} au ${fmtDay(c.toDay)} · ${metric.label}${c.keywords.length ? ` · produits : ${c.keywords.join(", ")}` : ""}${c.categories.length ? ` · familles : ${c.categories.join(", ")}` : ""}`}
        actions={
          <Link href="/ventes/challenges" className="text-sm text-muted hover:text-fg">
            ← Tous les challenges
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={state === "en_cours" ? "success" : "neutral"}>
          {state === "en_cours"
            ? "En cours"
            : state === "a_venir"
              ? "À venir"
              : c.closedAt
                ? "Terminé, résultat envoyé"
                : "Terminé"}
        </Badge>
        {leader && (
          <span className="text-sm">
            En tête : <strong>{leader.employeeName ?? leader.label}</strong> ({scoreText(c.metric, leader.score)})
          </span>
        )}
      </div>
      {board.warnings.map((w) => (
        <div key={w} className="mb-2">
          <Alert tone="warning" title={w} />
        </div>
      ))}

      {board.progressPct !== null && (
        <Card className="mb-6" data-challenge-target>
          <CardTitle>Objectif collectif</CardTitle>
          <p className="text-sm">
            <strong className="num">{scoreText(c.metric === "ca_heure" ? "ca_ht" : c.metric, board.total)}</strong> sur{" "}
            {scoreText(c.metric, board.targetValue)} · {board.progressPct.replace(".", ",")} %
          </p>
          <div className="mt-2 h-2 rounded-full bg-surface-3">
            <div
              className="h-2 rounded-full bg-accent"
              style={{ width: `${Math.min(100, Number(board.progressPct))}%` }}
            />
          </div>
        </Card>
      )}

      <Card data-challenge-board>
        <CardTitle
          hint={
            frozen
              ? "Classement figé à la clôture ; le tableau ci-dessous est recalculé depuis les ventes actuelles."
              : "Recalculé à chaque import de ventes."
          }
        >
          Classement
        </CardTitle>
        {!board.rows.length ? (
          <p className="text-sm text-muted">Pas encore de vente correspondante.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Rang</th>
                  <th>Serveur</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">Quantité</th>
                  <th className="text-right">CA HT</th>
                  <th className="text-right">Heures</th>
                  <th>Récompense</th>
                </tr>
              </thead>
              <tbody>
                {board.rows.map((r) => (
                  <tr key={r.serverKey} data-challenge-row={r.employeeId ?? r.serverKey}>
                    <td className="num">{r.rank ?? "—"}</td>
                    <td>
                      {r.employeeName ?? (
                        <>
                          {r.label} <span className="text-xs text-muted">(non relié)</span>
                        </>
                      )}
                    </td>
                    <td className="num text-right font-medium">{scoreText(c.metric, r.score)}</td>
                    <td className="num text-right">{Number(r.quantity).toLocaleString("fr-FR")}</td>
                    <td className="num text-right">{formatEUR(Money.of(r.ht))}</td>
                    <td className="num text-right">{r.minutes === null ? "—" : fmtHours(r.minutes)}</td>
                    <td>{r.reward ? <Badge tone="success">{r.reward}</Badge> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {frozen && (
        <Card className="mt-6" data-challenge-results>
          <CardTitle
            hint={`Clôturé le ${new Date(c.closedAt!).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`}
          >
            Résultat officiel
          </CardTitle>
          <ol className="space-y-1 text-sm">
            {c
              .results!.filter((r) => r.rank !== null)
              .slice(0, 10)
              .map((r) => (
                <li key={`${r.rank}-${r.label}`}>
                  {r.rank}. {r.employeeName ?? r.label} · {scoreText(c.metric, r.score)}
                  {r.reward ? ` · ${r.reward}` : ""}
                </li>
              ))}
          </ol>
        </Card>
      )}

      {hasPermission(s.ctx, "team.manage") && (
        <div className="mt-6">
          <ActionForm
            action={deleteChallengeAction}
            hidden={{ id: c.id }}
            submit="Supprimer ce challenge"
            confirm="Supprimer ce challenge et son historique ?"
            buttonClass="h-9 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-danger hover:bg-danger/8 hover:text-danger"
          />
        </div>
      )}
      <p className="mt-4 text-xs text-muted">
        Ventes attribuées par la caisse ; récompenses à valider avec votre expert-comptable (traitement social et
        fiscal). ALTAIR ne verse rien.
      </p>
    </>
  );
}
