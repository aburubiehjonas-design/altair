"use client";
import { useActionState, useState } from "react";
import { previewPriceListAction, type PriceImportState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useChanged } from "@/lib/react/use-changed";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { MESSAGE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { PriceDrop, READ_PHOTO } from "./price-drop";
import { PricePreview } from "./price-preview";

const idle: PriceImportState = { status: "idle" };
// Tour 16 (v0.875) : une coupure de réseau pendant la lecture du fichier affiche un message au lieu de la page d'erreur.
const readList = (p: PriceImportState, f: FormData): Promise<PriceImportState> =>
  envoiSansCoupure(previewPriceListAction(p, f), { status: "error" as const, message: MESSAGE_COUPURE }, f);
/** Photo prise de travers : redressée sur l'appareil, puis relue une seule fois. */
const previewSansCoupure = async (p: PriceImportState, f: FormData): Promise<PriceImportState> => {
  const r = await readList(p, f);
  const photo = f.get("file");
  if (r.status !== "error" || !r.turn || !(photo instanceof File)) return r;
  const upright = await shrinkPhoto(photo, { ...READ_PHOTO, turn: r.turn });
  if (upright === photo) return r;
  f.set("file", new File([upright], photo.name, { type: "image/jpeg" }));
  return readList(p, f);
};

/** `baseSupplierId` (v0.238) : la mercuriale met à jour la Base Achats ALTAIR (fournisseur de la base) et tous les restaurants. */
/** `accounts` (v0.302) : établissements abonnés ; ceux cochés reçoivent leurs propres prix, aucun = prix de la base pour tous. */
/** `suppliers` (v0.4xx, Mercuriales › Importer) : choix du fournisseur dans le formulaire, « Reconnaître tout seul » par défaut. */
export function PriceImportForm({
  supplierId,
  today,
  thresholdPct,
  baseSupplierId = null,
  accounts = [],
  usedBy = [],
  suppliers = null,
}: {
  supplierId: string;
  today: string;
  thresholdPct: string;
  baseSupplierId?: string | null;
  accounts?: { id: string; name: string }[];
  usedBy?: string[];
  suppliers?: { id: string; name: string }[] | null;
}) {
  const [s, a, p] = useActionState(previewSansCoupure, idle);
  const aSubmit = useKeptSubmit(s, a);
  // Chaque lecture repart de zéro : le même fichier relu (autre colonne de prix, fichier corrigé) gardait les cases d'avant,
  // et la confirmation « bonne colonne » restait cochée.
  const [reading, setReading] = useState(0);
  if (useChanged(s)) setReading((n) => n + 1);
  return (
    <div className="space-y-5">
      <form action={a} onSubmit={aSubmit} className="space-y-3">
        {suppliers ? (
          <div data-price-supplier>
            <Label htmlFor="t-supplier">Fournisseur</Label>
            <Select id="t-supplier" name="supplierId" defaultValue={supplierId} className="sm:max-w-sm">
              <option value="">Reconnaître tout seul</option>
              {suppliers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="supplierId" value={supplierId} />
        )}
        {baseSupplierId && <input type="hidden" name="baseSupplierId" value={baseSupplierId} />}
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <PriceDrop reading={p} />
          <div>
            <Label htmlFor="t-date" required>
              Prix applicables au
            </Label>
            <Input id="t-date" name="effectiveDate" type="date" defaultValue={today} required />
          </div>
        </div>
        {baseSupplierId && accounts.length > 0 && (
          <fieldset className="rounded-xl border border-border p-3" data-price-accounts>
            <legend className="px-1 text-sm font-medium">Pour quel(s) établissement(s) ?</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {accounts.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="account" value={c.id} className="h-4 w-4 accent-[var(--accent)]" />
                  {c.name}
                  {usedBy.includes(c.id) ? (
                    ""
                  ) : (
                    <span className="text-xs text-muted">(ne l&apos;utilise pas encore)</span>
                  )}
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">
              Cochés : seuls leurs prix changent, et un nouveau prix leur est réservé. Aucun coché : prix de la base,
              pour tous les établissements qui n&apos;ont pas leur propre prix.
            </p>
          </fieldset>
        )}
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <legend className="mb-1 text-xs text-muted">Les prix du fichier sont</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="basis" value="unit" defaultChecked className="h-4 w-4 accent-[var(--accent)]" />{" "}
            par unité de stock (kg, L, pièce…)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="basis" value="pack" className="h-4 w-4 accent-[var(--accent)]" /> par colis
            (divisés par le contenu du colis)
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="t-col" className="text-xs text-muted">
            Photo ou PDF avec plusieurs prix par ligne : lire
          </label>
          <select
            id="t-col"
            name="priceColumn"
            defaultValue=""
            className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
            data-price-column
          >
            <option value="">la dernière colonne de prix</option>
            <option value="1">la 1re colonne de prix</option>
            <option value="2">la 2e colonne de prix</option>
            <option value="3">la 3e colonne de prix</option>
          </select>
        </div>
        <Button type="submit" size="sm" disabled={p} data-price-read>
          {p ? "Lecture…" : "Lire le fichier"}
        </Button>
        {s.status === "error" && <Alert tone="danger" title={s.message} />}
      </form>
      {s.status === "preview" && (
        <PricePreview
          key={reading}
          supplierId={s.supplierId}
          baseSupplierId={baseSupplierId}
          state={s}
          thresholdPct={thresholdPct}
        />
      )}
    </div>
  );
}
