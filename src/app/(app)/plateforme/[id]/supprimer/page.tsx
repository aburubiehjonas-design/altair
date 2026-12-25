import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { clientDeletionPreview } from "@/lib/services/platform/platform-admin";
import { AdminCodeField } from "../../admin-code-field";
import { dateFr } from "../../tabs";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label } from "@/components/ui/primitives";
import { deleteClientAction } from "../../actions";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Supprimer un client · Administration ALTAIR");
export const dynamic = "force-dynamic";

/**
 * Supprimer un client (audit admin AA-03, v0.602) : nom retapé + code à 6 chiffres. Le client est suspendu tout de suite et
 * tout est effacé 30 jours plus tard (annulable jusque-là depuis sa fiche) ; le journal d'audit reste.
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
  return (
    <div className="mx-auto max-w-lg">
      <Link
        href={`/plateforme/${c.id}`}
        className="mb-4 inline-flex min-h-6 items-center gap-1.5 text-sm text-muted hover:text-fg pointer-coarse:min-h-11"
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
            <Alert tone="danger" title={`Effacement définitif le ${dateFr(eraseOn)}`}>
              {pluriel(c.companies.length, "société")}, {pluriel(c.establishments.length, "établissement")},{" "}
              {pluriel(c.members.length, "compte")} et toutes leurs données. Dès maintenant, plus personne ne peut
              s&apos;y connecter ; jusqu&apos;au {dateFr(eraseOn)}, vous pouvez annuler depuis sa fiche. Aucun e-mail ne
              part : prévenez vous-même le propriétaire.
            </Alert>
            <ActionForm
              action={deleteClientAction}
              hidden={{ organizationId: c.id }}
              submit="Supprimer dans 30 jours"
              pending="Enregistrement…"
              className="mt-5"
              buttonClass="inline-flex h-10 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              <Label htmlFor="pf-confirm">Retapez le nom</Label>
              <Input id="pf-confirm" name="confirmName" required autoComplete="off" placeholder={c.name} />
              <AdminCodeField id="pf-code" className="mt-3 block" />
            </ActionForm>
          </>
        )}
      </Card>
    </div>
  );
}
