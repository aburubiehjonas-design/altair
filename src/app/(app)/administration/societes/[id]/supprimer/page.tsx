import { deNom } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  LAST_COMPANY_MESSAGE,
  previewCompanyDeletion,
  type CompanyDeletionPreview,
} from "@/lib/services/account/company-deletion";
import { isTransferBlocker } from "@/lib/services/account/establishment-deletion";
import { cn } from "@/components/ui/cn";
import { ponctuation } from "@/lib/format/ponctuation";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { DeleteCompanyForm } from "./form";
import { TransferBlockerHelp } from "@/components/admin/transfer-blocker-help";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { DeletionGroups, totalEfface } from "@/components/admin/deletion-groups";
import { ArchiveStep } from "@/components/admin/archive-step";
import { recentExportAt } from "@/lib/services/account/export-archive-gate";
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
    return (
      <>
        <PageHeader eyebrow="Réglages" title="Supprimer une société" />
        <Alert tone="warning" title={DELETE_RIGHT_MESSAGE} />
        <p className="mt-4 text-sm">
          <Link href="/administration" className="underline">
            Retour à Mes restaurants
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
    <Card data-archive-card>
      <CardTitle>{blocked ? "Garder une archive" : "1. Gardez une archive"}</CardTitle>
      <ArchiveStep archivedAt={fr(archivedAt)} />
    </Card>
  );
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title={ponctuation(`Supprimer la société « ${p.company.legalName} »`)}
        description="Suppression définitive : la société, ses établissements et toutes leurs données."
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-deletion-preview>
          <CardTitle hint={p.total ? totalEfface(p.total) : undefined}>Ce qui sera effacé</CardTitle>
          <ul className="space-y-3 text-sm">
            <li data-deletion-company>
              <p className="font-semibold text-fg">
                Société « {p.company.legalName} »
                {p.company.siren ? <span className="text-muted"> · SIREN {p.company.siren}</span> : null}
              </p>
            </li>
            <li data-deletion-establishments={p.establishments.length}>
              {p.establishments.length === 0 ? (
                <p className="font-semibold text-fg">Aucun établissement rattaché</p>
              ) : (
                // Peu de restaurants : leurs noms se lisent sans rien ouvrir. Au-delà, la liste se déplie (C07-120).
                <details className="group" open={p.establishments.length <= 5}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 font-semibold text-fg [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1">{pluriel(p.establishments.length, "établissement")}</span>
                    <ChevronDown
                      aria-hidden
                      className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <ul className="space-y-0.5 text-meta text-muted">
                    {p.establishments.map((e) => (
                      <li key={e.id}>{e.name}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
            {p.holdings.length > 0 && (
              <li data-deletion-holdings>
                <p className="font-semibold text-fg">Participations ({p.holdings.length})</p>
                <ul className="mt-1 space-y-0.5 text-meta text-muted">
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
                </ul>
              </li>
            )}
          </ul>
          <div className="mt-4">
            <DeletionGroups groups={p.groups.filter((g) => g.key !== "structure")} />
          </div>
          <p className="mt-4 text-meta text-muted">
            Les photos et documents enregistrés pour ces établissements sont effacés avec eux, ainsi que les connexions
            (Pennylane…) et leurs clés.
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
        <div className={cn("space-y-6", blocked && "order-first xl:order-none")} data-deletion-steps>
          {!blocked && archive}
          <Card>
            <CardTitle>{blocked ? "Avant de supprimer" : "2. Confirmer la suppression"}</CardTitle>
            {p.isLast && (
              <div className="mb-3" data-deletion-last>
                <Alert tone="warning" title={LAST_COMPANY_MESSAGE} />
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
                Des données d&apos;un établissement d&apos;une autre société en dépendent : {p.blockers.join(", ")}.
                {p.blockers.some(isTransferBlocker) && <TransferBlockerHelp central={isCentralPurchasing(s.user)} />}
              </Alert>
            ) : (
              <DeleteCompanyForm
                id={p.company.id}
                name={p.company.legalName}
                establishments={p.establishments.length}
                archived={!!archivedAt}
              />
            )}
            <p className="mt-4 text-sm">
              <Link href="/administration" className="underline">
                Annuler et revenir à Mes restaurants
              </Link>
            </p>
          </Card>
          {blocked && archive}
        </div>
      </div>
    </>
  );
}
