"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { VoletKeyboard } from "@/components/ui/dialog-keyboard";
import { buttonClass } from "@/components/ui/primitives";

type Scope = "tout" | "fournisseur" | "famille";

function Choice<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map(([v, label]) => (
        <label
          key={v}
          className={cn(
            "cursor-pointer rounded-full border px-3 py-1.5 text-meta font-semibold",
            value === v ? "border-accent bg-accent text-white" : "border-border bg-surface hover:bg-surface-2",
          )}
        >
          <input
            type="radio"
            name={name}
            value={v}
            checked={value === v}
            onChange={() => onChange(v)}
            className="sr-only"
          />
          {label}
        </label>
      ))}
    </div>
  );
}

/**
 * Bouton « Exporter » des mercuriales (v0.351) : un petit panneau Quoi × Détail × Format, prérempli avec les filtres de la page.
 * Le formulaire ouvre `/achats/mercuriales/export` (GET) qui renvoie le fichier.
 */
export function MercurialeExport({
  suppliers,
  families,
  supplierId,
  family,
  view,
  q,
}: {
  suppliers: { id: string; name: string }[];
  families: string[];
  supplierId?: string | null;
  family?: string | null;
  view: "produits" | "references";
  q?: string | null;
}) {
  const [scope, setScope] = useState<Scope>(supplierId ? "fournisseur" : family ? "famille" : "tout");
  const [detail, setDetail] = useState<"references" | "produits">(view);
  const [format, setFormat] = useState<"xlsx" | "csv" | "pdf">("xlsx");
  const sel = "mt-2 h-10 w-full rounded-xl border border-border bg-surface px-3 text-meta";
  return (
    <details className="relative" data-mercuriale-export>
      <summary className={buttonClass("secondary", "sm") + " h-10 cursor-pointer list-none gap-1.5"}>
        <Download className="h-4 w-4" aria-hidden />
        Exporter
      </summary>
      <div
        className="fixed inset-x-4 top-[15vh] z-50 mx-auto max-h-[80dvh] max-w-sm overflow-y-auto rounded-2xl border border-border bg-surface p-4 text-left shadow-float"
        role="dialog"
        aria-label="Exporter"
      >
        <VoletKeyboard />
        <form method="get" action="/achats/mercuriales/export" className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-base font-semibold">Exporter</p>
            <button
              type="button"
              aria-label="Fermer"
              onClick={(e) => {
                (e.currentTarget.closest("details") as HTMLDetailsElement).open = false;
              }}
              className="text-xl leading-none text-muted hover:text-fg"
            >
              ×
            </button>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted">Quoi</p>
            <Choice
              name="quoi"
              value={scope}
              onChange={setScope}
              options={[
                ["tout", "Tout"],
                ...(suppliers.length ? [["fournisseur", "Un fournisseur"] as [Scope, string]] : []),
                ...(families.length ? [["famille", "Une catégorie"] as [Scope, string]] : []),
              ]}
            />
            {scope === "fournisseur" && (
              <select
                name="fournisseur"
                defaultValue={supplierId ?? suppliers[0]?.id}
                className={sel}
                aria-label="Fournisseur"
                required
              >
                {suppliers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
            {scope === "famille" && (
              <select
                name="famille"
                defaultValue={family ?? families[0]}
                className={sel}
                aria-label="Catégorie"
                required
              >
                {families.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted">Détail</p>
            <Choice
              name="detail"
              value={detail}
              onChange={setDetail}
              options={[
                ["references", "Toutes les références"],
                ["produits", "Meilleur prix par produit"],
              ]}
            />
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted">Format</p>
            <Choice
              name="format"
              value={format}
              onChange={setFormat}
              options={[
                ["xlsx", "Excel"],
                ["csv", "CSV"],
                ["pdf", "PDF"],
              ]}
            />
          </div>
          {q && <input type="hidden" name="q" value={q} />}
          <button type="submit" className={buttonClass("primary", "sm") + " h-10 w-full justify-center"}>
            Télécharger
          </button>
          {q && <p className="text-xs text-muted">Recherche « {q} » appliquée.</p>}
        </form>
      </div>
    </details>
  );
}
