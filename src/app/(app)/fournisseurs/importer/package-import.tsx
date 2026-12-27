"use client";
import { PhoneTable } from "@/components/ui/phone-table";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Building2, CheckCircle2, FileArchive, Upload, X } from "lucide-react";
import { importPackageAction, previewPackageAction, type PackageState } from "../actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

const DAY_SHORT = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/**
 * Import « Depuis un autre établissement ALTAIR » (v0.517) : déposer le .zip exporté par l'autre restaurant, relire, saisir le
 * numéro client de chaque fournisseur (propre à ce restaurant), importer. Les fournisseurs déjà présents ne sont jamais dupliqués.
 */
export function PackageImport() {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [state, setState] = useState<PackageState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [mercuriale, setMercuriale] = useState(true);
  const [est, setEst] = useState("");
  const [pending, start] = useTransition();

  const read = (f: File | null) => {
    setFile(f);
    setSkip(new Set());
    setRefs({});
    if (!f) {
      setState({ status: "idle" });
      return;
    }
    const refus = envoiRefuse([f]);
    if (refus) return setState({ status: "error", message: refus });
    const fd = new FormData();
    fd.append("file", f);
    start(async () => {
      const r = await envoiSansCoupure(previewPackageAction(fd), {
        status: "error" as const,
        message: MESSAGE_COUPURE,
      });
      if (r.status === "preview") setEst(r.preview.establishments[0]?.id ?? "");
      setState(r);
    });
  };
  const run = () => {
    if (state.status !== "preview" || !file) return;
    const fd = new FormData();
    fd.append("file", file);
    for (const s of state.preview.suppliers) if (!skip.has(s.key)) fd.append("only", s.key);
    for (const [k, v] of Object.entries(refs)) if (v.trim() && !skip.has(k)) fd.append(`ref-${k}`, v);
    if (mercuriale) fd.append("mercuriale", "1");
    if (est) fd.append("establishmentId", est);
    start(async () =>
      setState(await envoiSansCoupure(importPackageAction(fd), { status: "error" as const, message: MESSAGE_COUPURE })),
    );
  };

  if (state.status === "done") {
    const r = state.result;
    return (
      <div className="space-y-4" data-package-done>
        <Alert tone="success" title="Fournisseurs importés">
          {plural(r.suppliersCreated, "fournisseur créé", "fournisseurs créés")}
          {r.suppliersRestored ? `, ${plural(r.suppliersRestored, "fiche réactivée", "fiches réactivées")}` : ""}
          {r.suppliersCompleted
            ? `, ${plural(r.suppliersCompleted, "fiche complétée", "fiches complétées")}`
            : ""}, {plural(r.logos, "logo")}, {plural(r.productsCreated, "produit créé", "produits créés")},{" "}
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

  return (
    <div className="space-y-5">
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
          read(e.dataTransfer.files[0] ?? null);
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
            read(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      </label>
      {file && (
        <p className="flex w-fit items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs">
          <FileArchive className="h-4 w-4 text-accent" aria-hidden />
          {file.name}
          <button
            type="button"
            aria-label={`Retirer ${file.name}`}
            onClick={() => read(null)}
            className="text-muted hover:text-danger"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </p>
      )}
      {pending && <p className="text-sm text-muted">{state.status === "preview" ? "Import en cours…" : "Lecture…"}</p>}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {state.status === "preview" &&
        (() => {
          const p = state.preview;
          const kept = p.suppliers.length - skip.size;
          return (
            <div className="space-y-4" data-package-preview>
              <p className="text-sm">
                <strong>{p.suppliers.length}</strong> fournisseurs ({p.newSuppliers} nouveaux),{" "}
                {plural(p.logos, "logo")}, <strong>{p.products}</strong> produits et {plural(p.offers, "prix", "prix")}
                {p.categoryImages ? `, ${plural(p.categoryImages, "image de catégorie", "images de catégories")}` : ""}.
                Un fournisseur déjà présent n&apos;est jamais dupliqué : seuls ses champs vides sont complétés.
              </p>
              {p.establishments.length > 1 && (
                <label className="flex flex-wrap items-center gap-2 text-sm" data-package-establishment>
                  <Building2 className="h-4 w-4 text-muted" aria-hidden />
                  <span className="font-medium">Numéros client de l&apos;établissement</span>
                  <select
                    value={est}
                    onChange={(e) => setEst(e.target.value)}
                    className="h-10 rounded-btn border border-border bg-surface px-3 text-sm"
                  >
                    {p.establishments.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSkip(new Set())}
                  className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
                >
                  Tout cocher
                </button>
                <button
                  type="button"
                  onClick={() => setSkip(new Set(p.suppliers.map((s) => s.key)))}
                  className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
                >
                  Tout décocher
                </button>
              </div>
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
                    {p.suppliers.map((s) => (
                      <tr key={s.key} className="border-b border-border last:border-b-0" data-package-row={s.name}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Importer ${s.name}`}
                            checked={!skip.has(s.key)}
                            onChange={(e) =>
                              setSkip((prev) => {
                                const n = new Set(prev);
                                if (e.target.checked) n.delete(s.key);
                                else n.add(s.key);
                                return n;
                              })
                            }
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
                            {s.orderCutoff
                              ? ` · avant ${s.orderCutoff.replace(":", " h ").replace(/ h 00$/, " h")}`
                              : ""}
                          </span>
                          <span className="block text-muted">
                            {s.deliveryDays.length && s.deliveryDays.length < 7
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
                            onChange={(e) => setRefs((prev) => ({ ...prev, [s.key]: e.target.value }))}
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
              <p className="text-xs text-muted">
                Le numéro client est celui de ce restaurant chez le fournisseur (imprimé sur ses bons de commande).
                Laissé vide, il se saisit plus tard sur la fiche du fournisseur.
              </p>
              {p.offers > 0 && (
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
                      Un produit déjà présent est repris tel quel ; un prix déjà présent chez ce fournisseur n&apos;est
                      pas remplacé.
                    </span>
                  </span>
                </label>
              )}
              <Button type="button" onClick={run} disabled={pending || kept <= 0} data-package-import>
                <CheckCircle2 className="h-4 w-4" />{" "}
                {pending ? "Import en cours…" : `Importer ${plural(kept, "fournisseur")}`}
              </Button>
            </div>
          );
        })()}
    </div>
  );
}
