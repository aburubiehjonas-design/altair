"use client";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { useRef, useState, useTransition } from "react";
import { importRecipesAction, previewRecipeImportAction, type RecipeImportState } from "./actions";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

/** État de l'import de fiches : fichier choisi, aperçu lu par le serveur, fiches décochées, envoi. */
export function useImportFiches() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [createMissing, setCreateMissing] = useState(true);
  const [state, setState] = useState<RecipeImportState>({ status: "idle" });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [importing, setImporting] = useState(false);
  const form = (f: File, missing: boolean) => {
    const fd = new FormData();
    fd.append("file", f);
    if (missing) fd.append("createMissing", "1");
    return fd;
  };
  const preview = (f: File | null, missing = createMissing) => {
    setFile(f);
    setSkip(new Set());
    if (!f) {
      setState({ status: "idle" });
      return;
    }
    setImporting(false);
    const refus = envoiRefuse([f]);
    if (refus) return setState({ status: "error", message: refus });
    start(async () =>
      setState(
        await envoiSansCoupure(previewRecipeImportAction(form(f, missing)), {
          status: "error" as const,
          message: MESSAGE_COUPURE,
        }),
      ),
    );
  };
  const doImport = () => {
    if (!file || state.status !== "preview") return;
    setImporting(true);
    const fd = form(file, createMissing);
    for (const r of state.plan.recipes) if (r.status === "ready" && !skip.has(r.name)) fd.append("only", r.name);
    start(async () =>
      setState(await envoiSansCoupure(importRecipesAction(fd), { status: "error" as const, message: MESSAGE_COUPURE })),
    );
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
    preview,
    doImport,
  };
}
export type ImportFiches = ReturnType<typeof useImportFiches>;
