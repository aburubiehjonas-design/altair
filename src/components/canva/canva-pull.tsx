"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/primitives";

type Result = { ok: true; url: string; message?: string } | { ok: false; message: string };

/** Retour de Canva (v0.279) : rapporte le design tout de suite (export Canva → ALTAIR) puis ouvre la page obtenue. */
export function CanvaAutoPull({ run }: { run: () => Promise<Result> }) {
  const router = useRouter();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run().then((r) => {
      if (!r.ok) { setError(r.message); return; }
      router.replace(r.url); router.refresh();
    }).catch(() => setError("Canva n'a pas répondu : utilisez « Récupérer depuis Canva » dans un instant."));
  }, [run, router]);
  return error ? <Alert tone="danger" title={error} /> : <Alert tone="info" title="Récupération de votre design depuis Canva…">Canva prépare le fichier : quelques secondes.</Alert>;
}
