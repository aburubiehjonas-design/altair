import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getCustomer } from "@/lib/services/reservations/customers";
import { formatPhone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { createLeadAction } from "../actions";
import { LeadFields } from "../ui";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Nouvelle demande" };

export default async function NewLeadPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const c =
    typeof sp.client === "string" && hasPermission(s.ctx, "customers.view")
      ? await getCustomer(s.ctx, sp.client, todayParis())
          .then((g) => g.customer)
          .catch(logged("commercial/nouveau", null))
      : null;
  const known = c && !c.anonymizedAt ? c : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Nouvelle demande"
        description="Un groupe, une privatisation, un séminaire ou un traiteur : notez la demande dès le premier appel, puis suivez-la jusqu'au devis accepté."
      />
      <Card className="max-w-3xl">
        <ActionForm
          action={createLeadAction}
          submit="Enregistrer la demande"
          buttonClass="inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10"
        >
          <LeadFields
            establishments={scope.establishments}
            v={{
              establishmentId: est.id,
              title: "",
              eventKind: null,
              eventDate: null,
              guests: null,
              budgetTtc: null,
              contactName: known ? [known.firstName, known.lastName].filter(Boolean).join(" ") : "",
              company: null,
              email: known?.email ?? null,
              phone: known ? formatPhone(known.phone) : null,
              source: null,
              nextActionOn: null,
              nextAction: null,
              notes: null,
              customerId: known?.id ?? null,
            }}
          />
        </ActionForm>
      </Card>
    </>
  );
}
