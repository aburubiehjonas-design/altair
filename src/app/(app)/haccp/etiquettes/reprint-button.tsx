"use client";
import { useState } from "react";
import { Printer } from "lucide-react";
import type { LabelFormat } from "@/lib/haccp/kitchen-labels";
import { directReprintAction } from "./actions";
import { launchPrint } from "./label-form";
import { readPrinter } from "./printer";

/** Réimpression : Brother en direct si cet appareil est réglé ainsi, sinon le PDF au format du rouleau. */
export function ReprintButton({
  ids,
  format,
  copies,
  label,
  className,
  quoi,
}: {
  ids: string[];
  format: LabelFormat;
  copies: number | null;
  label: string;
  className?: string;
  /** Produit réimprimé, lu par le lecteur d'écran quand le bouton est répété sur chaque ligne. */
  quoi?: string;
}) {
  const [busy, setBusy] = useState(false);
  const pdf = `/haccp/etiquettes/pdf?ids=${ids.join(",")}${copies ? `&copies=${copies}` : ""}`;
  return (
    <a
      href={pdf}
      target="_blank"
      rel="noopener"
      className={className}
      aria-label={quoi && !busy ? `${label} : ${quoi}` : undefined}
      aria-busy={busy || undefined}
      onClick={async (e) => {
        const p = readPrinter();
        if (p.mode !== "brother") return; // lien PDF normal
        e.preventDefault();
        setBusy(true);
        try {
          launchPrint(p, { pdf, direct: await directReprintAction(ids, copies), format });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Printer className="h-4 w-4" aria-hidden /> {busy ? "Impression…" : label}
    </a>
  );
}
