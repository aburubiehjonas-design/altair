"use client";
import { isUnpriced } from "@/lib/purchasing/unpriced-note";
import { unitCount } from "@/lib/format/quantite";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { AlertTriangle } from "lucide-react";
import { Button, CODE_INPUT, Input } from "@/components/ui/primitives";
import { D, formatUnitPrice } from "@/lib/finance";
import { type ReceptionExtra as Extra } from "@/lib/purchasing/reception-draft";
import { numberFault } from "@/components/purchasing/number-fault";
import { fmtQ, norm, okNum } from "./formulaire-commun";
import { type Reception, type ReceptionLine } from "./reception-etat";

/** Valeurs d'un produit dans sa fenêtre, et ses écarts avec la commande. */
function champs({ vals, extra, setVals, setExtra }: Reception, l: ReceptionLine) {
  const v = vals[l.id]!,
    x = extra[l.id] ?? {};
  const setV = (patch: Partial<{ q: string; p: string }>) =>
    setVals((y) => ({ ...y, [l.id]: { ...y[l.id]!, ...patch } }));
  const setX = (patch: Partial<Extra>) => setExtra((y) => ({ ...y, [l.id]: { ...(y[l.id] ?? {}), ...patch } }));
  const q = okNum(v.q) ? new D(norm(v.q)) : null,
    pr = okNum(v.p) ? new D(norm(v.p)) : null;
  const diffQ = q ? q.minus(l.quantity) : null,
    diffP = pr && !isUnpriced(l.unitPriceHt) ? pr.minus(l.unitPriceHt) : null;
  const step = (dir: 1 | -1) => setV({ q: fmtQ(D.max(0, (q ?? new D(0)).plus(dir)).toString()) });
  return { v, x, setV, setX, q, diffQ, diffP, step };
}
type LigneProps = { r: Reception; l: ReceptionLine };

/** Quantité commandée et quantité reçue. */
function ReceptionQuantity({ r, l }: LigneProps) {
  const { v, setV, q, diffQ, step } = champs(r, l);
  return (
    <>
      {/* Sous 360 px, le nombre reçu n'avait plus de place entre « − » et « + » (C01-067). */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-[2fr_3fr] gap-2.5">
        <div className="rounded-2xl border border-border p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Quantité commandée</p>
          <p className="num mt-1.5 text-xl font-extrabold">{unitCount(l.quantity, l.unit)}</p>
        </div>
        <div className={`rounded-2xl border p-3 ${diffQ?.lt(0) ? "border-danger bg-danger/8" : "border-border"}`}>
          <p className={`text-xs font-bold uppercase tracking-wider ${diffQ?.lt(0) ? "text-danger" : "text-muted"}`}>
            Quantité reçue
          </p>
          <div className="mt-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="Moins"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-accent touch-manipulation"
            >
              −
            </button>
            <input
              aria-label={`Quantité reçue ${l.name}`}
              inputMode="decimal"
              value={v.q}
              onChange={(e) => setV({ q: e.target.value })}
              className={`num w-full min-w-0 bg-transparent text-center text-xl font-extrabold outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-accent ${diffQ?.lt(0) ? "text-danger" : ""}`}
            />
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Plus"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-accent touch-manipulation"
            >
              +
            </button>
          </div>
        </div>
      </div>
      {q && !q.isZero() ? (
        <button
          type="button"
          onClick={() => setV({ q: "0" })}
          className="mt-1 min-h-11 text-sm font-semibold text-danger touch-manipulation"
          data-reception-none
        >
          Pas livré du tout
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setV({ q: fmtQ(l.quantity) })}
          className="mt-1 min-h-11 text-sm font-semibold text-accent touch-manipulation"
          data-reception-all
        >
          Tout est arrivé
        </button>
      )}
      {diffQ && !diffQ.isZero() && (
        <p
          className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${diffQ.lt(0) ? "text-danger" : "text-info"}`}
        >
          {diffQ.lt(0) && <AlertTriangle className="h-4 w-4" aria-hidden />}
          {diffQ.lt(0)
            ? `${unitCount(diffQ.abs().toString(), l.unit)} en moins : ajouté à la demande d'avoir`
            : `${unitCount(diffQ.toString(), l.unit)} en plus`}
        </p>
      )}
    </>
  );
}

/** Prix commandé et prix reçu. */
function ReceptionPrice({ r, l }: LigneProps) {
  const { v, setV, diffP } = champs(r, l);
  return (
    <>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-border p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Prix commandé HT</p>
          <p className="num mt-1.5 text-xl font-extrabold">
            {isUnpriced(l.unitPriceHt) ? "À confirmer" : formatUnitPrice(l.unitPriceHt)}
          </p>
        </div>
        <label className={`rounded-2xl border p-3 ${diffP?.gt(0) ? "border-danger bg-danger/8" : "border-border"}`}>
          <span
            className={`block text-xs font-bold uppercase tracking-wider ${diffP?.gt(0) ? "text-danger" : "text-muted"}`}
          >
            Prix reçu HT
          </span>
          <span className="mt-1 flex items-center">
            <input
              aria-label={`Prix reçu ${l.name}`}
              inputMode="decimal"
              value={v.p}
              onChange={(e) => setV({ p: e.target.value })}
              className={`num w-full bg-transparent text-xl font-extrabold outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-accent ${diffP?.gt(0) ? "text-danger" : ""}`}
            />
            <span className="text-xl font-extrabold">€</span>
          </span>
        </label>
      </div>
      {diffP && !diffP.isZero() && (
        <p
          className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${diffP.gt(0) ? "text-danger" : "text-success"}`}
        >
          {diffP.gt(0) && <AlertTriangle className="h-4 w-4" aria-hidden />}
          {diffP.gt(0)
            ? `${formatUnitPrice(diffP.toString())} de plus par ${l.size ? l.unit.toLowerCase() : l.unit} : ajouté à la demande d'avoir`
            : `${formatUnitPrice(diffP.abs().toString())} de moins par ${l.size ? l.unit.toLowerCase() : l.unit}`}
        </p>
      )}
    </>
  );
}

/** Température relevée à la livraison (produits frais et surgelés). */
function ReceptionTemperature({ r, l }: LigneProps) {
  const { setTemps, temps, tooWarm } = r;
  if (!l.temp) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-reception-temp={l.name}>
      {l.temp.doubt && <p className="basis-full text-xs text-muted">Produit non reconnu. S&apos;il est frais :</p>}
      <span className="text-muted" title={l.temp.label}>
        Température (≤ {l.temp.max.replace(".", ",")} °C)
      </span>
      {Number(l.temp.max) < 0 && (
        <span className="font-semibold text-muted" aria-hidden>
          −
        </span>
      )}
      <Input
        aria-label={`Température ${l.name}`}
        inputMode="decimal"
        value={temps[l.id] ?? ""}
        onChange={(e) => setTemps((y) => ({ ...y, [l.id]: e.target.value }))}
        className={`h-10 w-20! text-right ${tooWarm(l) ? "border-danger" : ""}`}
        placeholder="°C"
      />
      {tooWarm(l) && <span className="text-xs font-semibold text-danger">Trop chaud</span>}
    </div>
  );
}

/** Commentaire, date limite et numéro de lot. */
function ReceptionDetails({ r, l, today }: LigneProps & { today: string }) {
  const { x, setX } = champs(r, l);
  return (
    <>
      <textarea
        aria-label={`Commentaire ${l.name}`}
        value={x.note ?? ""}
        onChange={(e) => setX({ note: e.target.value.slice(0, 200) })}
        placeholder="Commentaire (facultatif)"
        rows={2}
        className="mt-3 w-full rounded-xl border border-border px-3 py-2 text-sm placeholder:text-muted"
      />
      <details className="mt-1 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted">
          Date limite et n° de lot (facultatif)
        </summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <select
            aria-label={`Type de date limite ${l.name}`}
            value={x.kind ?? "dlc"}
            onChange={(e) => setX({ kind: e.target.value })}
            className="h-10 rounded-btn border border-border px-1 text-xs"
          >
            <option value="dlc">DLC</option>
            <option value="ddm">DDM</option>
          </select>
          <Input
            aria-label={`Date limite ${l.name}`}
            type="date"
            min={today}
            value={x.dlc ?? ""}
            onChange={(e) => setX({ dlc: e.target.value })}
            className="h-10 w-36! text-xs"
          />
          <Input
            aria-label={`Numéro de lot ${l.name}`}
            maxLength={60}
            {...CODE_INPUT}
            value={x.lot ?? ""}
            onChange={(e) => setX({ lot: e.target.value })}
            placeholder="N° de lot"
            className="h-10 w-28! text-xs"
          />
        </div>
      </details>
    </>
  );
}

/** Ce qui manque pour enregistrer, puis les boutons. */
function ReceptionActions({ r, l }: LigneProps) {
  const { cancelWindow, done, keepDraft, setDone, setOpenId } = r;
  const { v } = champs(r, l);
  return (
    <>
      {(!okNum(v.q) || !okNum(v.p)) && (
        <p className="mt-3 text-sm text-danger" role="status" data-reception-fault>
          Pour enregistrer :{" "}
          {!okNum(v.q) && !v.q.trim()
            ? "indiquez la quantité reçue, ou 0 si rien n'est arrivé."
            : !okNum(v.q)
              ? numberFault(v.q, "quantité")
              : !v.p.trim()
                ? "indiquez le prix reçu (celui de la commande s'il n'a pas changé)."
                : numberFault(v.p, "prix")}
        </p>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={cancelWindow} data-dialog-close>
          Annuler
        </Button>
        <Button
          type="button"
          disabled={!okNum(v.q) || !okNum(v.p)}
          onClick={() => {
            const next = new Set(done).add(l.id);
            setDone(next);
            keepDraft(next);
            setOpenId(null);
          }}
          data-reception-save
        >
          Enregistrer
        </Button>
      </div>
      <p className="mt-2 text-center text-xs text-muted">
        Les écarts vont dans la demande d&apos;avoir de cette réception à la validation ; vous la relisez puis
        l&apos;envoyez en un clic.
      </p>
    </>
  );
}

/** Fenêtre d'un produit reçu : quantité, prix, température, commentaire et lot. */
export function ReceptionWindow({ r, l, today, haccp }: LigneProps & { today: string; haccp: boolean }) {
  const { cancelWindow } = r;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={l.name}
      data-reception-modal
      onClick={(e) => {
        if (e.target === e.currentTarget) cancelWindow();
      }}
    >
      <DialogKeyboard />
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-surface p-5 shadow-2xl">
        <h3 className="text-lg font-bold">{l.name}</h3>
        <p className="mb-4 text-xs text-muted">
          {l.size
            ? `Reçu par ${l.unit.toLowerCase()} de ${unitCount(l.size.toString(), l.base.unit)}, prix par ${l.unit.toLowerCase()}`
            : `unité : ${l.unit}`}
        </p>
        <ReceptionQuantity r={r} l={l} />
        <ReceptionPrice r={r} l={l} />
        {haccp && <ReceptionTemperature r={r} l={l} />}
        <ReceptionDetails r={r} l={l} today={today} />
        <ReceptionActions r={r} l={l} />
      </div>
    </div>
  );
}
