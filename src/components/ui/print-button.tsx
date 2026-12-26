"use client";
import { type ReactNode, useSyncExternalStore } from "react";
import { Printer } from "lucide-react";
import { Button, buttonClass } from "./primitives";

const never = () => () => {};
const inApp = () => /\bAltairApp\//.test(navigator.userAgent);

/**
 * Imprimer la page. Dans une application des stores, la commande d'impression du navigateur n'existe pas : le bouton ne
 * faisait rien, sans un mot (tour 107 de l'appli Commande). `pdf` : le même document en PDF, ouvert par le téléphone, qui
 * sait l'imprimer, l'enregistrer et l'envoyer. `app` : un autre bouton à la place. Sans l'un ni l'autre, rien dans l'appli.
 */
export function PrintButton({ label = "Imprimer / PDF", pdf, app }: { label?: string; pdf?: string; app?: ReactNode }) {
  const native = useSyncExternalStore(never, inApp, () => false);
  const text = (
    <>
      <Printer className="h-4 w-4" /> {label}
    </>
  );
  if (native && app) return app;
  if (native)
    return pdf ? (
      <a href={pdf} className={`${buttonClass("secondary", "sm")} print:hidden`} data-print-pdf>
        {text}
      </a>
    ) : null;
  return (
    <Button type="button" variant="secondary" size="sm" onClick={() => window.print()} className="print:hidden">
      {text}
    </Button>
  );
}
