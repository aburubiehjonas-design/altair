import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { triageQueue } from "@/lib/services/feedback";
import { RESPONSE_DAYS, moduleLabel } from "@/lib/feedback/rules";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { IdeaLink, KindBadge, frDay } from "../ui";

export const metadata: Metadata = { title: "Idées à trier" };

export default async function TriagePage() {
  const s = await requirePage("feedback.manage");
  const rows = await triageQueue(s.ctx);
  const late = rows.filter((r) => r.late).length;
  return (
    <>
      <PageHeader eyebrow="Idées et suggestions" title="À trier"
        description={`Les retours qui attendent une première réponse, les plus anciens d'abord. Engagement : une réponse sous ${RESPONSE_DAYS} jours. Ouvrez un retour pour répondre, changer son statut ou le regrouper avec un doublon.`}
        actions={<Link href="/idees" className="text-sm text-accent hover:underline">Toutes les idées</Link>} />
      {!rows.length ? <EmptyState title="Tout est trié">Chaque retour a reçu une réponse. Bravo !</EmptyState> : (
        <Card className="overflow-x-auto p-0">
          {late > 0 && <p className="border-b border-border px-4 py-2 text-sm text-warning">{late} retour(s) dépassent le délai de {RESPONSE_DAYS} jours.</p>}
          <table className={tableClass}>
            <thead><tr><th>Retour</th><th>Type</th><th>Partie</th><th>Par</th><th>Reçu le</th><th className="text-right">Voix</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><IdeaLink id={r.id} number={r.number} title={r.title} />{r.hasScreenshot && <span className="ml-1 text-xs text-muted">(capture)</span>}</td>
                <td><KindBadge kind={r.kind} /></td>
                <td className="text-muted">{moduleLabel(r.module)}</td>
                <td>{r.authorName}</td>
                <td>{frDay(r.createdAt)} {r.late && <Badge tone="warning">en retard</Badge>}</td>
                <td className="num text-right">{r.votes}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}
