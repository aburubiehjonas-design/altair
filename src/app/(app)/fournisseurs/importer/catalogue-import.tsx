"use client";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { importCatalogueAction, previewCatalogueAction, type CatalogueState } from "../actions";
import { Alert, Button } from "@/components/ui/primitives";
import { mergeImportFiles } from "@/lib/purchasing/import-files";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import { CatalogueDone, CatalogueDrop, CatalogueTable, CheckAll, FileChips, ReplaceOffers } from "./catalogue-parts";

/**
 * Import des fournisseurs et de leurs articles (v0.216) : déposer jusqu'à cinq fichiers (export des fournisseurs, des articles, planning fournisseurs v0.225,
 * ou des références et produits avec prix à l'unité de base, v0.225), relire l'aperçu, décocher au besoin, importer.
 */
export function CatalogueImport() {
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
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
  const toggle = (key: string, checked: boolean) =>
    setSkip((p) => {
      const n = new Set(p);
      if (checked) n.delete(key);
      else n.add(key);
      return n;
    });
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
  if (state.status === "done") return <CatalogueDone result={state.result} logos={state.logos} />;
  return (
    <div className="space-y-5">
      <CatalogueDrop onFiles={add} />
      {files.length > 0 && <FileChips files={files} onRemove={(f) => read(files.filter((x) => x !== f))} />}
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
          <CheckAll onCheck={(all) => setSkip(new Set(all ? [] : state.preview.suppliers.map((s) => s.key)))} />
          <CatalogueTable suppliers={state.preview.suppliers} skip={skip} onToggle={toggle} />
          {state.preview.articles > 0 && <ReplaceOffers replace={replace} setReplace={setReplace} />}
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
