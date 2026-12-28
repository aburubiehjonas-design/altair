"use client";
import { useEnvoiGardee } from "@/components/ui/action-gardee";
import { heureServeur, useHeureServeur } from "@/lib/haccp/heure-serveur";
import { avisDepartRemise } from "@/lib/haccp/cooling-text";
import { dureeEcoulee, dureeMinutes, minutesEntamees } from "@/lib/haccp/service-time";
import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { finishProductTempAction, startProductTempAction } from "../actions";
import { Alert, Input, Label } from "@/components/ui/primitives";
import { TemperatureInput, signedTemperature } from "@/components/haccp/temperature-input";
import type { FormState } from "@/components/ui/action-form";
import { temperatureTapee } from "@/lib/haccp/offline-queue";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { estMessageCoupure, sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { tonReponse } from "@/lib/haccp/ton-reponse";

const idle: FormState = { status: "idle", message: null };
/** Aides à la saisie uniquement : la conformité officielle est recalculée par le serveur. */
const num = temperatureTapee;
const big = "h-12 text-base";
const signBtn = "h-12 w-12 shrink-0 rounded-btn border border-border bg-surface-2 text-xl font-semibold text-fg";
const tempInput = "h-12 w-full min-w-0 rounded-btn border bg-field px-3 text-base text-fg shadow-xs";
/** `temp` garde le signe ASCII (« -5 », « - » tant qu'aucun chiffre n'est tapé). */
const split = (temp: string) => ({ neg: temp.startsWith("-"), digits: temp.replace(/^-/, "") });
const join = (neg: boolean, digits: string) => `${neg ? "-" : ""}${digits}`;

type Kind = { code: string; label: string; twoStep: boolean; rule: string };

export function StartForm({
  establishmentId,
  kinds,
  products,
}: {
  establishmentId: string;
  kinds: readonly Kind[];
  products: string[];
}) {
  // C01-311 : Wi-Fi sans Internet, le bouton restait bloqué plusieurs minutes ; la clé d'envoi écarte les doublons.
  const [s, action, pending] = useEnvoiGarde(
    sansCoupure(startProductTempAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const actionSubmit = useKeptSubmit(s, action);
  const [kind, setKind] = useState(kinds[0]!.code);
  const [temp, setTemp] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success") {
    setTemp("");
  }
  useEffect(() => {
    if (s.status === "success") {
      ref.current?.reset();
    }
  }, [s]);
  const def = kinds.find((k) => k.code === kind)!;
  const avis = kind === "remise_en_temperature" && temp !== "" && avisDepartRemise(num(temp));
  const out =
    temp !== "" &&
    !Number.isNaN(num(temp)) &&
    ((kind === "coeur_chaud" && num(temp) < 63) || (kind === "coeur_froid" && num(temp) > 3));
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="kind" value={kind} />
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Contrôle</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {kinds.map((k) => (
            <button
              key={k.code}
              type="button"
              aria-pressed={kind === k.code}
              onClick={() => setKind(k.code)}
              className={`flex min-h-14 flex-col sm:min-h-16 items-start justify-start rounded-btn border px-3 py-2.5 text-left text-meta leading-snug text-fg ${kind === k.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              <span className="block font-semibold">{k.label}</span>
              <span className="mt-0.5 block text-xs leading-snug text-muted">{k.rule}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="pt-p" required>
          Produit
        </Label>
        <Input
          id="pt-p"
          name="productLabel"
          required
          maxLength={160}
          list="pt-products"
          className={big}
          placeholder="Ex. blanquette de veau"
        />
      </div>
      <datalist id="pt-products">
        {products.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <div>
        <Label htmlFor="pt-t" required>
          {def.twoStep ? "Température de départ (°C)" : "Température à cœur (°C)"}
        </Label>
        <div className="flex gap-1">
          <TemperatureInput
            id="pt-t"
            required
            {...split(temp)}
            onChange={(n, d) => setTemp(join(n, d))}
            invalid={out}
            buttonClassName={signBtn}
            inputClassName={tempInput}
          />
        </div>
        <input type="hidden" name="temperature" value={signedTemperature(split(temp).neg, split(temp).digits)} />
        {avis && <p className="mt-1 text-xs text-warning">{avis}</p>}
      </div>
      {out && (
        <div>
          <Label htmlFor="pt-a" required>
            Action corrective
          </Label>
          <Input
            id="pt-a"
            name="correctiveAction"
            required
            maxLength={500}
            className={`${big} border-danger`}
            placeholder="Ex. cuisson prolongée puis nouveau contrôle"
          />
        </div>
      )}
      <div>
        <Label htmlFor="pt-c">Commentaire</Label>
        <Input id="pt-c" name="comment" maxLength={500} className={big} />
      </div>
      {def.twoStep && (
        <p className="text-xs text-muted">
          L'heure de départ est enregistrée maintenant. Revenez prendre la température de fin&nbsp;: la durée est
          calculée automatiquement.
        </p>
      )}
      <div aria-live="polite">{s.message && <Alert tone={tonReponse(s.status, s.message)} title={s.message} />}</div>
      <button
        type="submit"
        disabled={pending}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50 shadow-accent"
      >
        {pending ? "Enregistrement…" : def.twoStep ? "Démarrer" : "Enregistrer"}
      </button>
    </form>
  );
}

export function FinishForm({
  id,
  kind,
  startAt,
  establishmentId,
  depart,
}: {
  id: string;
  kind: string;
  startAt: string;
  establishmentId: string;
  /** Heure du serveur à la préparation de la page (voir useHeureServeur). */
  depart: number;
}) {
  const [temp, setTemp] = useState("");
  const now = useHeureServeur(30_000, depart);
  // C01-322 : mesure prise à temps, envoi coupé. Renvoyée telle quelle, elle garde son heure ; retapée autrement, c'en est une autre.
  const [coupee, setCoupee] = useState<{ temp: string; at: number; minutes: number } | null>(null);
  const gardee = coupee?.temp === temp ? coupee : null;
  const minutes = gardee?.minutes ?? minutesEntamees(startAt, new Date(now));
  const [s, action, pending] = useEnvoiGardee(async (prev: FormState, fd: FormData) => {
    const at = gardee?.at ?? heureServeur();
    const envoyer = (p: FormState, f: FormData) => {
      // L'âge plutôt que l'heure : l'horloge de l'appareil peut être fausse. Ajouté après la clé d'envoi, qui reste la même.
      f.set("age", String(Math.max(0, heureServeur() - at)));
      return finishProductTempAction(p, f);
    };
    const r = await sansCoupure(envoyer, { uneFois: true, attente: haccpWait })(prev, fd);
    setCoupee(estMessageCoupure(r?.message) ? { temp, at, minutes } : null);
    return r;
  }, idle);
  const actionSubmit = useKeptSubmit(s, action, { offline: true });
  const limit = kind === "refroidissement" ? 120 : 60;
  const late = minutes > limit;
  const t = num(temp);
  // Le délai a pu passer entre l'affichage et l'envoi : le serveur réclame l'action, le champ doit être là (C01-367).
  const asked = s.status === "error" && !!s.message?.includes("indiquez l'action corrective");
  const bad = late || asked || (temp !== "" && !Number.isNaN(t) && (kind === "refroidissement" ? !(t < 10) : t < 63));
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="e" value={establishmentId} />
      <p className={`text-xs ${late ? "font-semibold text-danger" : "text-muted"}`}>
        {dureeEcoulee(minutes)} sur {dureeMinutes(limit)}
        {late ? " : délai dépassé" : ""}
      </p>
      {/* Petit écran : le bouton passe dessous, le champ ne montrait plus que deux chiffres. */}
      <div className="flex flex-wrap gap-2">
        <TemperatureInput
          required
          ariaLabel="Température de fin (°C)"
          placeholder={kind === "refroidissement" ? "T° fin (< 10)" : "T° fin (≥ 63)"}
          {...split(temp)}
          onChange={(n, d) => setTemp(join(n, d))}
          invalid={bad && temp !== ""}
          buttonClassName={signBtn}
          inputClassName={`${tempInput} min-w-24 flex-1`}
        />
        <input type="hidden" name="temperature" value={signedTemperature(split(temp).neg, split(temp).digits)} />
        <button
          type="submit"
          disabled={pending}
          className="h-12 shrink-0 max-[359px]:w-full rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 font-semibold text-white disabled:opacity-50"
        >
          {pending ? "…" : "Terminer"}
        </button>
      </div>
      {bad && (
        <Input
          name="correctiveAction"
          required
          maxLength={500}
          aria-label="Action corrective"
          placeholder="Action corrective (ex. produit jeté)"
          className={`${big} border-danger`}
        />
      )}
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {s.message}
        </p>
      )}
    </form>
  );
}
