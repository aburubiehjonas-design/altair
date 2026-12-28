import { DeuxColonnes } from "@/components/ui/deux-colonnes";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import {
  isTransferBlocker,
  previewEstablishmentDeletion,
  type DeletionPreview,
} from "@/lib/services/account/establishment-deletion";
import { ponctuation } from "@/lib/format/ponctuation";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { DeleteEstablishmentForm } from "./form";
import { TransferBlockerHelp } from "@/components/admin/transfer-blocker-help";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { NotToldAlert } from "@/components/admin/not-told";
import { DeletionGroups, totalEfface } from "@/components/admin/deletion-groups";
import { ReserveAuRestaurant } from "@/components/admin/reserve-au-restaurant";
import { ArchiveStep } from "@/components/admin/archive-step";
import { archiveAncienne, recentExportAt } from "@/lib/services/account/export-archive-gate";
import { canDeleteStructure, DELETE_RIGHT_MESSAGE } from "@/lib/services/account/structure-deletion-rights";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Supprimer un établissement" };

const fr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DeleteEstablishmentPage({ params }: { params: Promise<{ id: string }> }) {
  // Pas de permission de rôle ici : le super-administrateur de la plateforme peut supprimer quel que soit son rôle, dans une organisation de test seulement (canDeleteStructure).
  // Ouverte aussi quand l'accès est arrêté : supprimer un restaurant créé par erreur suffit à le rouvrir (C07-115).
  const s = await requirePage(undefined, { arret: true });
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  if (!(await canDeleteStructure(s.ctx))) {
    const voitRestaurants = hasPermission(s.ctx, "structure.view");
    return (
      <>
        <PageHeader eyebrow="Réglages" title="Supprimer un établissement" />
        <Alert tone="warning" title={DELETE_RIGHT_MESSAGE} />
        <p className="mt-4 text-sm">
          <Link href={voitRestaurants ? "/administration" : "/"} className="underline">
            {voitRestaurants ? "Retour à Mes restaurants" : "Retour à l'accueil"}
          </Link>
        </p>
      </>
    );
  }
  let p: DeletionPreview;
  try {
    p = await previewEstablishmentDeletion(s.ctx, id);
  } catch (e) {
    if (e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const archivedAt = await recentExportAt(s.ctx.organizationId);
  const blocked = !!p.subscription || p.blockers.length > 0;
  // Rien à confirmer tant que quelque chose bloque : la raison passe en premier, l'archive ensuite (C07-144).
  const archive = (
    <Card data-archive-card>
      <CardTitle>{blocked ? "Garder une archive" : "1. Gardez une archive"}</CardTitle>
      <ArchiveStep archivedAt={fr(archivedAt)} ancienne={archiveAncienne(archivedAt)} assistance={!!s.assistance} />
      <p className="mt-3 text-xs text-muted">
        Registres HACCP : ALTAIR garde une copie PDF en lecture seule (HACCP › Archives).
      </p>
    </Card>
  );
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title={ponctuation(`Supprimer « ${p.establishment.name} »`)}
        description="La suppression est définitive : rien ne pourra être récupéré ensuite."
      />
      <ReserveAuRestaurant assistance={!!s.assistance}>
        <DeuxColonnes droiteDabord={blocked}>
          <Card data-deletion-preview>
            <CardTitle hint={p.total ? totalEfface(p.total) : undefined}>Ce qui sera effacé</CardTitle>
            {p.groups.length === 0 ? (
              <p className="text-sm text-muted">
                Aucune donnée enregistrée pour cet établissement : seule sa fiche sera effacée.
              </p>
            ) : (
              <DeletionGroups groups={p.groups} />
            )}
            <p className="mt-4 text-meta text-muted">
              Les photos et documents enregistrés pour cet établissement sont effacés avec lui.
              {p.accessesRemoved > 0
                ? p.accessesRemoved === 1
                  ? " 1 membre perdra l'accès à cet établissement ; son compte reste actif."
                  : ` ${pluriel(p.accessesRemoved, "membre")} perdront l'accès à cet établissement ; leurs comptes restent actifs.`
                : " Les comptes des membres restent actifs."}{" "}
              Le journal d&apos;audit est conservé.
            </p>
          </Card>
          {/* Suppression impossible : sur téléphone, la raison passe avant la liste de ce qui serait effacé (C07-121). */}
          <div className="space-y-6" data-deletion-steps>
            {!blocked && archive}
            <Card>
              <CardTitle>{blocked ? "Avant de supprimer" : "2. Confirmer la suppression"}</CardTitle>
              {p.isLast && (
                <div className="mb-3" data-deletion-last>
                  <Alert
                    tone="warning"
                    title="C'est le dernier établissement de votre compte : après la suppression, votre compte n'aura plus aucun établissement."
                  >
                    Vos accès et vos membres restent. Vous pourrez créer un nouvel établissement depuis
                    l&apos;administration (« Nouvel établissement »).
                  </Alert>
                </div>
              )}
              {p.subscription ? (
                <Alert tone="warning" title="Suppression impossible pour le moment.">
                  <span data-deletion-subscription>{p.subscription}</span>{" "}
                  <Link href="/administration/abonnement" className="underline">
                    Ouvrir Abonnement
                  </Link>
                </Alert>
              ) : p.blockers.length > 0 ? (
                <Alert tone="danger" title="Suppression impossible pour le moment.">
                  Des données d&apos;un autre établissement dépendent de celui-ci : {p.blockers.join(", ")}.
                  {p.blockers.some(isTransferBlocker) && <TransferBlockerHelp central={isCentralPurchasing(s.user)} />}
                </Alert>
              ) : (
                <>
                  <NotToldAlert notTold={p.notTold} />
                  <DeleteEstablishmentForm
                    id={p.establishment.id}
                    name={p.establishment.name}
                    archived={!!archivedAt}
                  />
                </>
              )}
              <p className="mt-4 text-sm">
                <Link href="/administration" className="underline">
                  Annuler et revenir à Mes restaurants
                </Link>
              </p>
            </Card>
            {blocked && archive}
          </div>
        </DeuxColonnes>
      </ReserveAuRestaurant>
    </>
  );
}
