"use client";
import { HolidayDelivery } from "./holiday-delivery";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { startTransition, useActionState, useState } from "react";
import {
  cancelOrderAction,
  createOrderAction,
  reorderAction,
  rescheduleOrderAction,
  scanDeliveryNoteAction,
  type OrderState,
} from "./actions";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { Result, idle } from "./formulaire-commun";

export function NewOrderForm({
  establishments,
  suppliers,
  defaults,
}: {
  establishments: { id: string; name: string }[];
  /** `delivery` : première livraison possible selon ses jours, son délai et son heure limite. */
  suppliers: { id: string; name: string; cutoff: string | null; lead: number | null; delivery: string }[];
  defaults: { establishmentId: string; supplierId: string; expectedDate: string; today: string };
}) {
  const [s, a, p] = useActionState(sansCoupure(createOrderAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [sup, setSup] = useState(defaults.supplierId);
  const cur = suppliers.find((x) => x.id === sup);
  // Date proposée d'après les jours de livraison et le délai du fournisseur choisi, tant que la personne n'a pas tapé la sienne.
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const date = typedDate ?? cur?.delivery ?? defaults.expectedDate;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="o-sup" required>
            Fournisseur
          </Label>
          <Select id="o-sup" name="supplierId" required value={sup} onChange={(e) => setSup(e.target.value)}>
            <option value="">Choisir un fournisseur…</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          {cur && (cur.cutoff || cur.lead !== null) && (
            <p className="mt-1 text-xs text-muted">
              {cur.cutoff ? `Commande avant ${cur.cutoff}` : ""}
              {cur.cutoff && cur.lead !== null ? " · " : ""}
              {cur.lead !== null ? `livraison en ${cur.lead} j` : ""}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="o-est" required>
            Établissement
          </Label>
          <Select id="o-est" name="establishmentId" defaultValue={defaults.establishmentId}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="o-date" required>
            Livraison souhaitée le
          </Label>
          <Input
            id="o-date"
            type="date"
            name="expectedDate"
            value={date}
            onChange={(e) => setTypedDate(e.target.value)}
            min={defaults.today}
            required
          />
          <HolidayDelivery date={date} />
        </div>
        <div>
          <Label htmlFor="o-comment">Commentaire pour le fournisseur</Label>
          <Input id="o-comment" name="comment" placeholder="Ex. livrer avant 10 h" />
        </div>
      </div>
      <Button type="submit" disabled={p || !suppliers.length}>
        {p ? "Création…" : "Continuer"}
      </Button>
      <Result s={s} />
    </form>
  );
}

export function CancelOrderForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelOrderAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Annuler la commande
      </Button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label="Motif d'annulation"
        placeholder="Motif de l'annulation"
        className="h-9 w-56 text-sm"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Confirmer l&apos;annulation
      </Button>
      {s.message && (
        <span
          role={s.status === "error" ? "alert" : "status"}
          className={`text-xs ${s.status === "error" ? "text-danger" : "text-success"}`}
        >
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Le fournisseur a prévenu qu'il livrerait un autre jour. */
export function RescheduleForm({ id, expectedDate, today }: { id: string; expectedDate: string; today: string }) {
  const [s, action, pending] = useActionState(sansCoupure(rescheduleOrderAction), idle);
  const actionSubmit = useKeptSubmit(s, action);
  const start = expectedDate < today ? "" : expectedDate;
  const [date, setDate] = useState(start);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-2" data-reschedule-form>
      <input type="hidden" name="id" value={id} />
      <div>
        <Label htmlFor="rs-date" required>
          Le fournisseur livre un autre jour ?
        </Label>
        <Input
          id="rs-date"
          name="expectedDate"
          type="date"
          required
          min={today}
          className="sm:max-w-56"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <HolidayDelivery date={date} />
      </div>
      <Button type="submit" variant="secondary" size="sm" disabled={pending || !date || date === expectedDate}>
        {pending ? "Enregistrement…" : "Changer le jour de livraison"}
      </Button>
      <Result s={s} />
    </form>
  );
}

/** Commander à nouveau : mêmes produits et quantités, derniers prix connus, nouveau brouillon à vérifier avant validation. */
export function ReorderForm({ id, defaultDate, today }: { id: string; defaultDate: string; today: string }) {
  const [s, action, pending] = useActionState(sansCoupure(reorderAction, { uneFois: true }), idle);
  const [date, setDate] = useState(defaultDate);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-2" data-reorder-form>
      <input type="hidden" name="id" value={id} />
      <div>
        <Label htmlFor="ro-date" required>
          Livraison souhaitée
        </Label>
        <Input
          id="ro-date"
          name="expectedDate"
          type="date"
          required
          min={today}
          className="sm:max-w-56"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <HolidayDelivery date={date} />
      </div>
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>
        {pending ? "Préparation…" : "Commander à nouveau"}
      </Button>
      <Result s={s} />
    </form>
  );
}

const NOTE_PHOTO = { maxSide: 2000, quality: 0.85 };
/** Photo prise de travers : redressée sur l'appareil, puis relue une seule fois. Coupure de réseau : voir `sansCoupure`. */
const readNote = (p: OrderState, f: FormData): Promise<OrderState> =>
  scanDeliveryNoteAction(p, f).then(async (r) => {
    const photo = f.get("file");
    if (!r?.turn || !(photo instanceof File)) return r;
    const upright = await shrinkPhoto(photo, { ...NOTE_PHOTO, turn: r.turn });
    // Navigateur incapable de la tourner : elle part telle quelle, et le refus est enregistré comme d'habitude.
    if (upright !== photo)
      f.set("file", new File([upright], photo.name, { type: "image/jpeg", lastModified: photo.lastModified }));
    f.set("redressee", "1");
    return scanDeliveryNoteAction(p, f);
  });

export function DeliveryNoteForm({
  orderId,
  hasScan,
  nextPage = false,
}: {
  orderId: string;
  hasScan: boolean;
  /** Ajoute une page au bon déjà lu au lieu de le remplacer. */
  nextPage?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(readNote, { uneFois: true }), idle);
  const [busy, setBusy] = useState(false);
  const onFile = async (f: File) => {
    setBusy(true);
    const blob = f.type.startsWith("image/") ? await shrinkPhoto(f, NOTE_PHOTO) : f;
    const fd = new FormData();
    fd.set("id", orderId);
    if (nextPage) fd.set("page", "suivante");
    fd.set(
      "file",
      blob === f ? f : new File([blob], "bon-de-livraison.jpg", { type: blob.type, lastModified: f.lastModified }),
    );
    startTransition(() => a(fd));
    setBusy(false);
  };
  return (
    <div className="space-y-2" data-delivery-note-form>
      <PhotoButtons
        main={!hasScan}
        onFile={(f) => void onFile(f)}
        busy={p || busy ? "Lecture en cours…" : null}
        message={s.message}
        take={
          nextPage
            ? "Photographier la page suivante"
            : hasScan
              ? "Reprendre le bon depuis le début"
              : "Photographier le bon de livraison"
        }
        choose={
          nextPage ? "Ajouter une page" : hasScan ? "Remplacer par un autre fichier" : "Choisir une photo ou un PDF"
        }
        accept="image/jpeg,image/png,image/webp,application/pdf"
      />
      {!hasScan && (
        <p className="text-xs text-muted">
          Photo à plat, en entier et nette, ou PDF. ALTAIR lit chaque ligne et la compare à la commande : manquants,
          quantités et prix au centime. Un bon de plusieurs pages se photographie page après page.
        </p>
      )}
      <Result s={s} />
    </div>
  );
}
