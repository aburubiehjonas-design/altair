import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { docCategoryLabel, dueLabel } from "@/lib/business-docs/rules";
import { inspectorByCode, SOS_GOOD_PRACTICES, TO_DOCUMENT } from "@/lib/compliance/inspections";
import { ITEM_STATE_LABEL, ITEM_STATE_TONE, READINESS_COLOR_LABEL, READINESS_COLOR_TONE } from "@/lib/compliance/rules";
import { sosFile } from "@/lib/services/compliance-sos";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";

export const metadata: Metadata = { title: "S.O.S. contrôle" };
const ninetyDaysBefore = (today: string) => new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);

/** Fiche d'un organisme (§15.2) : pièces disponibles, manquantes, rubriques à documenter, dossier ZIP. */
export default async function SosInspectorPage({ params, searchParams }: { params: Promise<{ organisme: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("compliance.view");
  const { organisme } = await params;
  if (!inspectorByCode(organisme)) notFound();
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  if (scope.selection === "all") notFound();
  const today = todayParis();
  const f = await sosFile(s.ctx, scope.selection, organisme, today);
  return (
    <>
      <PageHeader eyebrow="S.O.S. contrôle" title={f.inspector.label} description={`${f.establishment.name} · ${f.inspector.role} (description indicative, à valider par un professionnel)`}
        actions={<Link href={`/conformite/sos?e=${f.establishment.id}`} className={buttonClass("secondary", "sm")}>Changer d&apos;organisme</Link>} />
      <Card className="mb-5" data-testid="sos-dossier">
        <CardTitle hint="Sommaire, documents rangés, et selon vos droits dossier HACCP et registre du personnel">Préparer le dossier</CardTitle>
        {f.canDownload ? (
          <form method="get" action={`/conformite/sos/${f.inspector.code}/dossier`} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="e" value={f.establishment.id} />
            {f.haccp && <div><Label htmlFor="sos-from">Dossier HACCP depuis le</Label><Input id="sos-from" name="from" type="date" defaultValue={ninetyDaysBefore(today)} max={today} /></div>}
            <button className={buttonClass("primary")}>Télécharger le dossier (ZIP)</button>
          </form>
        ) : <p className="text-sm text-muted">Votre rôle ne permet pas de télécharger les documents : demandez au responsable de l&apos;établissement.</p>}
        <p className="mt-2 text-xs text-muted">Le dossier se limite aux rubriques de cet organisme et aux documents que votre rôle peut lire. Sa préparation est inscrite au journal (liste des pièces).</p>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle hint={`${f.documents.length} document(s) en cours`}>Documents disponibles dans ALTAIR</CardTitle>
          {f.documents.length ? (
            <ul className="divide-y divide-border text-sm">
              {f.documents.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link href={`/documents/${d.id}`} className="text-accent hover:underline">{d.title}</Link>
                  <span className="flex gap-1.5"><Badge tone="neutral">{docCategoryLabel(d.category)}</Badge>
                    <Badge tone={d.due.state === "expired" ? "danger" : d.due.state === "soon" ? "warning" : "neutral"}>{dueLabel(d.due.state, d.due.days)}</Badge>
                    {!d.hasFile && <Badge tone="warning">Sans fichier</Badge>}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Aucun document rangé pour cet organisme">{f.inspector.docCategories.length ? <>Catégories recherchées : {f.inspector.docCategories.map(docCategoryLabel).join(", ")}. <Link href={`/documents/nouveau?e=${f.establishment.id}`} className="text-accent hover:underline">Ajouter un document</Link></> : "Aucune catégorie liée."}</EmptyState>}
          <ul className="mt-3 space-y-1 text-xs text-muted">
            {f.inspector.haccp && <li>{f.haccp ? "Dossier HACCP (relevés, réceptions, nettoyage, traçabilité) : inclus dans le ZIP." : "Dossier HACCP : non inclus (droit HACCP requis)."}</li>}
            {f.inspector.duerp && <li>Dernière version publiée du DUERP : incluse dans le ZIP si elle existe (<Link href={`/conformite/duerp?e=${f.establishment.id}`} className="text-accent hover:underline">DUERP</Link>).</li>}
            {f.inspector.register && <li>{f.register ? "Registre unique du personnel : inclus dans le ZIP." : "Registre du personnel : non inclus (droit Équipe requis)."}</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle hint="Obligations validées par un professionnel et activées">Pièces manquantes</CardTitle>
          {f.activated.length ? (
            <ul className="divide-y divide-border text-sm">
              {f.activated.map((r) => (
                <li key={r.obligation.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><span className="num mr-2 text-xs text-muted">{r.obligation.code}</span>{r.obligation.title}</span>
                  <Badge tone={READINESS_COLOR_TONE[r.color]}>{READINESS_COLOR_LABEL[r.color]}</Badge>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Non vérifiable">Aucune obligation de ces domaines n&apos;est validée par un professionnel : ALTAIR ne peut pas dire ce qui manque.</EmptyState>}
        </Card>
      </div>

      <Card className="mt-5">
        <CardTitle hint={`Cahier des charges ALTAIR ${f.inspector.specSection}, à valider par un professionnel ; ni officielle ni exhaustive`}>Pièces susceptibles d&apos;être demandées</CardTitle>
        {f.inspector.pieces.length ? <ul className="list-disc columns-1 space-y-1 pl-5 text-sm md:columns-2">{f.inspector.pieces.map((p) => <li key={p}>{p}</li>)}</ul>
          : <p className="text-sm text-muted">Organisme non listé : demandez au contrôleur la liste des pièces attendues.</p>}
      </Card>

      {f.pending.length > 0 && (
        <Card className="mt-5">
          <CardTitle hint="Référentiel à valider par un professionnel : sert à ranger les justificatifs">Lignes du référentiel liées</CardTitle>
          <ul className="divide-y divide-border text-sm">
            {f.pending.map((r) => (
              <li key={r.obligation.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><span className="num mr-2 text-xs text-muted">{r.obligation.code}</span>{r.obligation.title}</span>
                <span className="flex gap-1.5"><Badge tone="warning">À valider par un professionnel</Badge><Badge tone={ITEM_STATE_TONE[r.state]}>{ITEM_STATE_LABEL[r.state]}</Badge></span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mt-5">
        <CardTitle hint="Aucune donnée inventée">Droits, obligations, délais, sanctions et références officielles</CardTitle>
        <p className="text-sm text-muted">{TO_DOCUMENT}</p>
        <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Bonnes pratiques proposées par ALTAIR</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm">{SOS_GOOD_PRACTICES.map((g) => <li key={g}>{g}</li>)}</ul>
      </Card>
      <div className="mt-5"><Alert tone="info" title="Document de travail">Ce dossier n&apos;est ni une certification, ni une attestation de conformité, ni un avis juridique.</Alert></div>
    </>
  );
}
