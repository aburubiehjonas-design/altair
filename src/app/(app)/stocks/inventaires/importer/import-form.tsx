"use client";
import { FileDrop } from "@/components/purchasing/file-drop";
import { useActionState, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Input, Label, Select } from "@/components/ui/primitives";
import { PhoneTable } from "@/components/ui/phone-table";
import { SearchHits, type SearchOption } from "@/components/purchasing/search-hits";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { applyInventoryImportAction, previewInventoryImportAction, type ApplyState, type ImportState } from "./actions";
import type { ApplyImportInput, ImportPreviewRow, ImportStatus } from "@/lib/services/purchasing/inventory-import";
import { importedStock, type ImportedItem } from "@/lib/purchasing/imported-stock";
import { useChanged } from "@/lib/react/use-changed";
import { pluriel } from "@/lib/format/pluriel";
import { MESSAGE_COUPURE, envoiSansCoupure, sansCoupure } from "@/lib/web/coupure-reseau";

// Tour 16 (v0.875) : une coupure de réseau pendant la lecture du fichier affiche un message au lieu de la page d'erreur.
const previewSansCoupure = (p: ImportState, f: FormData) =>
  envoiSansCoupure(previewInventoryImportAction(p, f), { status: "error" as const, message: MESSAGE_COUPURE }, f);

const TONE: Record<ImportStatus, "success" | "info" | "warning" | "danger" | "neutral"> = {
  ok: "success",
  converti: "info",
  a_creer: "info",
  non_reconnu: "warning",
  non_compte: "neutral",
  quantite_illisible: "danger",
  unite_incompatible: "danger",
  doublon: "neutral",
};
const LABEL: Record<ImportStatus, string> = {
  ok: "Reconnu",
  converti: "Unité convertie",
  a_creer: "Produit créé à l'import",
  non_reconnu: "Non reconnu",
  non_compte: "Non compté",
  quantite_illisible: "Quantité illisible",
  unite_incompatible: "Unité incompatible",
  doublon: "Additionné",
};
const fr = (v: string | null) => (v === null ? "—" : v.replace(".", ","));
const CATEGORY = { food: "alimentaire", beverage: "boisson", cleaning_maintenance: "entretien" } as const;
type PickItem = ImportedItem & { id: string };
type Choice = { include: boolean; itemId: string | null; create: boolean };

export function InventoryImportForm({
  establishments,
  defaultEstablishmentId,
  today,
  defaultDate,
  items,
}: {
  establishments: { id: string; name: string }[];
  defaultEstablishmentId: string;
  today: string;
  defaultDate: string;
  items: PickItem[];
}) {
  const [s, a, p] = useActionState(previewSansCoupure, { status: "idle" } as ImportState);
  const aSubmit = useKeptSubmit(s, a);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  /** Fichier choisi ou déposé : lu aussitôt, comme pour les prix d'un fournisseur. */
  const chosen = () => {
    const f = input.current?.files?.[0];
    if (!f) return;
    setName(f.name);
    input.current!.form?.requestSubmit();
  };
  // Chaque lecture repart de zéro : un fichier corrigé, au même nom et au même nombre de lignes, gardait les produits choisis
  // pour l'ancien, donc des quantités rangées sur le mauvais produit.
  const [reading, setReading] = useState(0);
  if (useChanged(s)) setReading((n) => n + 1);
  return (
    <div className="space-y-6">
      <form action={a} onSubmit={aSubmit} className="space-y-3">
        <div>
          <Label htmlFor="i-file" required>
            Fichier d&apos;inventaire
          </Label>
          <FileDrop
            htmlFor="i-file"
            name={name}
            reading={p}
            hint="ou touchez pour choisir un fichier Excel, CSV ou PDF"
            onFiles={(f) => {
              if (!input.current || !f.length) return;
              input.current.files = f;
              chosen();
            }}
          />
          <input
            ref={input}
            id="i-file"
            type="file"
            name="file"
            accept=".xlsx,.csv,.txt,.pdf"
            required
            className="sr-only"
            onChange={chosen}
          />
        </div>
        <Button type="submit" disabled={p}>
          {p ? "Lecture…" : "Lire le fichier"}
        </Button>
      </form>
      {s.status === "error" && <Alert tone="danger" title={s.message} />}
      {s.status === "preview" && (
        <Preview
          key={reading}
          state={s}
          establishments={establishments}
          defaultEstablishmentId={defaultEstablishmentId}
          today={today}
          defaultDate={defaultDate}
          items={items}
        />
      )}
    </div>
  );
}

/**
 * Produit d'une ligne du fichier. La liste ne porte que les choix utiles à la ligne : avec 300 lignes et 1 000 produits, une
 * liste complète par ligne faisait 300 000 options et bloquait le téléphone plusieurs secondes à chaque geste.
 */
function RowProduct({
  row,
  choice,
  item,
  options,
  onChoose,
}: {
  row: ImportPreviewRow;
  choice: Choice;
  item: { id: string; name: string; unit: string } | null;
  options: readonly SearchOption[];
  onChoose: (c: Partial<Choice>) => void;
}) {
  const [searching, setSearching] = useState(false);
  return (
    <div className="w-64 max-w-full space-y-2">
      <Select
        aria-label={`Produit pour ${row.label}`}
        value={searching ? "__search" : (choice.itemId ?? (choice.create ? "__create" : ""))}
        onChange={(e) => {
          const v = e.target.value;
          setSearching(v === "__search");
          if (v === "__search") return;
          onChoose(
            v === "__create"
              ? { itemId: null, create: true, include: true }
              : { itemId: v || null, create: false, include: !!v },
          );
        }}
        className="h-9 text-meta"
      >
        <option value="">Ne pas importer</option>
        {row.create && (
          <option value="__create">
            Créer « {row.label} » ({row.create.unit}, {CATEGORY[row.create.category]})
          </option>
        )}
        {item && (
          <option value={item.id}>
            {item.name} ({item.unit})
          </option>
        )}
        <option value="__search">Choisir un autre produit…</option>
      </Select>
      {searching && (
        <SearchHits
          label={`Rechercher le produit pour ${row.label}`}
          noun="produit"
          options={options}
          onChoose={(id) => {
            setSearching(false);
            onChoose({ itemId: id, create: false, include: true });
          }}
        />
      )}
    </div>
  );
}

function Preview({
  state,
  establishments,
  defaultEstablishmentId,
  today,
  defaultDate,
  items,
}: {
  state: Extract<ImportState, { status: "preview" }>;
  establishments: { id: string; name: string }[];
  defaultEstablishmentId: string;
  today: string;
  defaultDate: string;
  items: PickItem[];
}) {
  const [s, a, p] = useActionState(sansCoupure(applyInventoryImportAction, { uneFois: true }), {
    status: "idle",
    message: null,
  } as ApplyState);
  const aSubmit = useKeptSubmit(s, a);
  const [est, setEst] = useState(defaultEstablishmentId);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(defaultEstablishmentId)) setEst(defaultEstablishmentId);
  const [date, setDate] = useState(defaultDate);
  const [choices, setChoices] = useState<Choice[]>(() =>
    state.rows.map((r) => ({
      include: r.quantity !== null && (r.itemId !== null || r.create !== null) && r.status !== "unite_incompatible",
      itemId: r.itemId,
      create: r.status === "a_creer",
    })),
  );
  const byId = useMemo(() => new Map(items.map((x) => [x.id, x])), [items]);
  const options = useMemo(() => items.map((x) => ({ value: x.id, name: x.name, hint: x.unit })), [items]);
  const set = (i: number, c: Partial<Choice>) => setChoices((x) => x.map((y, k) => (k === i ? { ...y, ...c } : y)));
  /** Quantité à enregistrer : un produit choisi à la main la reçoit convertie dans sa propre unité de stock. */
  const stockOf = (r: ImportPreviewRow, c: Choice): { quantity: string | null; why: string | null } => {
    const it = c.itemId && c.itemId !== r.itemId ? byId.get(c.itemId) : null;
    if (it && r.readQuantity !== null) return importedStock(it, r.readQuantity, r.rawUnit);
    return { quantity: r.quantity, why: null };
  };
  const usable = (r: ImportPreviewRow, c: Choice) =>
    c.include && stockOf(r, c).quantity !== null && (c.itemId !== null || (c.create && r.create !== null));
  const lines = state.rows.flatMap<ApplyImportInput["lines"][number]>((r, i) => {
    const c = choices[i]!;
    if (!usable(r, c)) return [];
    return c.itemId
      ? [
          {
            itemId: c.itemId,
            quantity: stockOf(r, c).quantity!,
            unit: (c.itemId === r.itemId ? r.itemUnit : byId.get(c.itemId)?.unit) ?? undefined,
          },
        ]
      : [
          {
            create: { name: r.label, unit: r.create!.unit, category: r.create!.category, priceHt: r.create!.priceHt },
            quantity: r.quantity!,
          },
        ];
  });
  const counts = {
    kept: lines.length,
    toCreate: state.rows.filter((r, i) => usable(r, choices[i]!) && !choices[i]!.itemId).length,
    skipped: state.rows.length - lines.length,
  };
  const payload = JSON.stringify({ establishmentId: est, countDate: date, fileName: state.fileName, lines });
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-import-preview>
      <p className="text-sm text-muted">
        {state.fileName} · {state.rows.length} ligne{state.rows.length > 1 ? "s" : ""} lue
        {state.rows.length > 1 ? "s" : ""}
        {state.headerLine
          ? ` (en-tête ligne ${state.headerLine} : ${[state.columns.name, state.columns.quantity, state.columns.unit].filter(Boolean).join(", ")})`
          : " (lignes libres du PDF)"}
      </p>
      <div className="overflow-x-auto rounded-xl border border-border px-3 sm:px-0">
        <PhoneTable className="w-full text-sm" roomy>
          <thead className="bg-surface-2/70 text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2">Garder</th>
              <th className="px-3 py-2">Ligne du fichier</th>
              <th className="px-3 py-2 text-right">Quantité lue</th>
              <th className="px-3 py-2">Produit ALTAIR</th>
              <th className="px-3 py-2 text-right">En stock</th>
              <th className="px-3 py-2">État</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {state.rows.map((r, i) => {
              const c = choices[i]!;
              const it = c.itemId ? byId.get(c.itemId) : null;
              const chosen = c.itemId && c.itemId !== r.itemId ? stockOf(r, c) : null;
              const stock = chosen ?? { quantity: r.quantity, why: null };
              return (
                <tr key={i} className={usable(r, c) ? "" : "bg-surface-2/40 text-muted"}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Garder ${r.label}`}
                      checked={c.include}
                      disabled={stock.quantity === null}
                      onChange={(e) => set(i, { include: e.target.checked })}
                      className="h-5 w-5"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-medium text-fg">{r.label}</span>
                    <span className="block text-xs text-muted">ligne {r.line}</span>
                  </td>
                  <td className="num px-3 py-2 text-right">
                    {r.rawQuantity} {r.rawUnit ?? ""}
                  </td>
                  <td className="col-span-full px-3 py-2">
                    <RowProduct row={r} choice={c} item={it ?? null} options={options} onChoose={(x) => set(i, x)} />
                    {r.matchedBy === "ressemblance" && c.itemId === r.itemId && (
                      <span className="block text-xs text-warning">Rapproché par ressemblance : vérifiez.</span>
                    )}
                  </td>
                  <td className="num px-3 py-2 text-right">
                    {stock.quantity === null
                      ? "—"
                      : `${fr(stock.quantity)} ${(chosen ? it?.unit : (r.itemUnit ?? r.create?.unit)) ?? ""}`}
                  </td>
                  <td className="px-3 py-2">
                    {chosen && r.readQuantity !== null ? (
                      <>
                        <Badge tone={chosen.quantity === null ? "danger" : "success"}>
                          {chosen.quantity === null ? "Unité incompatible" : "Choisi à la main"}
                        </Badge>
                        {chosen.why && <span className="block text-xs text-muted">{chosen.why}</span>}
                      </>
                    ) : (
                      <>
                        {/* Nom de rayon, produit non compté : rien n'est illisible (C03-300). */}
                        {r.status === "quantite_illisible" && !r.rawQuantity ? (
                          <Badge tone="neutral">Sans quantité</Badge>
                        ) : (
                          <Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge>
                        )}
                        {r.note && <span className="block text-xs text-muted">{r.note}</span>}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </PhoneTable>
      </div>
      <input type="hidden" name="payload" value={payload} />
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="i-est" required>
            Établissement
          </Label>
          <Select id="i-est" value={est} onChange={(e) => setEst(e.target.value)} className="h-11">
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="i-date" required>
            Date du comptage
          </Label>
          <Input
            id="i-date"
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className="h-11"
          />
        </div>
        <Button type="submit" disabled={p || !lines.length}>
          {p ? "Création…" : `Créer l'inventaire en brouillon (${counts.kept} produit${counts.kept > 1 ? "s" : ""})`}
        </Button>
      </div>
      {!lines.length && (
        <p className="text-xs text-muted">Aucune ligne à garder : reliez au moins une ligne à un produit.</p>
      )}
      <p className="text-xs text-muted">
        {counts.toCreate
          ? `${pluriel(counts.toCreate, "produit")} ${counts.toCreate > 1 ? "seront créés" : "sera créé"}. `
          : ""}
        {counts.skipped ? `${pluriel(counts.skipped, "ligne ignorée")}. ` : ""}L&apos;inventaire est créé en brouillon :
        relisez-le, puis validez-le. Une fois validé, il est figé et ne peut plus être modifié.
      </p>
      {s.status === "error" && <Alert tone="danger" title={s.message ?? "Erreur"} />}
    </form>
  );
}
