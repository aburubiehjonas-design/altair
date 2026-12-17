import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { contributors } from "@/lib/services/core/feedback";
import { CONTRIBUTION_POINTS } from "@/lib/feedback/rules";
import { Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { IdeasNav } from "../nav";

export const metadata: Metadata = { title: "Contributeurs" };

export default async function ContributorsPage() {
  const s = await requirePage("feedback.use");
  const manage = hasPermission(s.ctx, "feedback.manage");
  const rows = await contributors(s.ctx);
  const active = rows.filter((r) => r.points > 0);
  const P = CONTRIBUTION_POINTS;
  return (
    <>
      <PageHeader
        eyebrow="Idées et suggestions"
        title="Contributeurs"
        description="Merci à celles et ceux qui font avancer ALTAIR : idées proposées, idées livrées et voix reçues."
      />
      <IdeasNav current="/idees/contributeurs" manage={manage} />
      <Card className="overflow-x-auto p-0">
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Personne</th>
              <th>Niveau</th>
              <th className="text-right">Points</th>
              <th className="text-right">Idées</th>
              <th className="text-right">Livrées</th>
              <th className="text-right">Voix reçues</th>
            </tr>
          </thead>
          <tbody>
            {(manage ? rows : active).map((r) => (
              <tr key={r.userId}>
                <td>
                  <span className="font-medium">{r.name}</span>{" "}
                  <span className="text-xs text-muted">{ROLE_LABEL[r.role]}</span>
                  <span className="ml-1 inline-flex gap-1">{r.tester && <Badge tone="success">Testeur</Badge>}</span>
                </td>
                <td className="text-muted">{r.level}</td>
                <td className="num text-right font-semibold">{r.points}</td>
                <td className="num text-right">{r.ideas}</td>
                <td className="num text-right">{r.delivered}</td>
                <td className="num text-right">{r.votesReceived}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!manage && !active.length && (
          <p className="px-4 py-6 text-center text-sm text-muted">
            Personne n&apos;a encore de points : proposez une idée !
          </p>
        )}
      </Card>
      <Card className="mt-6">
        <CardTitle>Comment gagner des points</CardTitle>
        <ul className="grid gap-x-6 gap-y-1.5 text-sm text-muted sm:grid-cols-2">
          <li>Idée proposée : {P.idea} points</li>
          <li>Idée livrée : {P.delivered} points</li>
          <li>Chaque voix reçue d&apos;un collègue : {P.voteReceived} point</li>
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Niveaux : Nouveau venu, Contributeur (5 points), Contributeur confirmé (20), Pilier d&apos;ALTAIR (50). Les
          points ne donnent aucun droit : ils servent à dire merci.
        </p>
      </Card>
    </>
  );
}
