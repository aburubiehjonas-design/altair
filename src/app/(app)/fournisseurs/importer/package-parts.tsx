"use client";
import { PhoneTable } from "@/components/ui/phone-table";
import { useState } from "react";
import Link from "next/link";
import { Building2, Upload } from "lucide-react";
import { Alert, Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { PackageImportResult, PackagePreview } from "@/lib/services/purchasing/supplier-package";

const DAY_SHORT = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

type Supplier = PackagePreview["suppliers"][number];

export function PackageDone({ result: r }: { result: PackageImportResult }) {
  return (
    <div className="space-y-4" data-package-done>
      <Alert tone="success" title="Fournisseurs importés">
        {plural(r.suppliersCreated, "fournisseur créé", "fournisseurs créés")}
        {r.suppliersRestored ? `, ${plural(r.suppliersRestored, "fiche réactivée", "fiches réactivées")}` : ""}
        {r.suppliersCompleted ? `, ${plural(r.suppliersCompleted, "fiche complétée", "fiches complétées")}` : ""},{" "}
        {plural(r.logos, "logo")}, {plural(r.productsCreated, "produit créé", "produits créés")},{" "}
        {plural(r.offers, "prix", "prix")}
        {r.categories ? `, ${plural(r.categories, "catégorie")}` : ""} et{" "}
        {plural(r.customerRefs, "numéro client", "numéros client")}.
        {r.skipped.length ? ` Non repris : ${r.skipped.join(", ")}.` : ""}
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/fournisseurs"
          className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white"
        >
          Voir mes fournisseurs
        </Link>
        <Link
          href="/fournisseurs?vue=planning"
          className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold"
        >
          Le planning
        </Link>
      </div>
    </div>
  );
}

/** Zone de dépôt du fichier exporté par l'autre restaurant. */
export function PackageDrop({ onFile }: { onFile: (file: File | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      htmlFor="pkg-file"
      data-package-drop
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFile(e.dataTransfer.files[0] ?? null);
      }}
      className={cn(
        "flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-5 text-center text-sm transition-colors",
        over ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong",
      )}
    >
      <Upload className="h-7 w-7 text-muted" aria-hidden />
      <span className="font-semibold">Déposez ici le fichier « altair-fournisseurs-….zip »</span>
      <span className="text-xs text-muted">
        Tel qu&apos;exporté depuis l&apos;autre établissement (Fournisseurs › Exporter) · ou touchez pour le choisir
      </span>
      <input
        id="pkg-file"
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
    </label>
  );
}

/** Restaurant qui reçoit les numéros client saisis. */
export function EstablishmentChoice({
  establishments,
  est,
  setEst,
}: {
  establishments: PackagePreview["establishments"];
  est: string;
  setEst: (id: string) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm" data-package-establishment>
      <Building2 className="h-4 w-4 text-muted" aria-hidden />
      <span className="font-medium">Numéros client de l&apos;établissement</span>
      <select
        value={est}
        onChange={(e) => setEst(e.target.value)}
        className="h-10 rounded-btn border border-border bg-surface px-3 text-sm"
      >
        {establishments.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CheckAll({ onCheck }: { onCheck: (all: boolean) => void }) {
  return (
    <div className="flex gap-2">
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
      >
        Tout décocher
      </button>
    </div>
  );
}

/** Fournisseurs du fichier : une case à cocher et un numéro client chacun. */
export function PackageTable({
  suppliers,
  skip,
  onToggle,
  refs,
  onRef,
}: {
  suppliers: Supplier[];
  skip: ReadonlySet<string>;
  onToggle: (key: string, checked: boolean) => void;
  refs: Record<string, string>;
  onRef: (key: string, value: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface px-3 lg:px-0">
      <PhoneTable className="w-full min-w-[640px] text-sm" roomy>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="w-10 px-3 py-2">
              <span className="sr-only">Importer</span>
            </th>
            <th className="px-3 py-2">Fournisseur</th>
            <th className="px-3 py-2">Commande et livraison</th>
            <th className="px-3 py-2 text-right">Prix</th>
            <th className="px-3 py-2">Numéro client ici</th>
          </tr>
        </thead>
        <tbody>
          {suppliers.map((s) => (
            <tr key={s.key} className="border-b border-border last:border-b-0" data-package-row={s.name}>
              <td className="px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Importer ${s.name}`}
                  checked={!skip.has(s.key)}
                  onChange={(e) => onToggle(s.key, e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-accent)]"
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
              <td className="px-3 py-2 text-xs">
                <span className="font-medium">
                  {s.leadTimeDays === 0 ? "Jour même" : s.leadTimeDays !== null ? `J+${s.leadTimeDays}` : ""}
                  {s.orderCutoff ? ` · avant ${s.orderCutoff.replace(":", " h ").replace(/ h 00$/, " h")}` : ""}
                </span>
                <span className="block text-muted">
                  {!s.deliveryDays.length
                    ? "Jours de livraison non renseignés"
                    : s.deliveryDays.length < 7
                      ? `Livre ${s.deliveryDays.map((d) => DAY_SHORT[d - 1]).join(", ")}`
                      : "Livre tous les jours"}
                </span>
                {s.orderNote && <span className="block text-danger">{s.orderNote}</span>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{s.offers}</td>
              <td className="px-3 py-2">
                <input
                  type="text"
                  maxLength={60}
                  value={refs[s.key] ?? ""}
                  disabled={skip.has(s.key)}
                  onChange={(e) => onRef(s.key, e.target.value)}
                  aria-label={`Numéro client chez ${s.name}`}
                  placeholder="À saisir"
                  className="h-10 w-40 rounded-btn border border-border bg-surface px-2.5 text-sm disabled:opacity-50"
                  data-package-ref
                />
              </td>
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </div>
  );
}

export function PackageOffers({
  mercuriale,
  setMercuriale,
}: {
  mercuriale: boolean;
  setMercuriale: (on: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm" data-package-mercuriale>
      <input
        type="checkbox"
        checked={mercuriale}
        onChange={(e) => setMercuriale(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
      />
      <span>
        Reprendre aussi les produits et les prix (mercuriales) et les catégories avec leurs images
        <span className="block text-xs text-muted">
          Un produit déjà présent est repris tel quel ; un prix déjà présent chez ce fournisseur n&apos;est pas
          remplacé.
        </span>
      </span>
    </label>
  );
}
