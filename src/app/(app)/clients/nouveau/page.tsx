import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/primitives";
import { customerTags } from "@/lib/services/reservations/customers";
import { createCustomerAction } from "../actions";
import { CustomerFields } from "../customer-fields";

export const metadata: Metadata = { title: "Nouveau client" };

export default async function NewCustomerPage() {
  const s = await requirePage("customers.manage");
  const known = (await customerTags(s.ctx)).map((t) => t.tag);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Clientèle"
        title="Nouveau client"
        description="Les fiches se créent aussi toutes seules à chaque réservation avec un téléphone ou un e-mail."
      />
      <Card className="max-w-2xl">
        <ActionForm
          action={createCustomerAction}
          submit="Créer la fiche"
          buttonClass="inline-flex h-12 w-full items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white sm:w-auto lg:h-10"
        >
          <CustomerFields knownTags={known} />
        </ActionForm>
      </Card>
    </>
  );
}
