import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { contributors } from "@/lib/services/forum";
import { CONTRIBUTION_POINTS } from "@/lib/feedback/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { IdeasNav } from "../nav";
import { ambassadorAction } from "../entraide/actions";

export const metadata: Metadata = { title: "Contributeurs" };
const small = "inline-flex h-8 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none";

export default async function ContributorsPage() {
  const s = await requirePage("feedback.use");
  const manage = hasPermission(s.ctx, "feedback.manage");
  const rows = await contributors(s.ctx);
  const active = rows.filter((r) => r.points > 0);
  const P = CONTRIBUTION_POINTS;
  return (
    <>
      <PageHeader eyebrow="Idées et suggestions" title="Contributeurs"
        description="Merci à celles et ceux qui font avancer ALTAIR : idées, votes reçus, réponses dans l'entraide. Les ambassadeurs, nommés par la direction, animent l'entraide et accueillent les nouveaux." />
      <IdeasNav current="/idees/contributeurs" manage={manage} />
      <Card className="overflow-x-auto p-0">
        <table className={tableClass}>
          <thead><tr><th>Personne</th><th>Niveau</th><th className="text-right">Points</th><th className="text-right">Idées</th><th className="text-right">Livrées</th><th className="text-right">Voix reçues</th><th className="text-right">Réponses</th><th className="text-right">Solutions</th>{manage && <th>Ambassadeur</th>}</tr></thead>
          <tbody>{(manage ? rows : active).map((r) => (
            <tr key={r.userId}>
              <td><span className="font-medium">{r.name}</span> <span className="text-xs text-muted">{ROLE_LABEL[r.role]}</span>
                <span className="ml-1 inline-flex gap-1">{r.ambassador && <Badge tone="info">Ambassadeur</Badge>}{r.tester && <Badge tone="success">Testeur</Badge>}</span></td>
              <td className="text-muted">{r.level}</td>
              <td className="num text-right font-semibold">{r.points}</td>
              <td className="num text-right">{r.ideas}</td><td className="num text-right">{r.delivered}</td><td className="num text-right">{r.votesReceived}</td>
              <td className="num text-right">{r.replies}</td><td className="num text-right">{r.solutions}</td>
              {manage && <td><ActionForm action={ambassadorAction} hidden={{ userId: r.userId, value: r.ambassador ? "0" : "1" }} submit={r.ambassador ? "Retirer" : "Nommer"} buttonClass={small} className="flex flex-wrap items-center gap-x-2 gap-y-1 [&>*]:!my-0" /></td>}
            </tr>
          ))}</tbody>
        </table>
        {!manage && !active.length && <p className="px-4 py-6 text-center text-sm text-muted">Personne n&apos;a encore de points : proposez une idée ou répondez dans l&apos;entraide !</p>}
      </Card>
      <Card className="mt-6">
        <CardTitle>Comment gagner des points</CardTitle>
        <ul className="grid gap-x-6 gap-y-1.5 text-sm text-muted sm:grid-cols-2">
          <li>Idée proposée : {P.idea} points</li><li>Idée livrée : {P.delivered} points</li>
          <li>Chaque voix reçue d&apos;un collègue : {P.voteReceived} point</li><li>Sujet ouvert dans l&apos;entraide : {P.topic} point</li>
          <li>Réponse dans l&apos;entraide : {P.reply} point</li><li>Réponse retenue comme solution : {P.solution} points</li>
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-muted">Niveaux : Nouveau venu, Contributeur (5 points), Contributeur confirmé (20), Pilier d&apos;ALTAIR (50). Les points ne donnent aucun droit : ils servent à dire merci.</p>
      </Card>
    </>
  );
}
