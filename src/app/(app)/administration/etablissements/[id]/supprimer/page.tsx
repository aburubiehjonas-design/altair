import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { previewEstablishmentDeletion, type DeletionPreview } from "@/lib/services/establishment-deletion";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { DeleteEstablishmentForm } from "./form";
import { canDeleteStructure, DELETE_RIGHT_MESSAGE } from "@/lib/services/structure-deletion-rights";

export const metadata: Metadata = { title: "Supprimer un établissement" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DeleteEstablishmentPage({ params }: { params: Promise<{ id: string }> }) {
  // Pas de permission de rôle ici : le super-administrateur de la plateforme peut supprimer quel que soit son rôle, dans une organisation de test seulement (canDeleteStructure).
  const s = await requirePage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  if (!(await canDeleteStructure(s.ctx))) {
    return (
      <>
        <PageHeader eyebrow="Administration" title="Supprimer un établissement" />
        <Alert tone="warning" title={DELETE_RIGHT_MESSAGE} />
        <p className="mt-4 text-sm"><Link href="/administration" className="underline">Retour à l&apos;administration</Link></p>
      </>
    );
  }
  let p: DeletionPreview;
  try { p = await previewEstablishmentDeletion(s.ctx, id); } catch (e) { if (e instanceof PermissionDeniedError) notFound(); throw e; }
  const e = encodeURIComponent(p.establishment.id);
  return (
    <>
      <PageHeader eyebrow="Administration" title={`Supprimer « ${p.establishment.name} »`} description="La suppression est définitive : rien ne pourra être récupéré ensuite." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-deletion-preview>
          <CardTitle hint={`${p.total} élément(s) au total`}>Ce qui sera effacé</CardTitle>
          {p.groups.length === 0 ? <p className="text-sm text-muted">Aucune donnée enregistrée pour cet établissement : seule sa fiche sera effacée.</p> : (
            <ul className="space-y-3 text-sm">
              {p.groups.map((g) => (
                <li key={g.key} data-deletion-group={g.key}>
                  <p className="font-medium">{g.label} <span className="num text-muted">({g.total})</span></p>
                  <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted">
                    {g.items.map((i) => <li key={i.table}><span className="num">{i.count}</span> {i.label}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">
            Les photos et documents enregistrés pour cet établissement sont effacés avec lui.
            {p.accessesRemoved > 0 ? ` ${p.accessesRemoved} membre(s) perdront l'accès à cet établissement ; leurs comptes restent actifs.` : " Les comptes des membres restent actifs."}
            {" "}Le journal d&apos;audit est conservé.
          </p>
        </Card>
        <Card>
          <CardTitle>Avant de supprimer : exportez ce qui doit être gardé</CardTitle>
          {p.retention.length > 0 ? (
            <div data-retention>
              <Alert tone="warning" title="Des pièces doivent encore être conservées : la suppression demande d'abord l'archive de conservation.">
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {p.retention.map((r) => <li key={r.code}>{r.what} ({r.count}) : {r.duration}, {r.source}{r.until === "9999-12-31" ? " ; des salariés sont encore présents" : `, jusqu'au ${r.until.split("-").reverse().join("/")}`}.</li>)}
                </ul>
              </Alert>
              <p className="mt-3 text-sm">
                <a className={buttonClass("secondary", "sm")} href={`/administration/etablissements/${e}/supprimer/archive`} download>Télécharger l&apos;archive de conservation (ZIP)</a>
              </p>
              <p className="mt-1 text-xs text-muted">Registre du personnel, DUERP, dossier HACCP de la dernière année, heures des 12 derniers mois et documents des salariés. Le téléchargement est inscrit au journal d&apos;audit et vaut 24 heures. {p.exportedAt ? `Archive téléchargée le ${p.exportedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} : la suppression est possible.` : "Rechargez cette page après le téléchargement."}</p>
            </div>
          ) : (
            <Alert tone="info" title="Aucune pièce de cet établissement n'est encore sous une durée de conservation suivie par ALTAIR.">
              Factures, comptabilité et caisse restent conservées dans Pennylane et Cashpad.
            </Alert>
          )}
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
            <li><Link className="underline" href={`/pointeuse/paie?e=${e}`}>Paie : export des heures pour la paie</Link></li>
            <li><a className="underline" href={`/equipe/registre?e=${e}`}>Registre unique du personnel (fichier CSV)</a></li>
            <li><Link className="underline" href={`/achats?e=${e}`}>Factures d&apos;achat</Link> et <Link className="underline" href={`/documents?e=${e}`}>documents commerciaux</Link></li>
            <li><Link className="underline" href={`/haccp/dossier?e=${e}`}>Dossier HACCP (PDF)</Link></li>
            <li><Link className="underline" href={`/rapports?e=${e}`}>Rapports</Link></li>
          </ul>
        </Card>
        <Card className="xl:col-span-2">
          <CardTitle>Confirmer la suppression</CardTitle>
          {p.isLast && <div className="mb-3" data-deletion-last><Alert tone="warning" title="C'est le dernier établissement de votre compte : après la suppression, votre compte n'aura plus aucun établissement.">Vos accès et vos membres restent. Vous pourrez créer un nouvel établissement depuis l&apos;administration (« Nouvel établissement »).</Alert></div>}
          {p.blockers.length > 0 ? (
            <Alert tone="danger" title="Suppression impossible pour le moment.">Des données d&apos;un autre établissement dépendent de celui-ci : {p.blockers.join(", ")}.</Alert>
          ) : <DeleteEstablishmentForm id={p.establishment.id} name={p.establishment.name} />}
          <p className="mt-4 text-sm"><Link href="/administration" className="underline">Annuler et revenir à l&apos;administration</Link></p>
        </Card>
      </div>
    </>
  );
}
