"use client";

import { telHref } from "@/lib/contact";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";

import { AlertCircle, CheckCircle2, Phone } from "lucide-react";

import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";

import { Badge } from "@/components/ui/primitives";

import { type CartState } from "./actions";

import { dayLabel } from "./commun";
/** Pourquoi l'e-mail du bon n'est pas parti (AC-02) : jamais « Pas d'adresse e-mail » quand c'est la limite d'envoi. */
const MAIL_REASON: Record<string, string> = {
  sans_adresse: "Pas d'e-mail de commande sur sa fiche.",
  adresse_invalide: "Adresse e-mail invalide sur sa fiche.",
  sans_boite:
    "Aucune boîte d'envoi reliée. À relier sur le site ALTAIR : Réglages › Connexions, « Boîte Gmail d'envoi ».",
  limite_envoi: "Limite d'envoi d'e-mails du jour atteinte.",
  erreur: "L'e-mail n'a pas pu être préparé.",
  aucun: "Envoi par e-mail non demandé.",
};

/** Ce qui est parti, ce qui reste à transmettre et ce qui attend le franco. */
export function CartDone({ s, kept, addedMeanwhile }: { s: CartState; kept: string[]; addedMeanwhile: number }) {
  // Audit Achats AC-01 : une commande validée dont l'e-mail n'est pas parti n'est pas « envoyée » : le fournisseur ne l'a pas.
  const toTransmit = s.results.filter((r) => r.number && r.mail && !r.mail.emailed);
  const allGood = toTransmit.length === 0 && s.results.every((r) => !r.error);
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-cart-done>
      <div className="flex items-center gap-3">
        {allGood ? (
          <CheckCircle2 className="h-8 w-8 shrink-0 text-success" aria-hidden />
        ) : (
          <AlertCircle className="h-8 w-8 shrink-0 text-warning" aria-hidden />
        )}
        <h2 className="text-xl font-semibold">{s.message}</h2>
      </div>
      {toTransmit.length > 0 && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm" data-cart-transmit>
          {toTransmit.length > 1 ? "Ces fournisseurs n'ont" : "Ce fournisseur n'a"} pas reçu d&apos;e-mail : appelez-
          {toTransmit.length > 1 ? "les" : "le"} ou envoyez le bon vous-même.
        </p>
      )}
      {kept.length > 0 && (
        <p className="rounded-2xl border border-warning/30 bg-warning/10 p-3 text-sm" data-cart-kept>
          En attente du franco, toujours dans le panier : {kept.join(", ")}.
        </p>
      )}
      {addedMeanwhile > 0 && (
        <p className="rounded-2xl border border-warning/30 bg-warning/10 p-3 text-sm" data-cart-added>
          Pas encore {addedMeanwhile > 1 ? "commandés" : "commandé"} :{" "}
          {pluriel(addedMeanwhile, "produit ajouté", "produits ajoutés")} pendant l&apos;envoi, toujours dans le panier.
        </p>
      )}
      <ul className="space-y-2">
        {s.results.map((r) => (
          <li key={r.orderId}>
            <Link
              href={`/achats/commandes/${r.orderId}`}
              className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong"
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {r.supplierName}
                  {r.number ? (
                    <>
                      {" · "}
                      <span className="whitespace-nowrap">{r.number}</span>
                    </>
                  ) : r.pendingApproval ? (
                    ""
                  ) : (
                    " · brouillon"
                  )}
                </p>
                <p className="text-xs text-muted">
                  Livraison {dayLabel(r.expectedDate)} · {formatEUR(Money.of(r.totalHt))} HT
                </p>
              </div>
              {r.error ? (
                <Badge tone="danger">Restée en brouillon</Badge>
              ) : r.pendingApproval ? (
                <Badge tone="warning">À valider</Badge>
              ) : r.mail?.emailed ? (
                <Badge tone="success">E-mail en route</Badge>
              ) : r.number ? (
                <Badge tone="warning">À transmettre</Badge>
              ) : (
                <Badge tone="neutral">Brouillon</Badge>
              )}
            </Link>
            {r.error && (
              <p role="alert" className="mt-1 px-1 text-xs text-danger">
                {r.error}
              </p>
            )}
            {r.number && !r.mail?.emailed && (
              <div className="mt-2 flex flex-wrap items-center gap-2 px-1" data-cart-transmit-actions>
                <span className="text-xs text-muted">{MAIL_REASON[r.mail?.reason ?? "aucun"]}</span>
                {(r.mail?.reason === "sans_adresse" || r.mail?.reason === "adresse_invalide") && (
                  <Link
                    href={`/fournisseurs/${r.supplierId}`}
                    className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold"
                  >
                    Compléter sa fiche
                  </Link>
                )}
                {r.supplierPhone && (
                  <a
                    href={telHref(r.supplierPhone)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-btn bg-accent px-3 text-sm font-semibold text-white"
                  >
                    <Phone className="h-4 w-4" aria-hidden /> Appeler
                  </a>
                )}
                <a
                  href={`/achats/commandes/${r.orderId}/pdf?dl=1`}
                  className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold"
                >
                  Bon de commande
                </a>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <LienIci
          href="/achats/receptions"
          className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white"
        >
          Voir les réceptions
        </LienIci>
        <LienIci
          href="/achats/catalogue"
          className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold"
        >
          Nouvelle commande
        </LienIci>
      </div>
    </div>
  );
}
