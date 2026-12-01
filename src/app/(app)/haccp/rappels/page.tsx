import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { recallOverview, type RecallRow } from "@/lib/services/product-recalls";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { closeCorrectiveActionAction } from "../auto-actions";
import { checkRecallsNowAction } from "../hygiene-actions";
import { EstablishmentPicker, fmtDateTime } from "../ui";

export const metadata: Metadata = { title: "Rappels de produits" };

const day = (d: Date) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", year: "numeric" });

function RecallCard({ r, canRecord }: { r: RecallRow; canRecord: boolean }) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">{r.label}</p>
          <p className="text-[11px] text-muted">{[r.brand, r.subcategory, `publié le ${day(r.publishedAt)}`, r.ficheNumber ? `fiche ${r.ficheNumber}` : null].filter(Boolean).join(" · ")}</p>
        </div>
        {r.action ? (r.action.closedAt ? <Badge tone="success">traité</Badge> : <Badge tone="danger">à traiter</Badge>) : null}
      </div>
      {r.action?.detail && <p className="mt-2 text-sm text-fg">{r.action.detail.split(" Motif :")[0]}</p>}
      <dl className="mt-2 grid gap-1 text-sm text-muted">
        {r.reason && <div><dt className="inline font-medium text-fg">Motif : </dt><dd className="inline">{r.reason}</dd></div>}
        {r.risks && <div><dt className="inline font-medium text-fg">Risque : </dt><dd className="inline">{r.risks}</dd></div>}
        {r.references && <div><dt className="inline font-medium text-fg">Références : </dt><dd className="inline">{r.references.replace(/¤/g, " · ")}</dd></div>}
        {r.lots.length > 0 && <div><dt className="inline font-medium text-fg">Lots : </dt><dd className="inline">{r.lots.slice(0, 12).join(", ")}{r.lots.length > 12 ? "…" : ""}</dd></div>}
        {r.gtins.length > 0 && <div><dt className="inline font-medium text-fg">Codes-barres : </dt><dd className="inline">{r.gtins.slice(0, 6).map((g) => g.replace(/^0+(?=\d{13})/, "")).join(", ")}{r.gtins.length > 6 ? "…" : ""}</dd></div>}
        {r.distributors && <div><dt className="inline font-medium text-fg">Distributeurs : </dt><dd className="inline">{r.distributors}</dd></div>}
      </dl>
      {r.ficheUrl && <a href={r.ficheUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-medium text-accent hover:underline">Fiche officielle RappelConso</a>}
      {r.action && (r.action.closedAt ? (
        <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg"><span className="font-medium">Action menée :</span> {r.action.actionTaken}<span className="mt-1 block text-[11px] text-muted">{fmtDateTime(new Date(r.action.closedAt))}</span></p>
      ) : canRecord && (
        <ActionForm action={closeCorrectiveActionAction} hidden={{ id: r.action.id }} submit="Clore avec cette action" className="mt-3">
          <label htmlFor={`rc-${r.action.id}`} className="block text-[13px] font-medium text-fg/90">Action menée</label>
          <Input id={`rc-${r.action.id}`} name="actionTaken" required maxLength={1000} list="rc-actions" placeholder="Ex. stock vérifié : lot non présent, rien à faire" />
        </ActionForm>
      ))}
    </Card>
  );
}

export default async function RecallsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const q = typeof sp.q === "string" ? sp.q : "";
  const canRecord = hasPermission(s.ctx.role, "haccp.record");
  const data = est ? await recallOverview(s.ctx, est.id, { search: q }) : null;
  const open = data?.mine.filter((r) => !r.action?.closedAt) ?? [];
  const closed = data?.mine.filter((r) => r.action?.closedAt) ?? [];
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Rappels de produits"
        description="Chaque matin, ALTAIR lit les rappels « alimentation » publiés par l'État sur RappelConso et les compare à vos produits : codes-barres du catalogue, lots en stock et étiquettes photographiées à la réception (120 derniers jours). Un produit concerné ouvre une action corrective et prévient les responsables HACCP. La veille est tracée pour le contrôle."
        actions={<EstablishmentPicker action="/haccp/rappels" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !data ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <datalist id="rc-actions">
              <option value="Stock vérifié : produit ou lot non présent, rien à faire" />
              <option value="Lot présent : isolé, non servi, retourné au fournisseur" />
              <option value="Lot présent : détruit, perte déclarée dans le stock" />
              <option value="Produit déjà consommé avant le rappel : rien à retirer" />
            </datalist>
            <h2 className="text-[15px] font-semibold text-fg">Concernent vos produits ({open.length} à traiter)</h2>
            {!data.mine.length ? (
              <EmptyState title="Aucun rappel ne concerne vos produits">
                {data.state?.lastSuccessAt ? `Dernière vérification le ${fmtDateTime(new Date(data.state.lastSuccessAt))}.` : "La veille démarre au premier passage du matin : Donnée manquante pour l'instant."}
              </EmptyState>
            ) : [...open, ...closed].map((r) => <RecallCard key={r.id} r={r} canRecord={canRecord} />)}
            <h2 className="pt-2 text-[15px] font-semibold text-fg">{data.search ? `Résultats pour « ${data.search} »` : "Rappels alimentaires des 30 derniers jours"} ({data.recent.length})</h2>
            {!data.recent.length ? <EmptyState title={data.search ? "Aucun rappel trouvé" : "Aucun rappel lu"}>{data.search ? "Aucune fiche récente ne correspond à cette recherche." : "Donnée manquante : la première lecture a lieu au premier passage du matin."}</EmptyState>
              : data.recent.map((r) => <RecallCard key={r.id} r={r} canRecord={false} />)}
          </div>
          <div className="space-y-4 xl:self-start">
            <Card>
              <CardTitle>Veille</CardTitle>
              <ul className="space-y-1 text-sm text-fg">
                <li>Dernière lecture réussie : <span className="font-medium">{data.state?.lastSuccessAt ? fmtDateTime(new Date(data.state.lastSuccessAt)) : "Donnée manquante"}</span></li>
                {data.state?.lastError && <li className="text-danger">Dernière erreur : {data.state.lastError}</li>}
                <li>Rappels alimentaires publiés sur 30 jours : <span className="font-medium">{data.last30}</span></li>
              </ul>
              {canRecord && (
                <ActionForm action={checkRecallsNowAction} hidden={{ establishmentId: est.id }} submit="Comparer maintenant à mes produits" pending="Comparaison…" className="mt-3" />
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Source : API publique RappelConso (data.economie.gouv.fr). Plus vos produits ont un code-barres et vos étiquettes un numéro de lot, plus la comparaison est sûre. « À vérifier » = même marque et un mot du nom en commun.</p>
            </Card>
            <Card>
              <CardTitle>Chercher un produit</CardTitle>
              <form action="/haccp/rappels" className="flex gap-2">
                <input type="hidden" name="e" value={est.id} />
                <Input name="q" defaultValue={q} placeholder="Nom, marque ou code-barres" maxLength={80} aria-label="Produit, marque ou code-barres" />
                <button type="submit" className="h-10 shrink-0 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Chercher</button>
              </form>
              {q && <Link href={`/haccp/rappels?e=${est.id}`} className="mt-2 inline-block text-[11px] text-muted hover:text-fg">Effacer la recherche</Link>}
              <p className="mt-2 text-[11px] text-muted">Recherche dans les rappels de 30 jours lus par ALTAIR.</p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
