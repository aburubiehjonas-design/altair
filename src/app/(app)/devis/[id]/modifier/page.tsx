import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { QuoteError, getQuote } from "@/lib/services/finance/quotes";
import { todayParis } from "@/lib/web/scope";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { QuoteForm } from "../../quote-form";
import { formatPhone } from "@/lib/contact";

export const metadata: Metadata = { title: "Modifier le devis" };

export default async function EditQuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.manage");
  const { id } = await params;
  const q = await getQuote(s.ctx, id, todayParis()).catch((e) => {
    if (e instanceof QuoteError) notFound();
    throw e;
  });
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const back = (
    <Link href={`/devis/${q.id}`} className="text-sm text-muted hover:text-fg">
      Retour au devis
    </Link>
  );
  if (q.status !== "brouillon")
    return (
      <>
        <PageHeader eyebrow="ALTAIR Commercial" title={`Devis ${q.number}`} actions={back} />
        <Alert tone="warning" title="Seul un brouillon se modifie : repassez d'abord le devis en brouillon." />
      </>
    );
  return (
    <>
      <PageHeader eyebrow="ALTAIR Commercial" title={`Modifier le devis ${q.number}`} actions={back} />
      <QuoteForm
        id={q.id}
        establishments={scope.establishments}
        initial={{
          establishmentId: q.establishmentId,
          title: q.title,
          eventKind: q.eventKind ?? "autre",
          eventDate: q.eventDate ?? "",
          eventTime: q.eventTime ?? "",
          guests: q.guests ? String(q.guests) : "",
          customerId: q.customerId ?? "",
          clientName: q.clientName,
          clientCompany: q.clientCompany ?? "",
          clientEmail: q.clientEmail ?? "",
          clientPhone: formatPhone(q.clientPhone),
          clientAddress: q.clientAddress ?? "",
          validUntil: q.validUntil,
          depositPercent: q.depositPercent ? String(Number(q.depositPercent)) : "",
          notes: q.notes ?? "",
          terms: q.terms ?? "",
          lines: q.lines.map((l) => ({
            label: l.label,
            description: l.description ?? "",
            quantity: l.quantity,
            unitPriceTtc: l.unitPriceTtc.replace(".", ","),
            vatRate: l.vatRate,
          })),
        }}
      />
    </>
  );
}
