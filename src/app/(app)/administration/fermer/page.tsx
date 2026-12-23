import type { Metadata } from "next";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { ArchiveStep } from "@/components/admin/archive-step";
import { recentExportAt } from "@/lib/services/account/export-archive-gate";
import { CLOSURE_DAYS, closureDate } from "@/lib/services/account/account-closure";
import { cancelClosureAction, requestClosureAction } from "./actions";

export const metadata: Metadata = { title: "Fermer mon compte" };

const fr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : null;
const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

/** Fermeture du compte par le propriétaire (AUTONOMIE-004) : archive, nom retapé, effacement 30 jours plus tard (annulable). */
export default async function CloseAccountPage() {
  const s = await requirePage();
  const owner = s.ctx.role === "owner" && s.ctx.establishmentIds === null;
  if (!owner || s.org.isTest) {
    return (
      <>
        <PageHeader eyebrow="Administration" title="Fermer mon compte" />
        <Alert
          tone="warning"
          title={
            s.org.isTest
              ? "Compte de test interne : il ne se ferme pas."
              : "Seul le propriétaire du compte peut le fermer."
          }
        />
        <p className="mt-4 text-sm">
          <Link
            href={hasPermission(s.ctx, "audit.view") ? "/administration/journal" : "/"}
            className="inline-flex min-h-6 items-center underline pointer-coarse:min-h-11"
          >
            Retour
          </Link>
        </p>
      </>
    );
  }
  if (s.org.closureRequestedAt) {
    return (
      <>
        <PageHeader eyebrow="Administration" title="Fermer mon compte" />
        <Card data-closure-pending>
          <CardTitle>Fermeture prévue le {day(closureDate(s.org.closureRequestedAt))}</CardTitle>
          <p className="mb-3 text-sm text-muted">
            Tout fonctionne jusque-là. Ensuite, toutes les données sont effacées.
          </p>
          <div className="space-y-4">
            <ArchiveStep archivedAt={fr(await recentExportAt(s.org.id))} />
            <ActionForm action={cancelClosureAction} submit="Annuler la fermeture" pending="Annulation…" />
          </div>
        </Card>
      </>
    );
  }
  const archivedAt = await recentExportAt(s.org.id);
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Fermer mon compte"
        description={`Votre compte reste ouvert ${CLOSURE_DAYS} jours, puis tout est effacé. Vous pouvez annuler d'ici là.`}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-archive-card>
          <CardTitle>1. Gardez une archive</CardTitle>
          <ArchiveStep archivedAt={fr(archivedAt)} />
        </Card>
        <Card data-closure-confirm>
          <CardTitle>2. Confirmer</CardTitle>
          {archivedAt ? (
            <ActionForm
              action={requestClosureAction}
              submit={`Fermer dans ${CLOSURE_DAYS} jours`}
              pending="Enregistrement…"
              buttonClass="inline-flex h-10 items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-50"
              confirm={`Fermer le compte « ${s.org.name} » ? Toutes les données seront effacées dans ${CLOSURE_DAYS} jours.`}
            >
              <div>
                <Label htmlFor="close-name" required>
                  Retapez le nom du compte : « {s.org.name} »
                </Label>
                <Input id="close-name" name="confirmName" autoComplete="off" spellCheck={false} required />
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted" data-archive-needed>
              Téléchargez d&apos;abord l&apos;archive (étape 1).
            </p>
          )}
        </Card>
      </div>
      <p className="mt-4 text-sm">
        <Link
          href={hasPermission(s.ctx, "audit.view") ? "/administration/journal" : "/"}
          className="inline-flex min-h-6 items-center underline pointer-coarse:min-h-11"
        >
          Retour
        </Link>
      </p>
    </>
  );
}
