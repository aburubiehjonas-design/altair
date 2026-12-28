import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { clientDeletionPreview } from "@/lib/services/platform/platform-admin";
import { clientUpcomingTables } from "@/lib/services/platform/platform-accounts";
import { billingBeforeDeletion } from "@/lib/services/billing/billing-admin";
import { centsLabel } from "@/lib/billing/pricing";
import { AdminCodeField } from "../../admin-code-field";
import { dateFr } from "../../tabs";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label } from "@/components/ui/primitives";
import { deleteClientAction, deleteClientNowAction } from "../../actions";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Supprimer un client · Administration ALTAIR");
export const dynamic = "force-dynamic";

/**
 * Supprimer un client : nom retapé + code à 6 chiffres. Deux choix : dans 30 jours (audit admin AA-03, v0.602 ; client
 * suspendu tout de suite, annulable depuis sa fiche) ou tout de suite et sans retour. Le journal d'audit reste.
 */
export default async function DeleteClientPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const {
    client: c,
    blocker,
    eraseOn,
  } = await clientDeletionPreview(s.user.id, id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  const [billing, tables] = await Promise.all([
    billingBeforeDeletion(s.user.id, id),
    clientUpcomingTables(s.user.id, c.id),
  ]);
  return (
    <div className="mx-auto max-w-lg">
      <Link
        href={`/plateforme/${c.id}`}
        className="mb-4 inline-flex min-h-8 items-center gap-1.5 text-sm text-muted hover:text-fg pointer-coarse:min-h-11"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {c.name}
      </Link>
      <Card>
        <h2 className="mb-4 text-xl font-bold text-fg">Supprimer « {c.name} »</h2>
        {blocker ? (
          <Alert tone="warning" title={blocker} />
        ) : (
          <>
            <p className="text-sm text-muted">
              {pluriel(c.companies.length, "société")}, {pluriel(c.establishments.length, "établissement")},{" "}
              {pluriel(c.members.length, "compte")} et toutes leurs données. Aucun e-mail ne part : prévenez vous-même
              le propriétaire.
            </p>
            {billing && (
              <div className="mt-4" data-suppression-abonnement>
                <Alert tone="warning" title="Ce client a un abonnement">
                  {billing.live > 0 && `L'effacement arrête ${pluriel(billing.live, "abonnement")}. `}
                  {billing.invoices > 0
                    ? `${pluriel(billing.invoices, "facture")} de ${centsLabel(billing.ttcCents)} ${billing.invoices > 1 ? "restent dues" : "reste due"} : le prélèvement ou le virement suit son cours après l'effacement. Pour y renoncer, annulez-${billing.invoices > 1 ? "les" : "la"} d'abord par un avoir, depuis sa fiche.`
                    : "Aucune facture en cours."}{" "}
                  Les factures déjà émises sont gardées dix ans, comme la loi le demande.
                </Alert>
              </div>
            )}
            {tables > 0 && (
              <div className="mt-4" data-suppression-reservations>
                <Alert tone="warning" title={`${pluriel(tables, "réservation")} à venir`}>
                  Ces clients viendront quand même, et le restaurant n&apos;aura plus la liste : prévenez-le avant.
                </Alert>
              </div>
            )}
            {c.eraseOn ? (
              <div className="mt-4">
                <Alert tone="info" title={`Effacement déjà prévu le ${dateFr(c.eraseOn)}`}>
                  Il s&apos;annule depuis la fiche du client. Pour ne pas attendre cette date, effacez-le ci-dessous.
                </Alert>
              </div>
            ) : (
              <section className="mt-5" data-suppression="30-jours">
                <h3 className="text-base font-semibold text-fg">Supprimer dans 30 jours</h3>
                <p className="mt-1 mb-3 text-sm text-muted">
                  Dès maintenant, plus personne ne peut s&apos;y connecter. Vous pouvez annuler jusqu&apos;au{" "}
                  {dateFr(eraseOn)}, jour de l&apos;effacement.
                </p>
                <ActionForm
                  action={deleteClientAction}
                  hidden={{ organizationId: c.id }}
                  submit="Supprimer dans 30 jours"
                  pending="Enregistrement…"
                  buttonClass="inline-flex h-11 w-full items-center justify-center rounded-btn border border-danger/40 bg-surface px-4 text-sm font-semibold text-danger hover:bg-danger/8 disabled:opacity-50"
                >
                  <Label htmlFor="pf-confirm">Retapez le nom</Label>
                  <Input id="pf-confirm" name="confirmName" required autoComplete="off" placeholder={c.name} />
                  <AdminCodeField id="pf-code" className="mt-3 block" />
                </ActionForm>
              </section>
            )}
            <section className="mt-6 border-t border-border pt-5" data-suppression="immediate">
              <h3 className="text-base font-semibold text-fg">Supprimer définitivement maintenant</h3>
              <div className="mt-2 mb-3">
                <Alert tone="danger" title="Impossible à annuler">
                  Tout est effacé tout de suite, sans délai de 30 jours : équipe, contrats, heures, registres HACCP,
                  factures, photos. Rien ne pourra être récupéré depuis ALTAIR. Votre geste reste inscrit au journal.
                </Alert>
              </div>
              <ActionForm
                action={deleteClientNowAction}
                hidden={{ organizationId: c.id }}
                submit="Supprimer définitivement maintenant"
                pending="Effacement en cours…"
                confirm={`Effacer « ${c.name} » et toutes ses données maintenant ? C'est définitif.`}
                buttonClass="inline-flex h-11 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
              >
                <Label htmlFor="pf-confirm-now">Retapez le nom</Label>
                <Input id="pf-confirm-now" name="confirmName" required autoComplete="off" placeholder={c.name} />
                <AdminCodeField id="pf-code-now" className="mt-3 block" />
              </ActionForm>
            </section>
          </>
        )}
      </Card>
    </div>
  );
}
