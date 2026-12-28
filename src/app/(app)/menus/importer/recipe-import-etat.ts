"use client";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import { importRecipesAction, previewRecipeImportAction, type RecipeImportState } from "./actions";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

/** État de l'import de fiches : fichier choisi, aperçu lu par le serveur, fiches décochées, envoi. */
export function useImportFiches(canCreateProducts: boolean) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [createMissing, setCreateMissing] = useState(canCreateProducts);
  const [state, setState] = useState<RecipeImportState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [importing, setImporting] = useState(false);
  /** Import qui n'a pas abouti : l'aperçu et les fiches décochées restent à l'écran (C12-290). */
  const [failure, setFailure] = useState<string | null>(null);
  const form = (f: File, missing: boolean) => {
    const fd = new FormData();
    fd.append("file", f);
    if (missing) fd.append("createMissing", "1");
    return fd;
  };
  const preview = (f: File | null, missing = createMissing) => {
    setFile(f);
    setSkip(new Set());
    setFailure(null);
    if (!f) {
      setState({ status: "idle" });
      return;
    }
    setImporting(false);
    const refus = envoiRefuse([f]);
    if (refus) return setState({ status: "error", message: refus });
    const fd = form(f, missing);
    start(async () =>
      setState(
        await envoiSansCoupure(
          previewRecipeImportAction(fd),
          { status: "error" as const, message: MESSAGE_COUPURE },
          fd,
        ),
      ),
    );
  };
  const doImport = () => {
    if (!file || state.status !== "preview") return;
    setImporting(true);
    setFailure(null);
    const fd = form(file, createMissing);
    for (const r of state.plan.recipes) if (r.status === "ready" && !skip.has(r.name)) fd.append("only", r.name);
    start(async () => {
      const r = await envoiSansCoupure(
        importRecipesAction(fd),
        { status: "error" as const, message: MESSAGE_COUPURE },
        fd,
      );
      setImporting(false);
      if (r.status === "error") setFailure(r.message);
      else setState(r);
    });
  };
  return {
    input,
    file,
    createMissing,
    setCreateMissing,
    state,
    skip,
    setSkip,
    pending,
    importing,
    failure,
    preview,
    doImport,
  };
}
export type ImportFiches = ReturnType<typeof useImportFiches>;
