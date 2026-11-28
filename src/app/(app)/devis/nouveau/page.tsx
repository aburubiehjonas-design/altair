import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getCustomer } from "@/lib/services/customers";
import { DEFAULT_TERMS } from "@/lib/quotes/rules";
import { formatPhone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { QuoteForm } from "../quote-form";

export const metadata: Metadata = { title: "Nouveau devis" };

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("quotes.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const valid = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  // Devis depuis une fiche client : coordonnées préremplies.
  const c = typeof sp.client === "string" && hasPermission(s.ctx.role, "customers.view") ? await getCustomer(s.ctx, sp.client, today).then((g) => g.customer).catch(() => null) : null;
  const known = c && !c.anonymizedAt ? c : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Commercial" title="Nouveau devis" description="Prix TTC : la TVA est ventilée automatiquement par taux. Le devis reste un brouillon tant que vous ne l'envoyez pas." />
      <QuoteForm id={null} establishments={scope.establishments} initial={{
        establishmentId: est.id, title: "", eventKind: "privatisation", eventDate: "", eventTime: "", guests: "", customerId: known?.id ?? "",
        clientName: known ? [known.firstName, known.lastName].filter(Boolean).join(" ") : "", clientCompany: "", clientEmail: known?.email ?? "", clientPhone: known ? formatPhone(known.phone) : "", clientAddress: "",
        validUntil: valid, depositPercent: "30", notes: "", terms: DEFAULT_TERMS, lines: [{ label: "Menu", description: "Entrée, plat, dessert", quantity: "1", unitPriceTtc: "", vatRate: "10" }],
      }} />
    </>
  );
}
