"use client";
import { PhoneTable } from "@/components/ui/phone-table";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { CheckCircle2, FileSpreadsheet, Upload, X } from "lucide-react";
import { importCatalogueAction, previewCatalogueAction, type CatalogueState } from "../actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { formatUnitPrice } from "@/lib/finance/format";
import { mergeImportFiles } from "@/lib/purchasing/import-files";
import { cn } from "@/components/ui/cn";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

const eur = (v: string | null) => (v === null || /^0+(\.0+)?$/.test(v) ? "—" : formatUnitPrice(v));

/**
 * Import des fournisseurs et de leurs articles (v0.216) : déposer jusqu'à cinq fichiers (export des fournisseurs, des articles, planning fournisseurs v0.225,
 * ou des références et produits avec prix à l'unité de base, v0.225), relire l'aperçu, décocher au besoin, importer.
 */
const DAY_SHORT = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];

export function CatalogueImport() {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [state, setState] = useState<CatalogueState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [replace, setReplace] = useState(true);
  const [pending, start] = useTransition();
  const form = (list: File[]) => {
    const fd = new FormData();
    for (const f of list) fd.append("files", f);
    return fd;
  };
  const read = (list: File[]) => {
    setNotice(null);
    setFiles(list);
    setSkip(new Set());
    if (!list.length) {
      setState({ status: "idle" });
      return;
    }
    const refus = envoiRefuse(list);
    if (refus) return setState({ status: "error", message: refus });
    start(async () =>
      setState(
        await envoiSansCoupure(previewCatalogueAction(form(list)), {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        }),
      ),
    );
  };
  const add = (fl: FileList | null) => {
    const r = mergeImportFiles(files, Array.from(fl ?? []));
    read(r.files);
    setNotice(r.notice);
  };
  const run = () => {
    if (state.status !== "preview") return;
    const fd = form(files);
    for (const s of state.preview.suppliers) if (!skip.has(s.key)) fd.append("only", s.key);
    if (replace) fd.append("replace", "1");
    start(async () =>
      setState(
        await envoiSansCoupure(importCatalogueAction(fd), { status: "error" as const, message: MESSAGE_COUPURE }),
      ),
    );
  };
  if (state.status === "done") {
    const r = state.result;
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
          et {r.offers} prix enregistrés
          {r.offersRemoved
            ? ` ; ${r.offersRemoved} ancien${r.offersRemoved > 1 ? "s" : ""} prix remplacé${r.offersRemoved > 1 ? "s" : ""}`
            : ""}
          . Logos trouvés sur le site des fournisseurs : {state.logos.found} sur {state.logos.candidates}.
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
  return (
    <div className="space-y-5">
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
          add(e.dataTransfer.files);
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
          ref={input}
          id="cat-files"
          type="file"
          multiple
          accept=".xlsx,.csv,.txt"
          className="sr-only"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {files.length > 0 && (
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
                onClick={() => read(files.filter((x) => x !== f))}
                className="text-muted hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice && <Alert tone="warning" title={notice} />}
      {pending && <p className="text-sm text-muted">Lecture…</p>}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {state.status === "preview" && (
        <div className="space-y-4" data-catalogue-preview>
          <p className="text-sm">
            <strong>{state.preview.suppliers.length}</strong> fournisseurs ({state.preview.newSuppliers} nouveaux) et{" "}
            <strong>{state.preview.articles}</strong> articles reconnus. Les fournisseurs déjà présents sont complétés,
            jamais dupliqués.
          </p>
          {/* Tout cocher / Tout décocher (Jonas, 13/12/2026). */}
          <div className="flex gap-2" data-catalogue-check-all>
            <button
              type="button"
              onClick={() => setSkip(new Set())}
              className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
            >
              Tout cocher
            </button>
            <button
              type="button"
              onClick={() => setSkip(new Set(state.preview.suppliers.map((s) => s.key)))}
              className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
              data-catalogue-uncheck-all
            >
              Tout décocher
            </button>
          </div>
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
                {state.preview.suppliers.map((s) => (
                  <tr key={s.key} className="border-b border-border last:border-b-0" data-catalogue-row>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Importer ${s.name}`}
                        checked={!skip.has(s.key)}
                        onChange={(e) =>
                          setSkip((p) => {
                            const n = new Set(p);
                            if (e.target.checked) n.delete(s.key);
                            else n.add(s.key);
                            return n;
                          })
                        }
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
                      {s.orderEmails.length ? (
                        s.orderEmails.join(", ")
                      ) : (
                        <span className="text-warning">aucune adresse</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs" data-catalogue-planning>
                      {s.planning ? (
                        <>
                          <span className="font-medium">
                            {s.planning.leadTimeDays === 0
                              ? "Jour même"
                              : s.planning.leadTimeDays !== null
                                ? `J+${s.planning.leadTimeDays}`
                                : ""}
                            {s.planning.orderCutoff
                              ? ` · avant ${s.planning.orderCutoff.replace(":", " h ").replace(/ h 00$/, " h")}`
                              : ""}
                          </span>
                          {s.planning.deliveryDays.length > 0 && (
                            <span className="block text-muted">
                              Livre {s.planning.deliveryDays.map((d) => DAY_SHORT[d - 1]).join(", ")}
                            </span>
                          )}
                          {s.planning.orderNote && <span className="block text-danger">{s.planning.orderNote}</span>}
                        </>
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{eur(s.minOrderHt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{eur(s.deliveryFeeHt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.articles}</td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
          {state.preview.articles > 0 && (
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
          )}
          <Button
            type="button"
            onClick={run}
            disabled={pending || skip.size >= state.preview.suppliers.length}
            data-catalogue-import
          >
            <CheckCircle2 className="h-4 w-4" />{" "}
            {pending
              ? "Import en cours…"
              : `Importer ${state.preview.suppliers.length - skip.size} fournisseurs et leurs articles`}
          </Button>
        </div>
      )}
    </div>
  );
}
