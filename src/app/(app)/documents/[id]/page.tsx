import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { docCategoryLabel, dueLabel } from "@/lib/business-docs/rules";
import { DocError, getDocument } from "@/lib/services/business-docs";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveDocumentAction, renewDocumentAction, updateDocumentAction } from "../actions";
import { DocFields } from "../fields";

export const metadata: Metadata = { title: "Document" };
const TONE = { expired: "danger", soon: "warning", ok: "success", none: "neutral" } as const;
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const small = "h-11 rounded-xl border border-border px-3 text-sm hover:border-accent lg:h-9";

export default async function DocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("documents.view");
  const { id } = await params;
  const sp = await searchParams;
  const today = todayParis();
  const d = await getDocument(s.ctx, id, today).catch((e) => { if (e instanceof DocError) notFound(); throw e; });
  const manage = hasPermission(s.ctx.role, "documents.manage");
  const scope = manage ? await loadScope(s.ctx, {}, { allowAll: false }) : null;
  const isImage = d.mime?.startsWith("image/");
  return (
    <>
      <PageHeader eyebrow={`ALTAIR Documents · ${docCategoryLabel(d.category)}`} title={d.title}
        description={[d.party, d.reference ? `réf. ${d.reference}` : null].filter(Boolean).join(" · ") || undefined}
        actions={<Link href="/documents" className="text-sm text-muted hover:text-fg">Tous les documents</Link>} />
      {sp.ok === "1" && <div className="mb-4"><Alert tone="success" title="Document enregistré." /></div>}
      {sp.renouvele === "1" && <div className="mb-4"><Alert tone="success" title="Document renouvelé : l'ancienne version est archivée dans l'historique." /></div>}
      {d.replacedById && <div className="mb-4"><Alert tone="info" title="Version archivée : un renouvellement l'a remplacée."><Link href={`/documents/${d.replacedById}`} className="text-accent hover:underline">Voir la version en cours</Link></Alert></div>}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {d.archivedAt ? <Badge tone="neutral">Archivé</Badge> : <Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge>}
          </div>
          <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">Date du document</dt><dd>{fr(d.issuedOn)}</dd>
            <dt className="text-muted">Échéance</dt><dd>{fr(d.expiresOn)}</dd>
            <dt className="text-muted">Rappel</dt><dd>{d.reminderDays} jours avant</dd>
            <dt className="text-muted">Coût annuel</dt><dd>{d.annualCost ? `${formatEUR(Money.of(d.annualCost))} TTC` : "—"}</dd>
            {d.notes && <><dt className="text-muted">Notes</dt><dd className="whitespace-pre-line">{d.notes}</dd></>}
          </dl>
          {d.fileName ? (
            <div className="space-y-2">
              {isImage && <img src={`/documents/${d.id}/fichier`} alt={d.title} className="max-h-96 rounded-xl border border-border object-contain" />}
              <div className="flex flex-wrap gap-2">
                <a href={`/documents/${d.id}/fichier`} target="_blank" rel="noopener" className={`${small} inline-flex items-center gap-1.5`}><FileDown className="h-4 w-4" aria-hidden />Ouvrir {d.fileName}</a>
                <a href={`/documents/${d.id}/fichier?dl=1`} className={`${small} inline-flex items-center`}>Télécharger</a>
              </div>
            </div>
          ) : <p className="text-sm text-muted">Aucun fichier joint.</p>}
          {d.previous.length > 0 && (
            <div className="border-t border-border pt-3">
              <h2 className="mb-1 text-sm font-semibold">Versions précédentes</h2>
              <ul className="space-y-1 text-sm">{d.previous.map((p) => <li key={p.id}><Link href={`/documents/${p.id}`} className="text-accent hover:underline">Échéance {fr(p.expiresOn)}</Link>{p.fileName ? ` · ${p.fileName}` : ""}</li>)}</ul>
            </div>
          )}
        </Card>

        {manage && !d.archivedAt && (
          <Card className="min-w-0">
            <h2 className="mb-1 font-semibold">Renouveler</h2>
            <p className="mb-3 text-xs text-muted">Nouvelle attestation, nouveau contrôle passé : indiquez la nouvelle échéance et joignez le nouveau document.</p>
            <ActionForm action={renewDocumentAction} hidden={{ id: d.id }} submit="Renouveler" pending="Envoi…">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><Label htmlFor="r-issued">Date du nouveau document</Label><Input id="r-issued" name="issuedOn" type="date" defaultValue={today} /></div>
                <div><Label htmlFor="r-exp" required>Nouvelle échéance</Label><Input id="r-exp" name="expiresOn" type="date" required /></div>
                <div><Label htmlFor="r-cost">Coût annuel TTC</Label><Input id="r-cost" name="annualCost" inputMode="decimal" defaultValue={d.annualCost ? String(Number(d.annualCost)).replace(".", ",") : ""} /></div>
                <div><Label htmlFor="r-ref">Référence</Label><Input id="r-ref" name="reference" maxLength={80} defaultValue={d.reference ?? ""} /></div>
                <div className="sm:col-span-2"><Label htmlFor="r-file">Nouveau fichier</Label>
                  <input id="r-file" name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" capture="environment" className="block w-full text-sm file:mr-3 file:h-11 file:rounded-xl file:border file:border-border file:bg-surface-2 file:px-4 file:text-sm lg:file:h-9" /></div>
              </div>
            </ActionForm>
          </Card>
        )}
      </div>

      {manage && scope && (
        <Card className="mt-6 min-w-0">
          {!d.archivedAt ? (
            <details>
              <summary className="cursor-pointer font-semibold">Modifier les informations</summary>
              <div className="mt-3">
                <ActionForm action={updateDocumentAction} hidden={{ id: d.id }} submit="Enregistrer" pending="Envoi…">
                  <DocFields d={d} establishments={scope.establishments} hasFile={!!d.fileName} />
                </ActionForm>
              </div>
            </details>
          ) : null}
          <div className={d.archivedAt ? "" : "mt-4 border-t border-border pt-4"}>
            {d.archivedAt
              ? !d.replacedById && <ActionForm action={archiveDocumentAction} hidden={{ id: d.id, archived: "0" }} submit="Rétablir le document" pending="…" className="space-y-2" buttonClass={small} />
              : <ActionForm action={archiveDocumentAction} hidden={{ id: d.id, archived: "1" }} submit="Archiver (plus d'alerte)" pending="…" className="space-y-2" buttonClass={small} confirm="Archiver ce document ? Il ne déclenchera plus d'alerte, et reste consultable dans les archives." />}
          </div>
        </Card>
      )}
    </>
  );
}
