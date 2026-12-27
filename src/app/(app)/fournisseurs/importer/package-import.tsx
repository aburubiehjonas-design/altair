"use client";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import { CheckCircle2, FileArchive, X } from "lucide-react";
import { importPackageAction, previewPackageAction, type PackageState } from "../actions";
import { Alert, Button } from "@/components/ui/primitives";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import {
  CheckAll,
  EstablishmentChoice,
  PackageDone,
  PackageDrop,
  PackageOffers,
  PackageTable,
  plural,
} from "./package-parts";

/**
 * Import « Depuis un autre établissement ALTAIR » (v0.517) : déposer le .zip exporté par l'autre restaurant, relire, saisir le
 * numéro client de chaque fournisseur (propre à ce restaurant), importer. Les fournisseurs déjà présents ne sont jamais dupliqués.
 */
export function PackageImport() {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<PackageState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [mercuriale, setMercuriale] = useState(true);
  const [est, setEst] = useState("");
  /** Import refusé ou coupé : dit sous l'aperçu, qui garde les numéros client déjà saisis (C12-274). */
  const [failure, setFailure] = useState<string | null>(null);
  /** Numéro de la lecture en cours : la réponse d'une lecture dépassée n'est pas affichée (C12-273). */
  const reading = useRef(0);
  /** Vrai pendant l'import seulement : relire un fichier n'est pas importer (C12-276). */
  const [importing, setImporting] = useState(false);
  const [pending, start] = useTransition();

  const read = (f: File | null) => {
    const turn = ++reading.current;
    setFile(f);
    setFailure(null);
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
      const r = await envoiSansCoupure(
        previewPackageAction(fd),
        {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        },
        fd,
      );
      if (reading.current !== turn) return;
      if (r.status === "preview") setEst(r.preview.establishments[0]?.id ?? "");
      setState(r);
    });
  };
  const toggle = (key: string, checked: boolean) =>
    setSkip((p) => {
      const n = new Set(p);
      if (checked) n.delete(key);
      else n.add(key);
      return n;
    });
  const run = () => {
    if (state.status !== "preview" || !file) return;
    const fd = new FormData();
    fd.append("file", file);
    for (const s of state.preview.suppliers) if (!skip.has(s.key)) fd.append("only", s.key);
    for (const [k, v] of Object.entries(refs)) if (v.trim() && !skip.has(k)) fd.append(`ref-${k}`, v);
    if (mercuriale) fd.append("mercuriale", "1");
    if (est) fd.append("establishmentId", est);
    setFailure(null);
    const turn = reading.current;
    setImporting(true);
    start(async () => {
      const r = await envoiSansCoupure(
        importPackageAction(fd),
        { status: "error" as const, message: MESSAGE_COUPURE },
        fd,
      );
      setImporting(false);
      if (r.status === "done") {
        reading.current++;
        setState(r);
      } else if (r.status === "error" && reading.current === turn) setFailure(r.message);
    });
  };

  if (state.status === "done") return <PackageDone result={state.result} />;
  const kept = state.status === "preview" ? state.preview.suppliers.length - skip.size : 0;
  return (
    <div className="space-y-5">
      <PackageDrop onFile={read} />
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
      {pending && <p className="text-sm text-muted">{importing ? "Import en cours…" : "Lecture…"}</p>}
      {state.status === "error" && <Alert tone="danger" title={state.message} />}
      {state.status === "preview" && (
        <div className="space-y-4" data-package-preview>
          <p className="text-sm">
            <strong>{plural(state.preview.suppliers.length, "fournisseur")}</strong> (
            {plural(state.preview.newSuppliers, "nouveau", "nouveaux")}), {plural(state.preview.logos, "logo")},{" "}
            <strong>{plural(state.preview.products, "produit")}</strong> et{" "}
            {plural(state.preview.offers, "prix", "prix")}
            {state.preview.categoryImages
              ? `, ${plural(state.preview.categoryImages, "image de catégorie", "images de catégories")}`
              : ""}
            . Un fournisseur déjà présent n&apos;est jamais dupliqué : seuls ses champs vides sont complétés.
          </p>
          {state.preview.establishments.length > 1 && (
            <EstablishmentChoice establishments={state.preview.establishments} est={est} setEst={setEst} />
          )}
          <CheckAll onCheck={(all) => setSkip(new Set(all ? [] : state.preview.suppliers.map((s) => s.key)))} />
          <PackageTable
            suppliers={state.preview.suppliers}
            skip={skip}
            onToggle={toggle}
            refs={refs}
            onRef={(key, v) => setRefs((prev) => ({ ...prev, [key]: v }))}
          />
          <p className="text-xs text-muted">
            Le numéro client est celui de ce restaurant chez le fournisseur (imprimé sur ses bons de commande). Laissé
            vide, il se saisit plus tard sur la fiche du fournisseur.
          </p>
          {state.preview.offers > 0 && <PackageOffers mercuriale={mercuriale} setMercuriale={setMercuriale} />}
          <Button type="button" onClick={run} disabled={pending || kept <= 0} data-package-import>
            <CheckCircle2 className="h-4 w-4" />{" "}
            {importing ? "Import en cours…" : `Importer ${plural(kept, "fournisseur")}`}
          </Button>
          {failure && <Alert tone="danger" title={failure} />}
        </div>
      )}
    </div>
  );
}
