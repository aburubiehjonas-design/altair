"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import { useActionState, useMemo, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRevokeDropped } from "@/lib/react/use-object-urls";
import {
  addCreditPhotoAction,
  cancelCreditReceiptAction,
  closeCreditRequestAction,
  recordCreditReceiptAction,
  waiveCreditRemainderAction,
} from "./actions";
import { showToast } from "@/components/ui/toast";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { D } from "@/lib/finance/decimal";
import { Money, formatEUR } from "@/lib/finance/money";
import { DraftFound } from "@/components/ui/kept-draft";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { fr, idle, norm } from "./avoir-commun";
import { EnteteAvoir } from "./avoir-entete";
import { useDemandeAvoir, type CreditRequestProps, type DemandeAvoir } from "./avoir-etat";
import { LignesAvoir } from "./avoir-lignes";

export function CreditRequestForm(props: CreditRequestProps) {
  const { establishments, suppliers, items, reasons, defaults, receivedLines, reference, canAdjustStock } = props;
  const d = useDemandeAvoir(props);
  const { s, a, p, aSubmit, head, setHead, lines, draft, total, missing, removable, payload } = d;

  return (
    <form data-brouillon="" action={a} onSubmit={aSubmit} className="space-y-5">
      {draft.found && (
        <DraftFound
          title="Une demande commencée a été retrouvée sur cet appareil"
          onTake={d.reprendre}
          onDrop={draft.drop}
        />
      )}
      <input type="hidden" name="payload" value={payload} />
      <datalist id="cr-items">
        {items.map((i) => (
          <option key={i.id} value={i.name}>
            {i.unit}
          </option>
        ))}
      </datalist>
      {reference && (
        <Alert tone="info" title={reference}>
          Lignes proposées d&apos;après les écarts constatés : gardez celles à réclamer et ajustez quantités et prix.
        </Alert>
      )}
      <EnteteAvoir d={d} establishments={establishments} suppliers={suppliers} defaults={defaults} />

      <LignesAvoir d={d} reasons={reasons} receivedLines={receivedLines} />
      {canAdjustStock && removable.length > 0 && <RetourStock d={d} />}
      <div>
        <Label htmlFor="cr-comment">Commentaire au fournisseur</Label>
        <Input
          id="cr-comment"
          value={head.comment}
          onChange={(e) => setHead({ ...head, comment: e.target.value })}
          placeholder="Facultatif"
        />
      </div>
      {missing && !p && <p className="text-sm text-muted">{missing}</p>}
      <Button type="submit" disabled={p || !lines.length || !total || total.isZero()}>
        {p ? "Enregistrement…" : "Créer la demande d'avoir"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

/** Marchandise abîmée ou refusée : la sortir du stock avec la demande. */
function RetourStock({ d }: { d: DemandeAvoir }) {
  const { removeFromStock, setRemoveFromStock, removable } = d;
  return (
    <label className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4"
        checked={removeFromStock}
        onChange={(e) => setRemoveFromStock(e.target.checked)}
      />
      <span>
        <span className="font-medium">Retirer du stock / renvoyer au fournisseur</span>
        <br />
        <span className="text-xs text-muted">
          {removable.length} ligne{removable.length > 1 ? "s" : ""} (abîmé, non conforme, date courte, autre) :
          enregistrée{removable.length > 1 ? "s" : ""} en perte « retour fournisseur ». Si la demande est annulée, la
          marchandise revient dans le stock, sauf si un inventaire l&apos;a recompté depuis.
        </span>
      </span>
    </label>
  );
}

/** Le formulaire disparaît une fois l'action faite : la confirmation s'affiche en bas de l'écran, sinon personne ne la lisait. */
const aloud =
  (action: typeof closeCreditRequestAction): typeof closeCreditRequestAction =>
  (prev, f) =>
    action(prev, f).then((r) => {
      if (r.status === "success" && r.message) showToast(r.message, "ok", 9000);
      return r;
    });
const closeAloud = aloud(closeCreditRequestAction);
const cancelReceiptAloud = aloud(cancelCreditReceiptAction);
const waiveAloud = aloud(waiveCreditRemainderAction);

export function CloseCreditForm({ id, partial = false }: { id: string; partial?: boolean }) {
  const [s, a, p] = useActionState(sansCoupure(closeAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [mode, setMode] = useState<"refused" | "cancelled" | null>(null);
  if (!mode)
    return (
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setMode("refused")}>
          {partial ? "Le fournisseur refuse le reste" : "Le fournisseur refuse"}
        </Button>
        {!partial && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setMode("cancelled")}>
            Annuler la demande
          </Button>
        )}
      </div>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="outcome" value={mode} />
      <Input
        name="reason"
        aria-label={mode === "refused" ? "Réponse du fournisseur" : "Motif d'annulation"}
        placeholder={mode === "refused" ? "Réponse du fournisseur" : "Motif de l'annulation"}
        className="h-9 w-56 text-sm"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        {mode === "refused" ? "Enregistrer le refus" : "Confirmer l'annulation"}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>
        Retour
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

/** Ajouter une photo à la demande (appareil photo ou photo déjà prise), réduite avant l'envoi. */
export function CreditPhotoForm({ id }: { id: string }) {
  const [s, dispatch, pending] = useActionState(sansCoupure(addCreditPhotoAction, { uneFois: true }), idle);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  if (useChanged(s) && s.status === "success") {
    setPhoto(null);
    setPreview(null);
  }
  useRevokeDropped(useMemo(() => (preview ? [preview] : []), [preview]));
  const onFile = async (f: File) => {
    const b = await shrinkPhoto(f);
    // Date de la photo gardée : renvoyée après une coupure, elle est reconnue et n'est jointe qu'une fois.
    setPhoto(new File([b], "avoir.jpg", { type: b.type || "image/jpeg", lastModified: f.lastModified }));
    setPreview(URL.createObjectURL(b));
  };
  const submit = (fd: FormData) => {
    if (photo) fd.set("photo", photo);
    dispatch(fd);
  };
  return (
    <form action={submit} className="space-y-2" data-credit-photo-form>
      <input type="hidden" name="id" value={id} />
      {preview && (
        <Img src={preview} alt="Photo à joindre" className="h-16 w-16 rounded-xl border border-border object-cover" />
      )}
      <PhotoButtons
        onFile={(f) => void onFile(f)}
        take={preview ? "Reprendre la photo" : "Prendre une photo"}
        accept="image/*"
      />
      {photo && (
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Envoi…" : "Joindre la photo"}
        </Button>
      )}
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

/**
 * Noter un avoir reçu du fournisseur (audit Achats du 20/12/2026, AV-01) : numéro, date, montant HT. Le reste à récupérer est
 * proposé par défaut ; un montant plus petit laisse la demande ouverte (« Avoir partiel reçu »).
 */
export function CreditReceiptForm({
  id,
  remaining,
  minDate,
  prefill,
}: {
  id: string;
  remaining: string;
  minDate: string;
  /** Avoir lu dans Pennylane (lot 3) : numéro, date et montant HT proposés, à confirmer d'un clic. */
  prefill?: { key: string; number: string; date: string; amountHt: string | null };
}) {
  const [s, a, p] = useActionState(sansCoupure(recordCreditReceiptAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const fid = prefill ? `${id}-${prefill.key}` : id;
  // Audit Achats 21/12 (4 tours) : un montant au-delà de ce qui reste demandé (500 au lieu de 5,00) gonflait « l'argent
  // récupéré » sans un mot. Il reste possible (un avoir peut couvrir plus), mais demande un second appui.
  const [over, setOver] = useState<string | null>(null);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const raw = norm(String(new FormData(e.currentTarget).get("amount") ?? ""));
    const big = /^\d{1,13}(\.\d{1,2})?$/.test(raw) && new D(remaining).gt(0) && new D(raw).gt(remaining);
    if (big && over !== raw) {
      e.preventDefault();
      setOver(raw);
      return;
    }
    setOver(null);
    aSubmit(e);
  };
  return (
    <form
      action={a}
      onSubmit={onSubmit}
      className="grid grid-cols-2 gap-2"
      data-credit-receipt={prefill ? "pennylane" : ""}
    >
      <input type="hidden" name="id" value={id} />
      {prefill && <input type="hidden" name="note" value="Lu dans Pennylane" />}
      <div className="col-span-2">
        <Label htmlFor={`cr-n-${fid}`}>N° de l&apos;avoir</Label>
        <Input
          id={`cr-n-${fid}`}
          name="number"
          required
          maxLength={60}
          className="h-10"
          autoComplete="off"
          defaultValue={prefill?.number}
        />
      </div>
      <div>
        <Label htmlFor={`cr-d-${fid}`}>Date</Label>
        <Input
          id={`cr-d-${fid}`}
          name="date"
          type="date"
          required
          min={minDate}
          max={parisToday()}
          defaultValue={prefill?.date ?? parisToday()}
          className="h-10"
        />
      </div>
      <div>
        <Label htmlFor={`cr-a-${fid}`}>Montant HT</Label>
        <Input
          id={`cr-a-${fid}`}
          name="amount"
          inputMode="decimal"
          required
          defaultValue={prefill ? (prefill.amountHt ? fr(prefill.amountHt) : "") : fr(remaining)}
          className="num h-10 text-right"
        />
      </div>
      {over && (
        <p className="col-span-2 text-xs text-warning" role="status" data-credit-over>
          {formatEUR(Money.of(over))} dépasse ce qui reste demandé ({formatEUR(Money.of(remaining))}). Vérifiez le
          montant de l&apos;avoir, puis appuyez à nouveau pour le noter.
        </p>
      )}
      <Button type="submit" size="sm" disabled={p} className="col-span-2 h-10">
        {over ? `Noter ${formatEUR(Money.of(over))}` : prefill ? "Noter cet avoir" : "Noter l'avoir"}
      </Button>
      {s.message && (
        <p className={`col-span-2 text-xs ${s.status === "error" ? "text-danger" : "text-success"}`} role="status">
          {s.message}
        </p>
      )}
    </form>
  );
}

/** Retirer un avoir noté par erreur (motif obligatoire, l'avoir reste visible barré dans l'historique). */
export function CancelReceiptForm({ receiptId }: { receiptId: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelReceiptAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="text-xs text-muted hover:text-danger" onClick={() => setOpen(true)}>
        Retirer
      </button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="receiptId" value={receiptId} />
      <Input name="reason" aria-label="Motif" placeholder="Motif" required minLength={3} className="h-8 w-44 text-xs" />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Retirer
      </Button>
      {s.status === "error" && (
        <span role="alert" className="text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Accepter l'avoir partiel comme solde : décision d'un responsable, avec un motif. */
export function WaiveRemainderForm({ id, remaining }: { id: string; remaining: string }) {
  const [s, a, p] = useActionState(sansCoupure(waiveAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Solder sans le reste ({remaining})
      </Button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label="Pourquoi le reste n'est plus réclamé"
        placeholder="Pourquoi le reste n'est plus réclamé"
        required
        minLength={3}
        className="h-9 w-64 text-sm"
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Solder la demande
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Retour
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
