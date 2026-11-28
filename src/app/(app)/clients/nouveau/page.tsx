import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/primitives";
import { createCustomerAction } from "../actions";
import { CustomerFields } from "../customer-fields";

export const metadata: Metadata = { title: "Nouveau client" };

export default async function NewCustomerPage() {
  await requirePage("customers.manage");
  return (
    <>
      <PageHeader eyebrow="ALTAIR Clientèle" title="Nouveau client" description="Les fiches se créent aussi toutes seules à chaque réservation avec un téléphone ou un e-mail." />
      <Card className="max-w-2xl">
        <ActionForm action={createCustomerAction} submit="Créer la fiche" buttonClass="inline-flex h-12 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white sm:w-auto lg:h-10">
          <CustomerFields />
        </ActionForm>
      </Card>
    </>
  );
}
