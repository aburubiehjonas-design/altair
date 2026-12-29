"use client";
import { FICHIER_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";
import { useState, useTransition } from "react";
import { Download } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { orderPdfBrowserLink } from "./pdf-actions";

/**
 * « Télécharger le bon de commande » (v0.441) : enregistre le PDF sous « BC-…-Fournisseur-date.pdf ».
 * Navigateur (ordinateur, tablette, téléphone) : téléchargement direct dans la même page.
 * Application des stores : sa vue web ne sait pas enregistrer un fichier, le bon s'ouvre dans le navigateur du téléphone.
 */
export function OrderPdfButton({ orderId, fileName }: { orderId: string; fileName: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const href = `/achats/commandes/${orderId}/pdf?dl=1`;
  return (
    <span className="inline-flex flex-col items-start">
      <a
        href={href}
        download={fileName}
        data-order-pdf
        aria-busy={pending || undefined}
        className={buttonClass("secondary", "sm")}
        onClick={(e) => {
          if (!/\bAltairApp\//.test(navigator.userAgent)) return;
          e.preventDefault();
          setError(null);
          start(async () => {
            const r = await orderPdfBrowserLink(orderId).catch((e: unknown) => ({
              error: selonPanne(e, FICHIER_COUPURE),
            }));
            if ("url" in r) window.location.href = r.url;
            else setError(r.error);
          });
        }}
      >
        <Download className="h-4 w-4" /> {pending ? "Préparation…" : "Télécharger le bon de commande"}
      </a>
      {error && (
        <span role="alert" className="mt-1 text-xs text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
