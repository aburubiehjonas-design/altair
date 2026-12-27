"use client";
/** Dépôt d'un document : zone où glisser les fichiers, et photos à réunir ou non. */
import { Upload } from "lucide-react";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { Depot } from "./depot-etat";

export function ZoneFichier({ d }: { d: Depot }) {
  const { input, file, chosen, over, setOver, choose, drop } = d;
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center justify-center gap-4 rounded-[var(--radius-card)] border-2 border-dashed bg-surface px-4 py-5 focus-within:ring-2 focus-within:ring-accent hover:border-accent",
        over ? "border-accent bg-accent-soft" : "border-border-strong",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) void drop(e.dataTransfer.files);
      }}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--mod-administratif-soft)] text-[var(--mod-administratif)]">
        <Upload className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0 max-w-lg text-sm">
        <span className="block break-words font-semibold">
          {file ?? (chosen ? `Déposer : ${chosen.label}` : "Déposez des PDF ou des photos.")}
        </span>
        <span className="block text-muted">
          {file ? "Touchez pour choisir un autre fichier." : "ALTAIR propose le nom et les dates, vous confirmez."}
        </span>
      </span>
      <input
        ref={input}
        type="file"
        name="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        multiple
        onChange={(e) => choose(e.target.files)}
        className="sr-only"
        aria-label="Fichier à déposer"
      />
    </label>
  );
}

/** Plusieurs photos d'un coup : les pages d'un même papier, ou des documents différents ? */
export function PhotosChoisies({ d }: { d: Depot }) {
  const { warn, several, merging, join, open } = d;
  return (
    <div
      className="mt-3 rounded-[var(--radius-card)] border border-border bg-surface p-4"
      role="group"
      aria-label={`${several.length} photos choisies`}
      data-deposit-several
    >
      <p className="mb-3 text-sm">
        <span className="font-semibold">{several.length} photos choisies.</span> Est-ce le même papier ?
      </p>
      <Remarque warn={warn} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={merging} onClick={() => void join(several)} className={buttonClass() + " h-11"}>
          Oui, un document de {several.length} pages
        </button>
        <button
          type="button"
          disabled={merging}
          onClick={() => open(several)}
          className={buttonClass("secondary") + " h-11"}
        >
          Non, {several.length} documents
        </button>
      </div>
    </div>
  );
}

/** Ce que la lecture a remarqué (mot de passe, fichier abîmé, déjà déposé). */
export function Remarque({ warn }: Pick<Depot, "warn">) {
  return (
    warn && (
      <div className="mb-3" role="status">
        <Alert tone="warning" title={warn} />
      </div>
    )
  );
}
