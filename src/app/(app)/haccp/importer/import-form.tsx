"use client";
import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Alert, Badge, Button, Select } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { ImportPreview } from "@/lib/services/haccp/haccp-import";
import { commitImportAction, previewImportAction } from "./actions";
import { estCoupureReseau } from "@/lib/web/coupure-reseau";

type Item = {
  key: string;
  file: File;
  kind: string;
  state: "lecture" | "pret" | "refus" | "envoi" | "fait";
  preview?: ImportPreview;
  message?: string;
};
const LOST = "Connexion perdue : ce fichier n'a pas été envoyé. Réessayez.";
const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Prêt à être enregistré : un registre connu et au moins une ligne nouvelle, ou un PDF gardé comme document. */
const ready = (i: Item) =>
  i.state === "pret" &&
  !!i.preview?.kind &&
  (i.preview.mode === "document" || (i.preview.mode === "lignes" && i.preview.fresh > 0));

export function HaccpImportForm({
  establishmentId,
  kinds,
  labels,
  maxBytes,
}: {
  establishmentId: string;
  maxBytes: number;
  kinds: { code: string; label: string }[];
  labels: Record<string, string>;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const patch = (key: string, p: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...p } : i)));
  const body = (i: Item) => {
    const f = new FormData();
    f.set("establishmentId", establishmentId);
    f.set("kind", i.kind);
    f.set("file", i.file);
    return f;
  };

  async function read(i: Item) {
    if (i.file.size > maxBytes)
      return patch(i.key, {
        state: "refus",
        message: "Fichier trop lourd (5 Mo au plus) : exportez un mois à la fois.",
      });
    patch(i.key, { state: "lecture", kind: i.kind });
    try {
      const r = await previewImportAction(body(i));
      patch(i.key, r.ok ? { state: "pret", preview: r.preview } : { state: "refus", message: r.message });
    } catch {
      patch(i.key, { state: "refus", message: LOST });
    }
  }
  async function choose(files: FileList | null) {
    if (!files?.length) return;
    const added = [...files].map((file): Item => ({ key: crypto.randomUUID(), file, kind: "", state: "lecture" }));
    setItems((all) => [...all.filter((i) => i.state !== "fait"), ...added]);
    setBusy(true);
    for (const i of added) await read(i);
    setBusy(false);
  }
  async function save() {
    setBusy(true);
    let coupure = false;
    for (const i of items.filter(ready)) {
      patch(i.key, { state: "envoi" });
      try {
        const r = await commitImportAction(body(i));
        patch(
          i.key,
          r.ok
            ? {
                state: "fait",
                message: r.already
                  ? "Déjà importé"
                  : r.added
                    ? pluriel(r.added, "enregistrement importé", "enregistrements importés")
                    : "Document gardé",
              }
            : { state: "refus", message: r.message },
        );
      } catch (e) {
        coupure = estCoupureReseau(e);
        patch(i.key, { state: "refus", message: LOST });
      }
    }
    setBusy(false);
    // Sans réseau, actualiser remplaçait la page par l'écran d'erreur du navigateur, travail en cours perdu (C14-194).
    if (!coupure) router.refresh();
  }

  const toSave = items.filter(ready);
  const rows = toSave.reduce((n, i) => n + (i.preview?.mode === "lignes" ? i.preview.fresh : 0), 0);
  const docs = toSave.filter((i) => i.preview?.mode === "document").length;
  // Un fichier déjà importé reste dans la liste : il ne cache pas la réussite des autres (C01-143).
  const done = !busy && toSave.length === 0;
  const saved = items.filter((i) => i.state === "fait");
  // Lien direct sur la période importée : la page Historique s'ouvre sinon sur les derniers jours, vides.
  const days = saved.flatMap((i) => (i.preview?.period ? [i.preview.period.from, i.preview.period.to] : [])).sort();
  const historyHref = `/haccp/historique?${new URLSearchParams({
    e: establishmentId,
    m: saved.find((i) => i.preview?.mode === "lignes" && i.preview.kind !== "mixte")?.preview?.kind ?? "temperatures",
    ...(days.length ? { from: days[0]!, to: days.at(-1)! } : {}),
  })}`;

  return (
    <div className="space-y-4">
      <input
        ref={input}
        type="file"
        multiple
        // Android trie par type et non par extension : un CSV y porte l'un ou l'autre de ces types selon qui l'a créé.
        accept=".xls,.xlsx,.csv,.txt,.pdf,text/csv,text/comma-separated-values,application/csv"
        className="sr-only"
        aria-label="Fichiers de l'ancien logiciel"
        tabIndex={-1}
        onChange={(e) => {
          const files = e.target.files;
          void choose(files).finally(() => {
            if (input.current) input.current.value = "";
          });
        }}
      />
      <Button
        type="button"
        variant={items.length ? "secondary" : "primary"}
        disabled={busy}
        onClick={() => input.current?.click()}
        className="w-full sm:w-auto"
      >
        <FileUp className="h-4 w-4" aria-hidden />
        {items.length ? "Ajouter des fichiers" : "Choisir les fichiers"}
      </Button>

      {items.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border" aria-live="polite" data-import-files>
          {items.map((i) => (
            <li key={i.key} className="space-y-1.5 p-3 text-sm" data-import-state={i.state}>
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words font-medium text-fg">{i.file.name}</span>
                <FileBadge item={i} />
              </div>
              {i.state === "refus" && <p className="text-sm text-danger">{i.message}</p>}
              {i.state === "fait" && <p className="text-sm text-muted">{i.message}</p>}
              {i.preview && (i.state === "pret" || i.state === "envoi") && (
                <FileSummary
                  item={i}
                  preview={i.preview}
                  kinds={kinds}
                  labels={labels}
                  disabled={busy}
                  onKind={(kind) => void read({ ...i, kind })}
                />
              )}
              {(i.state === "pret" || i.state === "refus") && !busy && (
                <button
                  type="button"
                  onClick={() => setItems((all) => all.filter((x) => x.key !== i.key))}
                  className="inline-flex min-h-11 items-center text-xs text-muted hover:text-danger"
                >
                  Retirer ce fichier
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {toSave.length > 0 && (
        <Button type="button" disabled={busy} onClick={() => void save()} className="w-full sm:w-auto">
          {busy
            ? "Import en cours…"
            : `Importer ${[rows ? pluriel(rows, "enregistrement") : "", docs ? pluriel(docs, "document") : ""]
                .filter(Boolean)
                .join(" et ")}`}
        </Button>
      )}
      {done && saved.length > 0 && (
        <Alert tone="success" title="Historique importé">
          <Link href={historyHref} className="font-medium text-accent hover:underline">
            Voir l&apos;historique
          </Link>
        </Alert>
      )}
    </div>
  );
}

function FileBadge({ item }: { item: Item }) {
  if (item.state === "lecture") return <Badge tone="neutral">Lecture…</Badge>;
  if (item.state === "envoi") return <Badge tone="neutral">Import…</Badge>;
  if (item.state === "fait") return <Badge tone="success">Importé</Badge>;
  if (item.state === "refus") return <Badge tone="danger">Non importé</Badge>;
  if (ready(item)) return <Badge tone="success">Prêt</Badge>;
  return item.preview?.kind || item.preview?.mode === "deja" ? (
    <Badge tone="neutral">Déjà importé</Badge>
  ) : (
    <Badge tone="warning">À préciser</Badge>
  );
}

function FileSummary({
  item,
  preview: p,
  kinds,
  labels,
  disabled,
  onKind,
}: {
  item: Item;
  preview: ImportPreview;
  kinds: { code: string; label: string }[];
  labels: Record<string, string>;
  disabled: boolean;
  onKind: (kind: string) => void;
}) {
  if (p.mode === "deja") return <p className="text-muted">Ce fichier est déjà dans ALTAIR.</p>;
  return (
    <div className="space-y-2">
      <p className="text-muted">
        {[
          p.kind ? labels[p.kind] : null,
          p.period ? `du ${fr(p.period.from)} au ${fr(p.period.to)}` : null,
          p.mode === "document"
            ? "PDF gardé tel quel, sans détail ligne par ligne"
            : p.kind
              ? pluriel(p.fresh, "nouvel enregistrement", "nouveaux enregistrements")
              : null,
          p.duplicates ? `${p.duplicates} déjà là` : null,
          p.nonConform ? pluriel(p.nonConform, "non conforme", "non conformes") : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {/* Le registre ne se choisit que s'il n'est pas reconnu, ou si un PDF gardé tel quel a besoin d'être classé. */}
      {(!p.kind || (p.mode === "document" && !p.duplicates) || item.kind !== "") && (
        <Select
          aria-label={`Contenu ${deNom(item.file.name)}`}
          value={item.kind || (p.kind ?? "")}
          disabled={disabled}
          onChange={(e) => onKind(e.target.value)}
          className="h-11 w-full sm:w-72"
        >
          <option value="" disabled>
            Que contient ce fichier&nbsp;?
          </option>
          {kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      )}
      {p.sample.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-surface-2/60 p-2.5 text-xs text-muted" data-import-sample>
          {p.sample.map((r, n) => (
            <li key={n}>
              {fr(r.day)} {r.time ?? ""} · <span className="font-medium text-fg">{r.item}</span>
              {r.value || r.detail ? ` · ${r.value || r.detail}` : ""}
              {r.conform === false ? " · non conforme" : ""}
              {r.by ? ` · ${r.by}` : ""}
            </li>
          ))}
        </ul>
      )}
      {p.unreadableCount > 0 && (
        <details className="text-xs text-warning">
          <summary className="inline-flex min-h-11 cursor-pointer items-center">
            {pluriel(p.unreadableCount, "ligne illisible, non importée", "lignes illisibles, non importées")}
          </summary>
          <ul className="space-y-1">
            {p.unreadable.map((u) => (
              <li key={u.line}>
                Ligne {u.line} : {u.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
