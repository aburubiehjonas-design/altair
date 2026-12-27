"use client";
import { useActionState, useState } from "react";
import { ProductPicker } from "@/components/purchasing/product-picker";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { showToast } from "@/components/ui/toast";
import { deNom } from "@/lib/format/lieu";
import { LOSS_QUEUE_KEY, addLoss } from "@/lib/purchasing/loss-queue";
import { PACK_UNIT } from "@/lib/purchasing/loss-units";
import { useChanged } from "@/lib/react/use-changed";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { CLE_ENVOI, MESSAGE_COUPURE, sansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";
import { idle, Result, type Opt } from "./form-result";
import { cancelLossAction, recordLossAction, type ProductState } from "./product-actions";

const COMPATIBLE: Record<string, string[]> = { kg: ["kg", "g"], g: ["g", "kg"], L: ["L", "cl"], cl: ["cl", "L"] };

const sendLoss = sansCoupure(recordLossAction, { uneFois: true, attente: () => 20_000 });
/** Perte gardée sur l'appareil ; stockage plein ou refusé : `prev`, la saisie reste à l'écran. */
function keepLoss(prev: ProductState, f: FormData, label: string, tried: boolean): ProductState {
  const kept = f.get(CLE_ENVOI);
  const next = addLoss(readStored(LOSS_QUEUE_KEY), {
    key: typeof kept === "string" ? kept : crypto.randomUUID(),
    label,
    fields: [...f.entries()].filter((x): x is [string, string] => typeof x[1] === "string"),
    account: compteOuvert() ?? undefined,
    ...(tried ? { triedAt: Date.now() } : {}),
  });
  if (next) writeStored(LOSS_QUEUE_KEY, next);
  return next && readStored(LOSS_QUEUE_KEY) === next
    ? {
        status: "success",
        message: `${tried ? "Envoi impossible" : "Pas de réseau"} : perte gardée sur cet appareil, elle partira toute seule.`,
      }
    : { ...prev, status: "error", message: MESSAGE_COUPURE };
}

export function LossForm({
  establishments,
  items,
  reasons,
  defaults,
}: {
  establishments: { id: string; name: string }[];
  /** Unités proposées (AC-16) : unité de stock, contenance (cl, g…) et colis. */
  items: { id: string; name: string; unit: string; units?: { value: string; label: string }[] }[];
  reasons: readonly Opt[];
  defaults: { establishmentId: string; lossDate: string; itemId?: string; reason?: string; quantity?: string };
}) {
  const [itemId, setItemId] = useState(defaults.itemId ?? "");
  const label = (f: FormData) =>
    `${items.find((i) => i.id === f.get("itemId"))?.name ?? "Produit"} · ${String(f.get("quantity"))} ${String(f.get("unit"))}`;
  const [s, a, p] = useEnvoiGarde(async (prev: ProductState, f: FormData): Promise<ProductState> => {
    // Hors ligne : rien ne part, la perte attend sur l'appareil (KeptLosses l'envoie).
    if (!navigator.onLine) return keepLoss(prev, f, label(f), false);
    const r = await sendLoss(prev, f);
    return r.status === "error" && estMessageCoupure(r.message) ? keepLoss(r, f, label(f), true) : r;
  }, idle);
  const aSubmit = useKeptSubmit(s, a, { offline: true });
  const [qty, setQty] = useState(defaults.quantity ?? "");
  if (useChanged(s) && s.status === "success") {
    setQty("");
  }
  const item = items.find((i) => i.id === itemId);
  const units = item ? (item.units ?? (COMPATIBLE[item.unit] ?? [item.unit]).map((u) => ({ value: u, label: u }))) : [];
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {establishments.length > 1 ? (
          <div>
            <Label htmlFor="l-est" required>
              Établissement
            </Label>
            <Select id="l-est" name="establishmentId" defaultValue={defaults.establishmentId}>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="establishmentId" value={defaults.establishmentId} />
        )}
        <div>
          <Label htmlFor="l-date" required>
            Date
          </Label>
          <Input id="l-date" type="date" name="lossDate" defaultValue={defaults.lossDate} required />
        </div>
      </div>
      <div>
        <Label htmlFor="l-item" required>
          Produit
        </Label>
        <ProductPicker
          id="l-item"
          items={items.map((i) => ({ id: i.id, name: i.name }))}
          value={itemId}
          onChange={setItemId}
          initial={defaults.itemId}
          required
        />
      </div>
      <div className="grid grid-cols-[1fr_6rem] items-end gap-3">
        <div>
          <Label htmlFor="l-qty" required>
            Quantité perdue
          </Label>
          <Stepper id="l-qty" name="quantity" label="Quantité perdue" value={qty} onChange={setQty} />
        </div>
        <div>
          <Label htmlFor="l-unit" required>
            Unité
          </Label>
          <input type="hidden" name="colisLu" value={units.find((u) => u.value === PACK_UNIT)?.label ?? ""} />
          <Select id="l-unit" name="unit" key={itemId} defaultValue={item?.unit}>
            {units.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="l-reason" required>
          Motif
        </Label>
        <Select id="l-reason" name="reason" defaultValue={defaults.reason}>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="l-comment">Commentaire</Label>
        <Input id="l-comment" name="comment" placeholder="Facultatif" />
      </div>
      {!items.length && (
        <p className="text-xs text-muted">
          Créez d&apos;abord un produit dans Stock : il pourra ensuite être choisi ici.
        </p>
      )}
      <Button type="submit" size="sm" disabled={p || !items.length}>
        {p ? "Enregistrement…" : "Déclarer la perte"}
      </Button>
      <Result s={s} />
    </form>
  );
}

/** La ligne perd son formulaire une fois annulée : la confirmation s'affiche en bas de l'écran, sinon personne ne la lisait. */
const cancelLossAloud: typeof cancelLossAction = (prev, f) =>
  cancelLossAction(prev, f).then((r) => {
    if (r.status === "success" && r.message) showToast(r.message, "ok", 9000);
    return r;
  });

export function CancelLossForm({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelLossAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 px-1 text-xs text-muted hover:text-danger lg:min-h-0"
      >
        Annuler<span className="sr-only"> la perte {deNom(name)}</span>
      </button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label={`Motif d'annulation de la perte ${deNom(name)}`}
        autoFocus
        placeholder="Motif"
        className="h-8 w-36 text-xs"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Confirmer
      </Button>
      {s.status === "error" && (
        <span role="alert" className="text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}
