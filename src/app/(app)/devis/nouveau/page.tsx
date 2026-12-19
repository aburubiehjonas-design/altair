import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getCustomer } from "@/lib/services/reservations/customers";
import { getLead } from "@/lib/services/marketing/commercial";
import { getSetMenu } from "@/lib/services/purchasing/set-menus";
import { quoteLinesFor } from "@/lib/set-menus/rules";
import { DEFAULT_TERMS } from "@/lib/quotes/rules";
import { formatPhone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { QuoteForm } from "../quote-form";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Nouveau devis" };

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const valid = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  // Devis depuis une fiche client : coordonnées préremplies.
  const c =
    typeof sp.client === "string" && hasPermission(s.ctx, "customers.view")
      ? await getCustomer(s.ctx, sp.client, today)
          .then((g) => g.customer)
          .catch(logged("devis/nouveau", null))
      : null;
  const known = c && !c.anonymizedAt ? c : null;
  // Devis depuis une demande commerciale : objet, date, convives et contact repris de la demande.
  const lead =
    typeof sp.lead === "string"
      ? await getLead(s.ctx, sp.lead, today)
          .then((g) => g.lead)
          .catch(logged("devis/nouveau", null))
      : null;
  const from = lead && scope.establishments.some((e) => e.id === lead.establishmentId) ? lead : null;
  // Menu prédéfini choisi : ses lignes deviennent celles du devis (quantité = personnes de la demande).
  const menu =
    typeof sp.menu === "string" ? await getSetMenu(s.ctx, sp.menu).catch(logged("devis/nouveau", null)) : null;
  const menuLines =
    menu && (!from || menu.establishmentId === from.establishmentId)
      ? quoteLinesFor(menu, from?.guests ?? null, menu.description)
      : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Nouveau devis"
        description="Prix TTC : la TVA est ventilée automatiquement par taux. Le devis reste un brouillon tant que vous ne l'envoyez pas."
      />
      <QuoteForm
        id={null}
        establishments={scope.establishments}
        leadId={from?.id ?? null}
        initial={
          from
            ? {
                establishmentId: from.establishmentId,
                title: from.title,
                eventKind: from.eventKind ?? "privatisation",
                eventDate: from.eventDate ?? "",
                eventTime: "",
                guests: from.guests ? String(from.guests) : "",
                customerId: from.customerId ?? "",
                clientName: from.contactName,
                clientCompany: from.company ?? "",
                clientEmail: from.email ?? "",
                clientPhone: formatPhone(from.phone),
                clientAddress: "",
                validUntil: valid,
                depositPercent: "30",
                notes: "",
                terms: DEFAULT_TERMS,
                lines: menuLines ?? [
                  {
                    label: "Menu",
                    description: "Entrée, plat, dessert",
                    quantity: from.guests ? String(from.guests) : "1",
                    unitPriceTtc: "",
                    vatRate: "10",
                  },
                ],
              }
            : {
                establishmentId: menuLines && menu ? menu.establishmentId : est.id,
                title: menu ? menu.name : "",
                eventKind: "privatisation",
                eventDate: "",
                eventTime: "",
                guests: "",
                customerId: known?.id ?? "",
                clientName: known ? [known.firstName, known.lastName].filter(Boolean).join(" ") : "",
                clientCompany: "",
                clientEmail: known?.email ?? "",
                clientPhone: known ? formatPhone(known.phone) : "",
                clientAddress: "",
                validUntil: valid,
                depositPercent: "30",
                notes: "",
                terms: DEFAULT_TERMS,
                lines: menuLines ?? [
                  {
                    label: "Menu",
                    description: "Entrée, plat, dessert",
                    quantity: "1",
                    unitPriceTtc: "",
                    vatRate: "10",
                  },
                ],
              }
        }
      />
    </>
  );
}
