import type { Metadata } from "next";
import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { DOC_CATEGORIES, docCategoryLabel, dueLabel, noticeLabel, sensitivityLabel } from "@/lib/business-docs/rules";
import { listDocuments } from "@/lib/services/business-docs";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";

export const metadata: Metadata = { title: "Documents et échéances" };
const TONE = { expired: "danger", soon: "warning", ok: "success", none: "neutral" } as const;
const fr = (iso: string) => iso.split("-").reverse().join("/");

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("documents.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const cat = typeof sp.c === "string" && DOC_CATEGORIES.some((c) => c.code === sp.c) ? sp.c : null;
  const archived = sp.archives === "1";
  const today = todayParis();
  const manage = hasPermission(s.ctx.role, "documents.manage");
  const list = await listDocuments(s.ctx, { selection: scope.selection, category: cat, archived }, today);
  const annual = Money.sum(list.rows.filter((r) => r.annualCost).map((r) => Money.of(r.annualCost!)));
  const pill = (on: boolean) => `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-medium lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border hover:border-accent"}`;
  const link = (o: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ c: cat, archives: archived ? "1" : null, e: typeof sp.e === "string" ? sp.e : null, ...o })) if (v) p.set(k, v);
    return `/documents?${p}`;
  };
  return (
    <>
      <PageHeader eyebrow="ALTAIR Documents" title="Documents et échéances" description="Assurances, bail, licences, contrôles réglementaires, contrats : tout est rangé, et ALTAIR vous prévient avant chaque échéance."
        actions={manage ? <Link href="/documents/nouveau" className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-semibold text-white lg:h-10"><Plus className="h-4 w-4" aria-hidden />Ajouter un document</Link> : undefined} />
      {list.hidden > 0 && <p className="mb-3 text-xs text-muted" data-hidden-docs>{list.hidden} document(s) à accès restreint non affiché(s) (banque, impôts…) : réservés à la direction et au comptable.</p>}
      {!archived && (list.counts.expired > 0 || list.counts.soon > 0) && (
        <div className="mb-4"><Alert tone={list.counts.expired ? "danger" : "warning"} title={[list.counts.expired ? `${list.counts.expired} échéance(s) dépassée(s)` : null, list.counts.soon ? `${list.counts.soon} échéance(s) proche(s)` : null].filter(Boolean).join(" · ")}>
          Renouvelez le document (nouvelle échéance et nouveau fichier) depuis sa fiche : l&apos;ancienne version reste dans l&apos;historique.
        </Alert></div>
      )}
      <nav aria-label="Catégories" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        <Link href={link({ c: null })} className={pill(!cat)}>Toutes</Link>
        {DOC_CATEGORIES.map((c) => <Link key={c.code} href={link({ c: c.code })} className={pill(cat === c.code)}>{c.label}</Link>)}
        <Link href={link({ archives: archived ? null : "1" })} className={`${pill(archived)} ml-auto`}>{archived ? "✓ " : ""}Archives</Link>
      </nav>
      {list.rows.length === 0 ? (
        <EmptyState title={archived ? "Aucun document archivé" : cat ? "Aucun document dans cette catégorie" : "Aucun document pour l'instant"} action={manage && !archived ? <Link href={`/documents/nouveau${cat ? `?c=${cat}` : ""}`} className="text-sm text-accent hover:underline">Ajouter un document</Link> : undefined}>
          Commencez par ce qui a une date : assurance, contrôle des extincteurs, électricité et gaz, nettoyage de la hotte, licence, bail.
        </EmptyState>
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border">{list.rows.map((d) => (
            <li key={d.id}>
              <Link href={`/documents/${d.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-surface-2" data-doc={d.title}>
                <FileText className={`h-5 w-5 shrink-0 ${d.fileName ? "text-accent" : "text-muted"}`} aria-label={d.fileName ? "Fichier joint" : "Sans fichier"} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block font-medium">{d.title}</span>
                  <span className="block text-xs text-muted">{docCategoryLabel(d.category)}{d.party ? ` · ${d.party}` : ""}{scope.selection === "all" ? ` · ${d.establishment}` : ""}{d.expiresOn ? ` · échéance le ${fr(d.expiresOn)}` : ""}</span>
                  {(d.sensitivity !== "normal" || d.duplicateOfId || (!archived && (d.notice.state === "soon" || d.notice.state === "passed"))) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {d.sensitivity !== "normal" && <Badge tone={d.sensitivity === "restreint" ? "danger" : "neutral"}>{sensitivityLabel(d.sensitivity)}</Badge>}
                      {d.duplicateOfId && <Badge tone="warning">Doublon</Badge>}
                      {!archived && (d.notice.state === "soon" || d.notice.state === "passed") && <Badge tone="warning" title={noticeLabel(d.notice.state, d.notice.days)}>Préavis</Badge>}
                    </span>
                  )}
                  {!archived && <span className="mt-1 block sm:hidden"><Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge></span>}
                </span>
                {!archived && <span className="hidden sm:inline-flex"><Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge></span>}
              </Link>
            </li>
          ))}</ul>
          {!annual.isZero() && <p className="border-t border-border px-4 py-2 text-xs text-muted">Coût annuel des documents affichés (renseigné) : {formatEUR(annual)} TTC</p>}
        </Card>
      )}
      {manage && (
        <Card className="mt-6">
          <form method="get" action="/documents/export" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="e" value={scope.selection} />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Exporter le coffre (ZIP)</h2>
              <p className="text-xs text-muted">Les documents que vous pouvez consulter{scope.selection === "all" ? ", tous établissements" : ""}, rangés par établissement et catégorie, avec un index. L&apos;export est enregistré dans le journal.</p>
              <div className="mt-2 flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name="archives" value="1" /> Inclure les archives</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="versions" value="1" /> Inclure les fichiers remplacés</label>
              </div>
            </div>
            <button className={buttonClass("secondary", "md")}>Exporter (ZIP)</button>
          </form>
        </Card>
      )}
    </>
  );
}
