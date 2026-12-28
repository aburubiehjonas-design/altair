"use client";
import { PhoneTable } from "@/components/ui/phone-table";
import { useState } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import { Alert, Badge } from "@/components/ui/primitives";
import { formatUnitPrice } from "@/lib/finance/format";
import { cn } from "@/components/ui/cn";
import type { CatalogueImportResult, CataloguePreview } from "@/lib/services/purchasing/supplier-import";

const eur = (v: string | null) => (v === null || /^0+(\.0+)?$/.test(v) ? "—" : formatUnitPrice(v));

const DAY_SHORT = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];

type Supplier = CataloguePreview["suppliers"][number];

export function CatalogueDone({
  result: r,
  logos,
}: {
  result: CatalogueImportResult;
  logos: { candidates: number; found: number };
}) {
  return (
    <div className="space-y-4" data-catalogue-done>
      <Alert tone="success" title="Import terminé">
        {r.suppliersCreated} fournisseur{r.suppliersCreated > 1 ? "s" : ""} créé{r.suppliersCreated > 1 ? "s" : ""}
        {r.suppliersRestored ? `, ${r.suppliersRestored} réactivé${r.suppliersRestored > 1 ? "s" : ""}` : ""}
        {r.suppliersCompleted ? `, ${r.suppliersCompleted} complété${r.suppliersCompleted > 1 ? "s" : ""}` : ""},{" "}
        {r.productsCreated} produit{r.productsCreated > 1 ? "s" : ""} créé{r.productsCreated > 1 ? "s" : ""}
        {r.productsRepaired
          ? `, ${r.productsRepaired} unité${r.productsRepaired > 1 ? "s" : ""} corrigée${r.productsRepaired > 1 ? "s" : ""}`
          : ""}{" "}
        et {r.offers} prix enregistré{r.offers > 1 ? "s" : ""}
        {r.offersRemoved
          ? ` ; ${r.offersRemoved} ancien${r.offersRemoved > 1 ? "s" : ""} prix remplacé${r.offersRemoved > 1 ? "s" : ""}`
          : ""}
        . Logos trouvés sur le site des fournisseurs : {logos.found} sur {logos.candidates}.
        {r.skipped.length ? ` Non importés : ${r.skipped.join(", ")}.` : ""}
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/fournisseurs"
          className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white"
        >
          Voir mes fournisseurs
        </Link>
        <LienIci
          href="/achats/catalogue"
          className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold"
        >
          Commander
        </LienIci>
      </div>
    </div>
  );
}

/** Zone de dépôt : plusieurs fichiers à la fois, à la souris ou au doigt. */
export function CatalogueDrop({ onFiles }: { onFiles: (files: FileList | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      htmlFor="cat-files"
      data-catalogue-drop
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(e.dataTransfer.files);
      }}
      className={cn(
        "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center text-sm transition-colors",
        over ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong",
      )}
    >
      <Upload className="h-8 w-8 text-muted" aria-hidden />
      <span className="font-semibold">
        Déposez ici vos exports : fournisseurs, articles (ou références et produits), planning fournisseurs
      </span>
      <span className="text-xs text-muted">
        Excel (.xlsx) ou CSV · jusqu&apos;à cinq fichiers ensemble · ou touchez pour les choisir
      </span>
      <input
        id="cat-files"
        type="file"
        multiple
        accept=".xlsx,.csv,.txt"
        className="sr-only"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </label>
  );
}

export function FileChips({ files, onRemove }: { files: File[]; onRemove: (file: File) => void }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((f) => (
        <li
          key={f.name}
          className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs"
        >
          <FileSpreadsheet className="h-4 w-4 text-accent" aria-hidden />
          {f.name}
          <button
            type="button"
            aria-label={`Retirer ${f.name}`}
            onClick={() => onRemove(f)}
            className="text-muted hover:text-danger"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Tout cocher / Tout décocher (Jonas, 13/12/2026). */
export function CheckAll({ onCheck }: { onCheck: (all: boolean) => void }) {
  return (
    <div className="flex gap-2" data-catalogue-check-all>
      <button
        type="button"
        onClick={() => onCheck(true)}
        className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
      >
        Tout cocher
      </button>
      <button
        type="button"
        onClick={() => onCheck(false)}
        className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
        data-catalogue-uncheck-all
      >
        Tout décocher
      </button>
    </div>
  );
}

/** Fournisseurs lus, une case à cocher chacun. */
export function CatalogueTable({
  suppliers,
  skip,
  onToggle,
}: {
  suppliers: Supplier[];
  skip: ReadonlySet<string>;
  onToggle: (key: string, checked: boolean) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface px-3 lg:px-0">
      <PhoneTable className="w-full text-sm" roomy>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="w-10 px-3 py-2">
              <span className="sr-only">Importer</span>
            </th>
            <th className="px-3 py-2">Fournisseur</th>
            <th className="px-3 py-2">Reçoit les bons</th>
            <th className="px-3 py-2">Commande et livraison</th>
            <th className="px-3 py-2 text-right">Minimum</th>
            <th className="px-3 py-2 text-right">Frais</th>
            <th className="px-3 py-2 text-right">Articles</th>
          </tr>
        </thead>
        <tbody>
          {suppliers.map((s) => (
            <tr key={s.key} className="border-b border-border last:border-b-0" data-catalogue-row>
              <td className="px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Importer ${s.name}`}
                  checked={!skip.has(s.key)}
                  onChange={(e) => onToggle(s.key, e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </td>
              <td className="px-3 py-2">
                <span className="font-medium">{s.name}</span>
                {s.family && <span className="ml-2 text-xs text-muted">{s.family}</span>}
                {s.existingId && (
                  <Badge tone="neutral" className="ml-2">
                    {s.archived ? "Archivé, sera réactivé" : "Déjà présent"}
                  </Badge>
                )}
              </td>
              <td className="px-3 py-2 text-xs text-muted">
                {s.orderEmails.length ? s.orderEmails.join(", ") : <span className="text-warning">aucune adresse</span>}
              </td>
              <td className="px-3 py-2 text-xs" data-catalogue-planning>
                <Planning planning={s.planning} />
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {s.minOrderHt ? eur(s.minOrderHt) : (s.minimumText ?? eur(null))}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{eur(s.deliveryFeeHt)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{s.articles}</td>
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </div>
  );
}

function Planning({ planning }: { planning: Supplier["planning"] }) {
  return (
    <>
      {planning ? (
        <>
          <span className="font-medium">
            {planning.leadTimeDays === 0
              ? "Jour même"
              : planning.leadTimeDays !== null
                ? `J+${planning.leadTimeDays}`
                : ""}
            {planning.orderCutoff
              ? `${planning.leadTimeDays === null ? "" : " · "}avant ${planning.orderCutoff.replace(":", " h ").replace(/ h 00$/, " h")}`
              : ""}
          </span>
          {planning.deliveryDays.length > 0 && (
            <span className="block text-muted">
              Livre {planning.deliveryDays.map((d) => DAY_SHORT[d - 1]).join(", ")}
            </span>
          )}
          {planning.orderNote && <span className="block text-danger">{planning.orderNote}</span>}
        </>
      ) : (
        <span className="text-muted">-</span>
      )}
    </>
  );
}

export function ReplaceOffers({ replace, setReplace }: { replace: boolean; setReplace: (on: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm" data-catalogue-replace>
      <input
        type="checkbox"
        checked={replace}
        onChange={(e) => setReplace(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
      />
      <span>
        Remplacer l&apos;ancienne mercuriale de ces fournisseurs
        <span className="block text-xs text-muted">
          Les prix absents des nouveaux fichiers sont retirés de Commandes ; l&apos;historique reste intact.
        </span>
      </span>
    </label>
  );
}
