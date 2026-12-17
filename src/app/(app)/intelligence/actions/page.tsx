import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Mail, Tag } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listAiActions } from "@/lib/services/steering/ai-actions";
import { AI_ACTION_STATUS_LABEL, type AiActionStatus } from "@/lib/intelligence/actions";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Actions à valider" };

const fmt = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(d);

export default async function AiActionsPage() {
  const s = await requirePage("ai.use");
  const rows = await listAiActions(s.ctx, { status: "all" });
  const pending = rows.filter((r) => r.status === "pending");
  const done = rows.filter((r) => r.status !== "pending");
  const item = (r: (typeof rows)[number]) => (
    <li key={r.id} data-ai-action={r.status}>
      <Link href={`/intelligence/actions/${r.id}`} className="flex items-center gap-3 py-3 hover:text-accent">
        {r.kind === "price_change" ? (
          <Tag className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        ) : (
          <Mail className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{r.title}</span>
          <span className="text-xs text-muted">
            Préparée le {fmt(r.createdAt)}
            {r.decidedAt ? ` · traitée le ${fmt(r.decidedAt)}` : ""}
          </span>
        </span>
        <Badge tone={r.status === "pending" ? "warning" : r.status === "discarded" ? "neutral" : "success"}>
          {AI_ACTION_STATUS_LABEL[r.status as AiActionStatus]}
        </Badge>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
    </li>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Intelligence"
        title="Actions à valider"
        description="ALTAIR prépare, vous décidez : chaque action préparée depuis une recommandation attend votre relecture. Rien n'est envoyé ni modifié sans validation."
      />
      {!rows.length ? (
        <EmptyState
          title="Aucune action préparée"
          action={
            <Link href="/intelligence/recommandations" className="text-sm text-accent hover:underline">
              Voir les recommandations
            </Link>
          }
        >
          Depuis une recommandation, cliquez sur « Préparer l&apos;e-mail au fournisseur » (achats) ou « Préparer le
          nouveau prix » (carte).
        </EmptyState>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardTitle hint={`${pending.length} en attente`}>À valider</CardTitle>
            {pending.length ? (
              <ul className="divide-y divide-border">{pending.map(item)}</ul>
            ) : (
              <p className="text-sm text-muted">Rien en attente.</p>
            )}
          </Card>
          {done.length > 0 && (
            <Card>
              <CardTitle hint="100 dernières">Historique</CardTitle>
              <ul className="divide-y divide-border">{done.map(item)}</ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
