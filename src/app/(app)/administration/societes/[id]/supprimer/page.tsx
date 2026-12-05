import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LAST_COMPANY_MESSAGE, previewCompanyDeletion, type CompanyDeletionPreview } from "@/lib/services/company-deletion";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { DeleteCompanyForm } from "./form";
import { canDeleteStructure, DELETE_RIGHT_MESSAGE } from "@/lib/services/structure-deletion-rights";

export const metadata: Metadata = { title: "Supprimer une société" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DeleteCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  // Pas de permission de rôle ici : le super-administrateur de la plateforme peut supprimer quel que soit son rôle, dans une organisation de test seulement (canDeleteStructure).
  const s = await requirePage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  if (!(await canDeleteStructure(s.ctx))) {
    return (
      <>
        <PageHeader eyebrow="Administration" title="Supprimer une société" />
        <Alert tone="warning" title={DELETE_RIGHT_MESSAGE} />
        <p className="mt-4 text-sm"><Link href="/administration" className="underline">Retour à l&apos;administration</Link></p>
      </>
    );
  }
  let p: CompanyDeletionPreview;
  try { p = await previewCompanyDeletion(s.ctx, id); } catch (e) { if (e instanceof PermissionDeniedError) notFound(); throw e; }
  return (
    <>
      <PageHeader eyebrow="Administration" title={`Supprimer la société « ${p.company.legalName} »`}
        description="La suppression est définitive : la société, ses établissements et toutes leurs données sont effacés, rien ne pourra être récupéré ensuite." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-deletion-preview>
          <CardTitle hint={`${p.total} élément(s) au total`}>Ce qui sera effacé</CardTitle>
          <ul className="space-y-3 text-sm">
            <li data-deletion-company>
              <p className="font-medium">Société « {p.company.legalName} »{p.company.siren ? <span className="text-muted"> · SIREN {p.company.siren}</span> : null}</p>
            </li>
            <li data-deletion-establishments={p.establishments.length}>
              <p className="font-medium">{p.establishments.length === 0 ? "Aucun établissement rattaché" : `${p.establishments.length} établissement(s)`}</p>
              {p.establishments.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-8 text-xs text-muted">{p.establishments.map((e) => <li key={e.id}>{e.name}</li>)}</ul>}
            </li>
            {p.holdings.length > 0 && (
              <li data-deletion-holdings>
                <p className="font-medium">Participations ({p.holdings.length})</p>
                <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted">{p.holdings.map((h, i) => <li key={i}>{h.direction === "détient" ? <>détient <span className="num">{h.pct} %</span> de {h.otherName}</> : <>détenue à <span className="num">{h.pct} %</span> par {h.otherName}</>}</li>)}</ul>
              </li>
            )}
            {p.groups.filter((g) => g.key !== "structure").map((g) => (
              <li key={g.key} data-deletion-group={g.key}>
                <p className="font-medium">{g.label} <span className="num text-muted">({g.total})</span></p>
                <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted">
                  {g.items.map((i) => <li key={i.table}><span className="num">{i.count}</span> {i.label}</li>)}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">
            Les photos et documents enregistrés pour ces établissements sont effacés avec eux, ainsi que les connexions (Pennylane…) et leurs clés.
            {p.accessesRemoved > 0 ? ` ${p.accessesRemoved} accès de membres à ces établissements seront retirés ; les comptes restent actifs.` : " Les comptes des membres restent actifs."}
            {p.membersLosingAllAccess > 0 ? ` ${p.membersLosingAllAccess} membre(s) n'auront plus accès à aucun établissement : pensez à leur en attribuer un autre ou à les retirer.` : ""}
            {" "}Le journal d&apos;audit est conservé.
          </p>
        </Card>
        <Card>
          <CardTitle>Avant de supprimer : exportez ce qui doit être gardé</CardTitle>
          <Alert tone="warning" title="Il peut exister des durées de conservation légales ; vérifiez avec votre expert-comptable.">
            Certaines pièces (paie, factures, relevés d&apos;hygiène) peuvent devoir être conservées même si la société est dissoute ou vendue.
          </Alert>
          {p.establishments.length === 0 ? <p className="mt-3 text-sm text-muted">Aucun établissement : rien à exporter.</p> : p.establishments.map((est) => {
            const e = encodeURIComponent(est.id);
            return (
              <div key={est.id} className="mt-3">
                <p className="text-sm font-medium">{est.name}</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  <li data-retention-archive><a className="font-medium underline" href={`/administration/etablissements/${e}/supprimer/archive`} download>Archive de conservation (ZIP)</a> : exigée par la suppression tant qu&apos;une durée de conservation court (registre, temps de travail, pointages, DUERP, HACCP, dossiers salariés), valable 24 heures</li>
                  <li><Link className="underline" href={`/pointeuse/paie?e=${e}`}>Paie : export des heures pour la paie</Link></li>
                  <li><a className="underline" href={`/equipe/registre?e=${e}`}>Registre unique du personnel (fichier CSV)</a></li>
                  <li><Link className="underline" href={`/achats?e=${e}`}>Factures d&apos;achat</Link> et <Link className="underline" href={`/documents?e=${e}`}>documents commerciaux</Link></li>
                  <li><Link className="underline" href={`/haccp/dossier?e=${e}`}>Dossier HACCP (PDF)</Link></li>
                  <li><Link className="underline" href={`/rapports?e=${e}`}>Rapports</Link></li>
                </ul>
              </div>
            );
          })}
        </Card>
        <Card className="xl:col-span-2">
          <CardTitle>Confirmer la suppression</CardTitle>
          {p.isLast && <div className="mb-3" data-deletion-last><Alert tone="warning" title={LAST_COMPANY_MESSAGE} /></div>}
          {p.blockers.length > 0 ? (
            <Alert tone="danger" title="Suppression impossible pour le moment.">Des données d&apos;un établissement d&apos;une autre société en dépendent : {p.blockers.join(", ")}.</Alert>
          ) : <DeleteCompanyForm id={p.company.id} name={p.company.legalName} establishments={p.establishments.length} />}
          <p className="mt-4 text-sm"><Link href="/administration" className="underline">Annuler et revenir à l&apos;administration</Link></p>
        </Card>
      </div>
    </>
  );
}
