"use client";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { importCatalogueAction, previewCatalogueAction, type CatalogueState } from "../actions";
import { Alert, Button } from "@/components/ui/primitives";
import { mergeImportFiles } from "@/lib/purchasing/import-files";
import { pluriel } from "@/lib/format/pluriel";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import { CatalogueDone, CatalogueDrop, CatalogueTable, CheckAll, FileChips, ReplaceOffers } from "./catalogue-parts";

/**
 * Import des fournisseurs et de leurs articles (v0.216) : déposer jusqu'à cinq fichiers (export des fournisseurs, des articles, planning fournisseurs v0.225,
 * ou des références et produits avec prix à l'unité de base, v0.225), relire l'aperçu, décocher au besoin, importer.
 */
export function CatalogueImport({ canReplace }: { canReplace: boolean }) {
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [state, setState] = useState<CatalogueState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [replace, setReplace] = useState(canReplace);
  /** Import refusé ou coupé : dit sous l'aperçu, qui reste à l'écran avec ses choix (C12-274). */
  const [failure, setFailure] = useState<string | null>(null);
  /** Numéro de la lecture en cours : la réponse d'une lecture dépassée n'est pas affichée (C12-273). */
  const reading = useRef(0);
  /** Vrai pendant l'import seulement : relire un fichier n'est pas importer (C12-276). */
  const [importing, setImporting] = useState(false);
  const [pending, start] = useTransition();
  const form = (list: File[]) => {
    const fd = new FormData();
    for (const f of list) fd.append("files", f);
    return fd;
  };
  const read = (list: File[]) => {
    const turn = ++reading.current;
    setNotice(null);
    setFailure(null);
    setFiles(list);
    setSkip(new Set());
    if (!list.length) {
      setState({ status: "idle" });
      return;
    }
    const refus = envoiRefuse(list);
    if (refus) return setState({ status: "error", message: refus });
    start(async () => {
      const fd = form(list);
      const r = await envoiSansCoupure(
        previewCatalogueAction(fd),
        {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        },
        fd,
      );
      if (reading.current === turn) setState(r);
    });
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
    setFailure(null);
    const turn = reading.current;
    setImporting(true);
    start(async () => {
      const r = await envoiSansCoupure(
        importCatalogueAction(fd),
        {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        },
        fd,
      );
      setImporting(false);
      if (r.status === "done") {
        reading.current++;
        setState(r);
      } else if (r.status === "error" && reading.current === turn) setFailure(r.message);
    });
  };
  if (state.status === "done") return <CatalogueDone result={state.result} logos={state.logos} />;
  return (
    <div className="space-y-5">
      <CatalogueDrop onFiles={add} />
      {files.length > 0 && <FileChips files={files} onRemove={(f) => read(files.filter((x) => x !== f))} />}
      {notice && <Alert tone="warning" title={notice} />}
      {pending && <p className="text-sm text-muted">{importing ? "Import en cours…" : "Lecture…"}</p>}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {state.status === "preview" && (
        <div className="space-y-4" data-catalogue-preview>
          <p className="text-sm">
            <strong>{pluriel(state.preview.suppliers.length, "fournisseur")}</strong> (
            {pluriel(state.preview.newSuppliers, "nouveau", "nouveaux")}) et{" "}
            <strong>{pluriel(state.preview.articles, "article reconnu", "articles reconnus")}</strong>. Les fournisseurs
            déjà présents sont complétés, jamais dupliqués.
          </p>
          <CheckAll onCheck={(all) => setSkip(new Set(all ? [] : state.preview.suppliers.map((s) => s.key)))} />
          <CatalogueTable suppliers={state.preview.suppliers} skip={skip} onToggle={toggle} />
          {state.preview.articles > 0 &&
            (canReplace ? (
              <ReplaceOffers replace={replace} setReplace={setReplace} />
            ) : (
              <p className="text-xs text-muted" data-catalogue-replace-refused>
                Les anciens prix absents de vos fichiers restent dans Commandes : les retirer touche tous les
                restaurants, c&apos;est réservé à une personne qui les gère tous.
              </p>
            ))}
          <Button
            type="button"
            onClick={run}
            disabled={pending || skip.size >= state.preview.suppliers.length}
            data-catalogue-import
          >
            <CheckCircle2 className="h-4 w-4" />{" "}
            {importing
              ? "Import en cours…"
              : `Importer ${
                  state.preview.articles > 0
                    ? pluriel(
                        state.preview.suppliers.length - skip.size,
                        "fournisseur et ses articles",
                        "fournisseurs et leurs articles",
                      )
                    : pluriel(state.preview.suppliers.length - skip.size, "fournisseur")
                }`}
          </Button>
          {failure && <Alert tone="danger" title={failure} />}
        </div>
      )}
    </div>
  );
}
