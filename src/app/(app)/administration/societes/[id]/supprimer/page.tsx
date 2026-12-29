import { DeuxColonnes } from "@/components/ui/deux-colonnes";
import { deNom } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import {
  LAST_COMPANY_MESSAGE,
  previewCompanyDeletion,
  type CompanyDeletionPreview,
} from "@/lib/services/account/company-deletion";
import { isTransferBlocker } from "@/lib/services/account/establishment-deletion";
import { ponctuation } from "@/lib/format/ponctuation";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { DeleteCompanyForm } from "./form";
import { TransferBlockerHelp } from "@/components/admin/transfer-blocker-help";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { NotToldAlert } from "@/components/admin/not-told";
import { DeletionGroups, DeletionRow, totalEfface } from "@/components/admin/deletion-groups";
import { ReserveAuRestaurant } from "@/components/admin/reserve-au-restaurant";
import { Etape, Etapes } from "@/components/admin/etapes";
import { ArchiveStep } from "@/components/admin/archive-step";
import { archiveAncienne, recentExportAt } from "@/lib/services/account/export-archive-gate";
import { canDeleteStructure, DELETE_RIGHT_MESSAGE } from "@/lib/services/account/structure-deletion-rights";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Supprimer une société" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : null;

export default async function DeleteCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  // Pas de permission de rôle ici : le super-administrateur de la plateforme peut supprimer quel que soit son rôle, dans une organisation de test seulement (canDeleteStructure).
  // Ouverte aussi quand l'accès est arrêté : supprimer un restaurant créé par erreur suffit à le rouvrir (C07-115).
  const s = await requirePage(undefined, { arret: true });
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  if (!(await canDeleteStructure(s.ctx))) {
    const voitRestaurants = hasPermission(s.ctx, "structure.view");
    return (
      <>
        <PageHeader eyebrow="Réglages" title="Supprimer une société" />
        <Alert tone="warning" title={DELETE_RIGHT_MESSAGE} />
        <p className="mt-4 text-sm">
          <Link href={voitRestaurants ? "/administration" : "/"} className="underline">
            {voitRestaurants ? "Retour à Mes restaurants" : "Retour à l'accueil"}
          </Link>
        </p>
      </>
    );
  }
  let p: CompanyDeletionPreview;
  try {
    p = await previewCompanyDeletion(s.ctx, id);
  } catch (e) {
    if (e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const archivedAt = await recentExportAt(s.ctx.organizationId);
  const blocked = !!p.subscription || p.blockers.length > 0;
  // Rien à confirmer tant que quelque chose bloque : la raison passe en premier, l'archive ensuite (C07-144).
  const archive = (
    <ArchiveStep archivedAt={fr(archivedAt)} ancienne={archiveAncienne(archivedAt)} assistance={!!s.assistance} />
  );
  const cancel = (
    <p className="mt-4 text-sm">
      <Link href="/administration" className="underline">
        Annuler et revenir à Mes restaurants
      </Link>
    </p>
  );
  const last = p.isLast && (
    <div className="mb-3" data-deletion-last>
      <Alert tone="warning" title={LAST_COMPANY_MESSAGE} />
    </div>
  );
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title={ponctuation(`Supprimer la société « ${p.company.legalName} »`)}
        description="Suppression définitive : la société, ses établissements et toutes leurs données."
      />
      <ReserveAuRestaurant assistance={!!s.assistance}>
        <DeuxColonnes droiteDabord={blocked}>
          <Card data-deletion-preview>
            <CardTitle hint={p.total ? totalEfface(p.total) : undefined}>Ce qui sera effacé</CardTitle>
            <DeletionGroups groups={p.groups.filter((g) => g.key !== "structure")}>
              <li className="flex min-h-11 items-center py-2.5 font-semibold text-fg" data-deletion-company>
                <span>
                  Société «&nbsp;{p.company.legalName}&nbsp;»
                  {p.company.siren ? <span className="text-muted"> · SIREN {p.company.siren}</span> : null}
                </span>
              </li>
              <li data-deletion-establishments={p.establishments.length}>
                {p.establishments.length === 0 ? (
                  <p className="flex min-h-11 items-center font-semibold text-fg">Aucun établissement rattaché</p>
                ) : (
                  // Peu de restaurants : leurs noms se lisent sans rien ouvrir. Au-delà, la liste se déplie (C07-120).
                  <DeletionRow
                    label={p.establishments.length > 1 ? "Établissements" : "Établissement"}
                    total={p.establishments.length}
                    open={p.establishments.length <= 5}
                  >
                    {p.establishments.map((e) => (
                      <li key={e.id}>{e.name}</li>
                    ))}
                  </DeletionRow>
                )}
              </li>
              {p.holdings.length > 0 && (
                <li data-deletion-holdings>
                  <DeletionRow label="Participations" total={p.holdings.length} open={p.holdings.length <= 5}>
                    {p.holdings.map((h, i) => (
                      <li key={i}>
                        {h.direction === "détient" ? (
                          <>
                            détient <span className="num">{h.pct} %</span> {deNom(h.otherName)}
                          </>
                        ) : (
                          <>
                            détenue à <span className="num">{h.pct} %</span> par {h.otherName}
                          </>
                        )}
                      </li>
                    ))}
                  </DeletionRow>
                </li>
              )}
            </DeletionGroups>
            <p className="mt-4 text-meta text-muted">
              Les photos et documents enregistrés pour ces établissements sont effacés avec eux, ainsi que les
              connexions (Pennylane…) et leurs clés.
              {p.accessesRemoved > 0
                ? ` ${p.accessesRemoved} accès de membres à ces établissements ${p.accessesRemoved > 1 ? "seront retirés" : "sera retiré"} ; les comptes restent actifs.`
                : " Les comptes des membres restent actifs."}
              {p.membersLosingAllAccess > 0
                ? p.membersLosingAllAccess === 1
                  ? " 1 membre n'aura plus accès à aucun établissement : pensez à lui en attribuer un autre ou à le retirer."
                  : ` ${pluriel(p.membersLosingAllAccess, "membre")} n'auront plus accès à aucun établissement : pensez à leur en attribuer un autre ou à les retirer.`
                : ""}{" "}
              Le journal d&apos;audit est conservé.
            </p>
          </Card>
          {/* Suppression impossible : sur téléphone, la raison passe avant la liste de ce qui serait effacé (C07-121). */}
          <div className="space-y-6" data-deletion-steps>
            {blocked ? (
              <>
                <Card>
                  <CardTitle>Avant de supprimer</CardTitle>
                  {last}
                  {p.subscription ? (
                    <Alert tone="warning" title="Suppression impossible pour le moment.">
                      <span data-deletion-subscription>{p.subscription}</span>{" "}
                      <Link href="/administration/abonnement" className="underline">
                        Ouvrir Abonnement
                      </Link>
                    </Alert>
                  ) : (
                    <Alert tone="danger" title="Suppression impossible pour le moment.">
                      Des données d&apos;un établissement d&apos;une autre société en dépendent :{" "}
                      {p.blockers.join(", ")}.
                      {p.blockers.some(isTransferBlocker) && (
                        <TransferBlockerHelp central={isCentralPurchasing(s.user)} />
                      )}
                    </Alert>
                  )}
                  {cancel}
                </Card>
                <Card data-archive-card>
                  <CardTitle>Garder une archive</CardTitle>
                  {archive}
                </Card>
              </>
            ) : (
              <Etapes>
                <Etape n={1} title="Gardez une archive" done={archivedAt !== null} data-archive-card>
                  {archive}
                </Etape>
                <Etape n={2} title="Confirmez la suppression" waiting={!archivedAt} data-deletion-confirm>
                  {last}
                  <NotToldAlert notTold={p.notTold} />
                  <DeleteCompanyForm
                    id={p.company.id}
                    name={p.company.legalName}
                    establishments={p.establishments.length}
                    archived={!!archivedAt}
                  />
                  {cancel}
                </Etape>
              </Etapes>
            )}
          </div>
        </DeuxColonnes>
      </ReserveAuRestaurant>
    </>
  );
}
