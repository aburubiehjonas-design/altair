import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listInfluencers } from "@/lib/services/influencers";
import { PLATFORM_LABELS, STATUS_LABELS, STATUS_TONES } from "@/lib/influence/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { addInfluencerAction, walkInAction } from "./actions";

export const metadata: Metadata = { title: "Influenceurs" };

const frDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" });

/** Collaborations (v0.383) : ajout en une ligne, puis chaque influenceur avec ses scans, ses venus et son statut. */
export default async function InfluencersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const list = await listInfluencers(s.ctx, est.id);
  const total = list.reduce((a, r) => ({ scans: a.scans + r.result.scans, people: a.people + r.result.people, walkIns: a.walkIns + r.result.walkIns }), { scans: 0, people: 0, walkIns: 0 });
  return (
    <>
      <PageHeader eyebrow={`Marketing · ${est.name}`} title="Influenceurs" />
      {manage && (
        <Card className="mb-5">
          <ActionForm action={addInfluencerAction} hidden={{ establishmentId: est.id }} submit="Ajouter" pending="Ajout…" className="flex flex-wrap items-start gap-2 space-y-0"
            buttonClass="inline-flex h-11 items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">
            <label htmlFor="inf-profile" className="sr-only">@compte ou lien du profil</label>
            <Input id="inf-profile" name="profile" required placeholder="@compte ou lien Instagram, TikTok…" className="h-11 min-w-0 flex-1 basis-64" autoComplete="off" />
          </ActionForm>
        </Card>
      )}
      {list.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2 text-sm" data-influence-totals>
          <Badge tone="info">{total.scans} scan{total.scans > 1 ? "s" : ""}</Badge>
          <Badge tone="accent">{total.people} personne{total.people > 1 ? "s" : ""}</Badge>
          <Badge tone="success">{total.walkIns} venu{total.walkIns > 1 ? "s" : ""}</Badge>
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState title="Aucun influenceur">Collez son @compte : ALTAIR crée son QR code et son code.</EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-influencers>
          {list.map((r) => (
            <li key={r.id} className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/influenceurs/${r.id}?e=${est.id}`} className="min-w-0">
                  <p className="truncate font-semibold text-fg hover:underline">{r.name}</p>
                  <p className="text-xs text-muted">{PLATFORM_LABELS[r.platform]} · code <span className="font-mono font-semibold text-fg">{r.code}</span>{r.visitOn ? ` · ${frDate(r.visitOn)}` : ""}</p>
                </Link>
                <Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>
              </div>
              {r.offer && <p className="mt-2 truncate text-sm text-fg/80"><span className="text-muted">Offert :</span> {r.offer}</p>}
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-sm tabular-nums text-muted"><b className="text-fg">{r.result.scans}</b> scans · <b className="text-fg">{r.result.people}</b> pers. · <b className="text-fg">{r.result.walkIns}</b> venu{r.result.walkIns > 1 ? "s" : ""}</p>
                {manage && r.status !== "annule" && (
                  <ActionForm action={walkInAction} hidden={{ id: r.id, delta: "1" }} submit="+1 venu" pending="…" className="space-y-0"
                    buttonClass="inline-flex h-9 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2 disabled:opacity-50" />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
