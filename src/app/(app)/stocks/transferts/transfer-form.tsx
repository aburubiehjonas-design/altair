"use client";
import { showToast } from "@/components/ui/toast";
import { useActionState, useState } from "react";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ProductPicker } from "@/components/purchasing/product-picker";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { cancelTransferAction, createTransferAction, type TransferState } from "./actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: TransferState = { status: "idle", message: null };
type Item = { id: string; name: string; unit: string; units: string[] };

export function TransferForm({
  establishments,
  items,
  today,
}: {
  establishments: { id: string; name: string }[];
  items: Item[];
  today: string;
}) {
  const [s, a, p] = useActionState(sansCoupure(createTransferAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [rows, setRows] = useState<{ key: number; itemId: string }[]>([{ key: 0, itemId: "" }]);
  const byId = new Map(items.map((i) => [i.id, i]));
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="tr-from" required>
            Depuis
          </Label>
          <Select id="tr-from" name="fromEstablishmentId" required defaultValue={establishments[0]?.id}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="tr-to" required>
            Vers
          </Label>
          <Select id="tr-to" name="toEstablishmentId" required defaultValue={establishments[1]?.id}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="tr-date" required>
            Date
          </Label>
          <Input
            id="tr-date"
            name="transferDate"
            type="date"
            max={today}
            defaultValue={today}
            required
            aria-describedby="tr-date-hint"
          />
          <p id="tr-date-hint" className="mt-1 text-xs text-muted">
            Après le dernier inventaire validé des deux établissements.
          </p>
        </div>
      </div>
      <div className="space-y-2">
        {rows.map((r, i) => {
          const it = byId.get(r.itemId);
          return (
            <div key={r.key} className="grid items-center gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <ProductPicker
                label={`Produit ${i + 1}`}
                items={items}
                value={r.itemId}
                onChange={(itemId) => setRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, itemId } : x)))}
              />
              <Input aria-label={`Quantité ${i + 1}`} name="quantity" inputMode="decimal" placeholder="Quantité" />
              <Select aria-label={`Unité ${i + 1}`} name="unit" key={r.itemId} defaultValue={it?.unit}>
                {(it?.units ?? [""]).map((u) => (
                  <option key={u} value={u}>
                    {u || "—"}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                className="inline-flex h-10 items-center justify-center justify-self-start rounded-btn px-3 text-meta font-semibold text-muted hover:bg-surface-2 hover:text-fg"
                onClick={() => setRows((xs) => (xs.length > 1 ? xs.filter((x) => x.key !== r.key) : xs))}
              >
                Retirer
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="inline-flex h-8 items-center justify-center rounded-btn px-3 text-meta font-semibold text-accent hover:bg-accent-soft"
          onClick={() => setRows((xs) => [...xs, { key: Math.max(...xs.map((x) => x.key)) + 1, itemId: "" }])}
        >
          Ajouter un produit
        </button>
      </div>
      <div>
        <Label htmlFor="tr-comment">Commentaire</Label>
        <Input id="tr-comment" name="comment" maxLength={500} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="allowBeyondStock" className="h-4 w-4 accent-[var(--accent)]" /> Dépasser le stock
        connu (stock inconnu ou insuffisant dans l&apos;établissement de départ)
      </label>
      <Button type="submit" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer le transfert"}
      </Button>
      {s.status === "error" && <Alert tone="danger" title={s.message!} />}
    </form>
  );
}

/** Le formulaire disparaît une fois le transfert annulé : la confirmation s'affiche en bas de l'écran. */
const cancelTransferAloud: typeof cancelTransferAction = (prev, f) =>
  cancelTransferAction(prev, f).then((r) => {
    if (r.status === "success" && r.message) showToast(r.message, "ok", 9000);
    return r;
  });

export function CancelTransferForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelTransferAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  if (s.status === "success") return <Alert tone="success" title={s.message!} />;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <Label htmlFor="tr-reason" required>
        Motif de l&apos;annulation
      </Label>
      <Input id="tr-reason" name="reason" required minLength={3} maxLength={300} />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Annuler le transfert
      </Button>
      {s.status === "error" && <Alert tone="danger" title={s.message!} />}
    </form>
  );
}
