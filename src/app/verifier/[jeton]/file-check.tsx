"use client";
import { useState } from "react";

type Result = { state: "idle" } | { state: "busy" } | { state: "ok" | "ko"; name: string } | { state: "error" };

/** Calcule l'empreinte SHA-256 du fichier déposé, localement, et la compare à celle du dossier scellé. */
export function FileCheck({ sha256 }: { sha256: string }) {
  const [r, setR] = useState<Result>({ state: "idle" });
  async function check(file: File | undefined) {
    if (!file) return;
    setR({ state: "busy" });
    try {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setR({ state: hex === sha256 ? "ok" : "ko", name: file.name });
    } catch {
      setR({ state: "error" });
    }
  }
  return (
    <div className="mt-6">
      <label htmlFor="v-file" className="mb-1.5 block text-meta font-medium text-fg/90">
        Déposez le PDF reçu pour le comparer
      </label>
      <input
        id="v-file"
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => check(e.target.files?.[0])}
        className="block w-full rounded-btn border border-border p-3 text-sm text-fg file:mr-3 file:rounded-btn file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-meta file:font-semibold file:text-white hover:file:bg-accent-strong"
      />
      <div aria-live="polite" className="mt-4">
        {r.state === "busy" && <p className="text-sm text-muted">Vérification…</p>}
        {r.state === "ok" && (
          <p className="rounded-tile border border-success/25 bg-success/8 px-4 py-3 text-sm font-semibold text-success">
            Document authentique : « {r.name} » est identique au dossier édité par ALTAIR.
          </p>
        )}
        {r.state === "ko" && (
          <p className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-semibold text-danger">
            Ce fichier ne correspond pas : il a été modifié depuis son édition, ou ce n&apos;est pas le dossier portant
            ce numéro.
          </p>
        )}
        {r.state === "error" && (
          <p className="text-sm text-danger">Lecture du fichier impossible. Réessayez avec le PDF d&apos;origine.</p>
        )}
      </div>
    </div>
  );
}
