import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { clientDeletionPreview } from "@/lib/services/platform/platform-admin";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label } from "@/components/ui/primitives";
import { deleteClientAction } from "../../actions";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Supprimer un client · Administration ALTAIR");
export const dynamic = "force-dynamic";

/** Suppression définitive d'un client : nom retapé, tout est effacé (le journal d'audit reste). */
export default async function DeleteClientPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const { client: c, blocker } = await clientDeletionPreview(s.user.id, id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  return (
    <div className="mx-auto max-w-lg">
      <Link
        href={`/plateforme/${c.id}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {c.name}
      </Link>
      <Card>
        <h1 className="mb-4 text-xl font-bold text-fg">Supprimer « {c.name} »</h1>
        {blocker ? (
          <Alert tone="warning" title={blocker} />
        ) : (
          <>
            <Alert tone="danger" title="Définitif">
              {pluriel(c.companies.length, "société")}, {pluriel(c.establishments.length, "établissement")},{" "}
              {pluriel(c.members.length, "compte")} et toutes leurs données.
            </Alert>
            <ActionForm
              action={deleteClientAction}
              hidden={{ organizationId: c.id }}
              submit="Supprimer définitivement"
              pending="Suppression…"
              className="mt-5"
              buttonClass="inline-flex h-10 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              <Label htmlFor="pf-confirm">Retapez le nom</Label>
              <Input id="pf-confirm" name="confirmName" required autoComplete="off" placeholder={c.name} />
            </ActionForm>
          </>
        )}
      </Card>
    </div>
  );
}
