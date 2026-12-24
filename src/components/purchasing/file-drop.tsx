"use client";
import { useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { cn } from "@/components/ui/cn";

/** Cadre « Déposez le fichier ici » des imports : dépôt à la souris, ou toucher pour ouvrir le choix du champ `htmlFor`. */
export function FileDrop({
  htmlFor,
  name,
  reading,
  hint,
  onFiles,
}: {
  htmlFor: string;
  /** Fichier choisi, ou null. */
  name: string | null;
  reading: boolean;
  /** Seconde ligne tant qu'aucun fichier n'est choisi. */
  hint: string;
  onFiles: (files: FileList) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <label
      htmlFor={htmlFor}
      data-price-drop
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(e.dataTransfer.files);
      }}
      className={cn(
        "flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-5 text-center text-sm transition-colors",
        over ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong",
      )}
    >
      {name ? (
        <FileSpreadsheet className="h-7 w-7 text-accent" aria-hidden />
      ) : (
        <Upload className="h-7 w-7 text-muted" aria-hidden />
      )}
      <span className="font-semibold [overflow-wrap:anywhere]">{name ?? "Déposez le fichier ici"}</span>
      <span className="text-xs text-muted">
        {reading ? "Lecture du fichier…" : name ? "Touchez pour choisir un autre fichier" : hint}
      </span>
    </label>
  );
}
