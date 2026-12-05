"use client";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, FileSpreadsheet, Upload, X } from "lucide-react";
import { importCatalogueAction, previewCatalogueAction, type CatalogueState } from "../actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

const eur = (v: string | null) => (v === null || /^0+(\.0+)?$/.test(v) ? "—" : `${v.replace(/\.00$/, "").replace(".", ",")} €`);

/**
 * Import des fournisseurs et de leurs articles (v0.216) : déposer un ou deux fichiers (export des fournisseurs, export des
 * articles), relire l'aperçu, décocher au besoin, importer. Les fichiers restent dans la page jusqu'à l'import.
 */
export function CatalogueImport() {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [state, setState] = useState<CatalogueState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const form = (list: File[]) => { const fd = new FormData(); for (const f of list) fd.append("files", f); return fd; };
  const read = (list: File[]) => {
    setFiles(list); setSkip(new Set());
    if (!list.length) { setState({ status: "idle" }); return; }
    start(async () => setState(await previewCatalogueAction(form(list))));
  };
  const add = (fl: FileList | null) => read([...files, ...Array.from(fl ?? [])].filter((f, i, a) => a.findIndex((x) => x.name === f.name) === i).slice(0, 4));
  const run = () => {
    if (state.status !== "preview") return;
    const fd = form(files);
    for (const s of state.preview.suppliers) if (!skip.has(s.key)) fd.append("only", s.key);
    start(async () => setState(await importCatalogueAction(fd)));
  };
  if (state.status === "done") {
    const r = state.result;
    return (
      <div className="space-y-4" data-catalogue-done>
        <Alert tone="success" title="Import terminé">
          {r.suppliersCreated} fournisseur{r.suppliersCreated > 1 ? "s" : ""} créé{r.suppliersCreated > 1 ? "s" : ""}{r.suppliersCompleted ? `, ${r.suppliersCompleted} complété${r.suppliersCompleted > 1 ? "s" : ""}` : ""},
          {" "}{r.productsCreated} produit{r.productsCreated > 1 ? "s" : ""} créé{r.productsCreated > 1 ? "s" : ""} et {r.offers} prix enregistrés.
          {" "}Logos trouvés sur le site des fournisseurs : {state.logos.found} sur {state.logos.candidates}.
          {r.skipped.length ? ` Non importés : ${r.skipped.join(", ")}.` : ""}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Link href="/fournisseurs" className="inline-flex h-10 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white">Voir mes fournisseurs</Link>
          <Link href="/achats/catalogue" className="inline-flex h-10 items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold">Commander</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <label htmlFor="cat-files" data-catalogue-drop
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={cn("flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center text-sm transition-colors",
          over ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong")}>
        <Upload className="h-8 w-8 text-muted" aria-hidden />
        <span className="font-semibold">Déposez ici l&apos;export de vos fournisseurs, et celui de vos articles</span>
        <span className="text-xs text-muted">Excel (.xlsx) ou CSV · un ou deux fichiers · ou touchez pour les choisir</span>
        <input ref={input} id="cat-files" type="file" multiple accept=".xlsx,.csv,.txt" className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </label>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.name} className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs">
              <FileSpreadsheet className="h-4 w-4 text-accent" aria-hidden />{f.name}
              <button type="button" aria-label={`Retirer ${f.name}`} onClick={() => read(files.filter((x) => x !== f))} className="text-muted hover:text-danger"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {pending && <p className="text-sm text-muted">Lecture…</p>}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {state.status === "preview" && (
        <div className="space-y-4" data-catalogue-preview>
          <p className="text-sm">
            <strong>{state.preview.suppliers.length}</strong> fournisseurs ({state.preview.newSuppliers} nouveaux) et <strong>{state.preview.articles}</strong> articles reconnus.
            {" "}Les fournisseurs déjà présents sont complétés, jamais dupliqués.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr><th className="w-10 px-3 py-2" /><th className="px-3 py-2">Fournisseur</th><th className="px-3 py-2">Reçoit les bons</th><th className="px-3 py-2 text-right">Minimum</th><th className="px-3 py-2 text-right">Frais</th><th className="px-3 py-2 text-right">Articles</th></tr>
              </thead>
              <tbody>
                {state.preview.suppliers.map((s) => (
                  <tr key={s.key} className="border-t border-border" data-catalogue-row>
                    <td className="px-3 py-2"><input type="checkbox" aria-label={`Importer ${s.name}`} checked={!skip.has(s.key)} onChange={(e) => setSkip((p) => { const n = new Set(p); if (e.target.checked) n.delete(s.key); else n.add(s.key); return n; })} className="h-4 w-4 accent-[var(--accent)]" /></td>
                    <td className="px-3 py-2"><span className="font-medium">{s.name}</span>{s.family && <span className="ml-2 text-xs text-muted">{s.family}</span>}{s.existingId && <Badge tone="neutral" className="ml-2">Déjà présent</Badge>}</td>
                    <td className="px-3 py-2 text-xs text-muted">{s.orderEmails.length ? s.orderEmails.join(", ") : <span className="text-warning">aucune adresse</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{eur(s.minOrderHt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{eur(s.deliveryFeeHt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.articles}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button type="button" onClick={run} disabled={pending} data-catalogue-import>
            <CheckCircle2 className="h-4 w-4" /> {pending ? "Import en cours…" : `Importer ${state.preview.suppliers.length - skip.size} fournisseurs et leurs articles`}
          </Button>
        </div>
      )}
    </div>
  );
}
