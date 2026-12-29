import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { logged } from "@/lib/fallback";
import { invoiceDetail } from "@/lib/services/finance/invoice-detail";
import { pennylaneCategories } from "@/lib/services/finance/pennylane-lists";
import { ownKey } from "@/lib/web/params";
import { InvoiceEditCard, InvoiceFileCard, InvoiceOrderCard, InvoiceSummaryCard } from "./facture-cartes";
import { btn, day, eur } from "./facture-commun";
import { InvoiceAccountingCard, InvoiceBankCard } from "./facture-comptabilite";

export const metadata: Metadata = { title: "Facture" };

/** Résultat d'un geste (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL: Record<string, { ok: boolean; text: string }> = {
  deposee: { ok: true, text: "Facture déposée dans Pennylane." },
  deposee_non_reliee: {
    ok: false,
    text: "Facture déposée dans Pennylane, mais pas encore reliée au paiement : reliez-la depuis Finance › Trésorerie › Opérations.",
  },
  modifiee: { ok: true, text: "Facture modifiée dans Pennylane." },
  payee: { ok: true, text: "Facture marquée payée dans Pennylane." },
  a_payer: { ok: true, text: "Facture remise à payer dans Pennylane." },
  rapprochee: { ok: true, text: "Paiement rapproché dans Pennylane." },
  defait: { ok: true, text: "Rapprochement défait dans Pennylane." },
  categorie: { ok: true, text: "Catégorie enregistrée dans Pennylane." },
  validee: { ok: true, text: "Comptabilité validée dans Pennylane." },
  commande_reliee: { ok: true, text: "Commande envoyée et reliée à la facture dans Pennylane." },
  deja_reliee: { ok: false, text: "Cette commande est déjà reliée dans Pennylane." },
  deja_envoyee: { ok: false, text: "Cette commande vient déjà d'être envoyée à Pennylane : rien n'a été renvoyé." },
  interrompu: {
    ok: false,
    text: "L'envoi précédent a été coupé : la commande est peut-être déjà chez Pennylane. Vérifiez là-bas avant de recommencer demain.",
  },
  tva: { ok: false, text: "Un produit de la commande n'a pas de TVA : choisissez-la dans le produit, puis réessayez." },
  adresse: {
    ok: false,
    text: "Adresse de l'établissement incomplète : complétez-la dans Réglages › Mes restaurants, puis réessayez.",
  },
  droit: {
    ok: false,
    text: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  },
  refusee: { ok: false, text: "Pennylane refuse ce changement pour cette facture." },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
  non_confirme: { ok: false, text: "Geste non confirmé : rien n'a été changé dans Pennylane." },
  ventilee: {
    ok: false,
    text: "Facture ventilée par le comptable sur plusieurs catégories : confirmez pour la ranger sur une seule.",
  },
};

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await invoiceDetail(s.ctx, id);
  if (!d) notFound();
  const r = d.record;
  const canWrite = hasPermission(s.ctx, "pennylane.write");
  const write = canWrite && !d.cancelled;
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey]! : null;
  const cats = write ? await pennylaneCategories(s.ctx, r.establishmentId).catch(logged("factures/[id]", null)) : null;

  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow="Finance › Factures"
        title={r.thirdParty ?? "Fournisseur inconnu"}
        meta={`${r.number ? `N° ${r.number} · ` : ""}${day(r.date)} · ${r.amount ? `${eur(r.amount)} TTC` : "montant : Donnée manquante"}`}
        actions={
          <LienIci href="/finance/factures" className={`${btn} inline-flex items-center gap-1.5`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Factures
          </LienIci>
        }
      />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      {d.cancelled && (
        <div className="mb-4">
          <Alert tone="warning" title="Facture annulée ou retirée dans Pennylane : elle ne compte plus à payer." />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <InvoiceFileCard d={d} />

        <div className="space-y-4">
          <InvoiceSummaryCard d={d} write={write} />
          <InvoiceOrderCard d={d} write={write} />
          <InvoiceBankCard d={d} write={write} canWrite={canWrite} />
          <InvoiceAccountingCard d={d} write={write} cats={cats} />
          {write && <InvoiceEditCard d={d} />}
        </div>
      </div>
    </>
  );
}
