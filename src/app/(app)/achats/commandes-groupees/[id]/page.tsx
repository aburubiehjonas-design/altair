import { deNom } from "@/lib/format/lieu";
import { closedDeliveryDays } from "@/lib/services/purchasing/orders-lecture";
import { MailLink } from "@/components/purchasing/mail-link";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import { GROUP_STATUS, groupTone, getOrderGroup, groupEmailText } from "@/lib/services/purchasing/order-groups";
import { listEstablishments } from "@/lib/services/account/structure";
import { Alert, Badge, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { francoAmount } from "@/lib/purchasing/franco";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { pluriel } from "@/lib/format/pluriel";
import { DateForm, DraftButtons, OrdersCard, ProductsCard, ToTransmit, day } from "./parties";

export const metadata: Metadata = { title: "Commande groupée" };
export default async function OrderGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  let loaded: Awaited<ReturnType<typeof getOrderGroup>> | typeof OTHER;
  try {
    loaded = await unlessOtherEstablishment(getOrderGroup(s.ctx, id));
  } catch (e) {
    if (e instanceof OrderError) notFound();
    throw e;
  }
  // Groupe qui touche un établissement hors du compte du gérant : page expliquée, plus d'erreur technique (ACH100-07).
  if (loaded === OTHER)
    return (
      <OtherEstablishment what="commande groupée" back="/achats/commandes-groupees" backLabel="Commandes groupées" />
    );
  const d = loaded;
  const { group: g, status, unpriced, supplier, orders, items } = d;
  const manage = hasPermission(s.ctx, "purchases.manage");
  const draft = g.status === "draft";
  // Même destinataire que les bons simples : la boîte « commandes » du fournisseur, sinon l'e-mail de sa fiche.
  const boxes = orderMailboxes(supplier);
  // Rien à transmettre quand tous les bons sont reçus ou annulés.
  const toSend = g.status === "sent" && orders.some(({ order: o }) => o.status === "sent" || o.status === "confirmed");
  const waiting = orders.some(({ order: o }) => o.status === "sent");
  const partly = orders.some(({ order: o }) => o.status === "received");
  const mail =
    toSend && boxes.length
      ? groupEmailText(partly ? await getOrderGroup(s.ctx, id, undefined, { awaited: true }) : d, s.org.name)
      : null;
  const mailto = mail && { to: boxes, ...mail };
  // Congés ou travaux notés : personne pour recevoir dans ces restaurants (C03-311).
  // Aussi une fois envoyée, tant que la livraison est attendue : la date peut encore changer (C12-262).
  const closed: { name: string; date: string }[] = [];
  for (const { order: o, establishment: e } of orders)
    if (["draft", "sent", "confirmed"].includes(o.status))
      if ((await closedDeliveryDays(s.ctx, e.id, todayParis())).includes(o.expectedDate))
        closed.push({ name: e.name, date: o.expectedDate });
  // Envoi arrêté en route : la date ne change plus, et ce qui est parti est dû par le fournisseur (C12-261).
  const gone = draft ? orders.filter(({ order: o }) => o.status !== "draft").length : 0;
  const others =
    manage && draft
      ? (await listEstablishments(s.ctx))
          .map((x) => x.e)
          .filter((e) => !orders.some((o) => o.establishment.id === e.id))
      : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats · commande groupée"
        title={`${g.number ?? "Commande groupée (brouillon)"} · ${supplier.name}`}
        meta={`${pluriel(orders.length, "établissement")} · livraison le ${day(g.expectedDate)}${g.comment ? ` · ${g.comment}` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={groupTone(status)}>{GROUP_STATUS[status]}</Badge>
            {mailto && <MailLink mail={mailto} label="E-mail au fournisseur" />}
            <LienIci href="/achats/commandes-groupees" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Commandes groupées
            </LienIci>
          </div>
        }
      />
      {toSend && waiting && <ToTransmit d={d} mailto={mailto} manage={manage} />}
      {closed.length > 0 && (
        <div className="mb-4" data-closed-delivery>
          <Alert
            tone="warning"
            title={`${closed.length > 1 ? "Restaurants notés fermés" : "Restaurant noté fermé"} le jour de la livraison : ${closed.map((c) => `${c.name} le ${day(c.date)}`).join(", ")}.${manage ? ` ${draft ? "Changez la date" : "Demandez un autre jour au fournisseur"}, ou prévoyez quelqu'un pour recevoir la livraison.` : ""}`}
          />
        </div>
      )}
      {gone > 0 && (
        <div className="mb-4" data-group-interrupted>
          <Alert
            tone="warning"
            title={`Envoi interrompu : ${pluriel(gone, "bon est déjà validé", "bons sont déjà validés")}, les autres sont encore des brouillons.${manage ? " Validez pour terminer, ou annulez le reste." : ""}`}
          />
        </div>
      )}
      {manage && ((draft && !gone) || toSend) && <DateForm g={g} draft={draft} />}
      {manage && unpriced.length > 0 && (
        <div className="mb-4" data-group-unpriced>
          <Alert
            tone="warning"
            title={`${pluriel(unpriced.length, "produit")} à 0 € : ${unpriced.slice(0, 5).join(", ")}${unpriced.length > 5 ? ` et ${pluriel(unpriced.length - 5, "autre")}` : ""}. Saisissez ${unpriced.length > 1 ? "leur prix" : "son prix"} avec « Compléter » avant de valider.`}
          />
        </div>
      )}

      {d.franco && !d.franco.ok && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Minimum ${deNom(supplier.name)} non atteint : ${francoAmount(d.franco.franco.unit, d.franco.franco.min)} pour l'ensemble des établissements, encore ${francoAmount(d.franco.franco.unit, d.franco.missing)}.`}
          />
        </div>
      )}

      <OrdersCard d={d} manage={manage} others={others} />

      <ProductsCard d={d} manage={manage} />

      {manage && draft && <DraftButtons id={g.id} filled={items.length > 0} gone={gone} />}
      <p className="mt-4 text-xs text-muted">
        ALTAIR n&apos;envoie rien au fournisseur : après validation, l&apos;e-mail prérempli réunit les listes et
        adresses de chaque établissement. Chaque établissement réceptionne et reçoit sa facture séparément.
      </p>
    </>
  );
}
