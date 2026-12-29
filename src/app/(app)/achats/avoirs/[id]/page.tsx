import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { creditMailboxes } from "@/lib/purchasing/order-mailboxes";
import { MailLink } from "@/components/purchasing/mail-link";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CREDIT_STATUS_LABELS, type CreditStatus } from "@/lib/services/finance/credit-requests-commun";
import { claimsNotBilled } from "@/lib/services/finance/credit-requests-propositions";
import { creditRequestEmailText, getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { listCreditPhotos } from "@/lib/services/finance/credit-requests-photos";
import { Badge, PageHeader, buttonClass } from "@/components/ui/primitives";
import { creditTone } from "../ui";
import { AnswerOnTop } from "@/components/ui/answer-on-top";
import { HaccpReceptionAlert, RecalledReceptionAlert } from "@/components/purchasing/haccp-reception-alert";
import { day } from "./demande-commun";
import { MessagesDemande, NonFacture } from "./demande-messages";
import { PhotosDemande } from "./demande-photos";
import { ProduitsReclames } from "./demande-produits";
import { SuiviDemande } from "./demande-suivi";

export const metadata: Metadata = { title: "Demande d'avoir" };

export default async function CreditRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; haccp?: string; compte?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const central = isCentralPurchasing(s.user);
  const { id } = await params;
  const { ok, haccp, compte } = await searchParams;
  const loaded = await unlessOtherEstablishment(getCreditRequest(s.ctx, id));
  // Demande d'un autre établissement : page expliquée, plus d'erreur technique (ACH100-07).
  if (loaded === OTHER)
    return <OtherEstablishment what="demande d'avoir" back="/achats/avoirs" backLabel="Demandes d'avoir" />;
  const data = loaded;
  if (!data) notFound();
  const { req: r, supplier, remainingHt } = data;
  const status = r.status as CreditStatus;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  // Avoir partiel reçu (audit Achats du 20/12/2026, AV-01) : la demande reste ouverte tant que le reste n'est pas récupéré.
  const open = status === "open" || status === "sent" || status === "partial";
  const notBilled = canManage ? await claimsNotBilled(s.ctx, data) : null;
  const photos = await listCreditPhotos(s.ctx, id);
  const mail = creditRequestEmailText(data, s.org.name);
  // Mêmes adresses que l'envoi par ALTAIR : fournisseur connu par sa seule boîte « commandes », le bouton manquait (CMD-361).
  const boxes = creditMailboxes(supplier);
  const sendable = boxes.length > 0;
  const mailto = sendable ? { to: boxes, ...mail } : null;
  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR Achats"
        title={`Demande d'avoir ${r.number}`}
        meta={`${supplier.name} · ${data.establishmentName} · du ${day(r.requestDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={creditTone[status]}>{CREDIT_STATUS_LABELS[status]}</Badge>
            <Link href={`/achats/avoirs/${id}/imprimer`} className={buttonClass("secondary", "sm")}>
              Document imprimable
            </Link>
            {mailto && open && <MailLink mail={mailto} label="E-mail au fournisseur" />}
            <LienIci href="/achats/avoirs" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Demandes d&apos;avoir
            </LienIci>
          </div>
        }
      />
      <RecalledReceptionAlert ctx={s.ctx} orderId={r.purchaseOrderId} />
      {haccp === "erreur" && <HaccpReceptionAlert />}
      <AnswerOnTop answer={ok} />
      {notBilled && <NonFacture notBilled={notBilled} remainingHt={remainingHt} />}
      <MessagesDemande r={r} ok={ok} compte={compte} sendable={sendable} photos={photos} />
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <ProduitsReclames data={data} status={status} open={open} central={central} />
        <SuiviDemande
          id={id}
          data={data}
          status={status}
          open={open}
          sendable={sendable}
          canManage={canManage}
          canApprove={canApprove}
          central={central}
        />
        <PhotosDemande id={id} numero={r.number} photos={photos} modifiable={open && canManage} open={open} />
      </div>
    </>
  );
}
