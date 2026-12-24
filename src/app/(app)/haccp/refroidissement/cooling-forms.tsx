"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useHeureServeur } from "@/lib/haccp/heure-serveur";
import { aMoment, fmtTime } from "@/lib/format/date-heure";
import { dureeEcoulee, dureeMinutes as dur } from "@/lib/haccp/service-time";
import { useActionState, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import {
  archiveCoolingMethodAction,
  coolingMeasureAction,
  saveCoolingMethodAction,
  startCoolingAction,
} from "./actions";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { TemperatureInput, signedTemperature } from "@/components/haccp/temperature-input";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { kgText } from "@/lib/haccp/cooling-text";
import { HACCP_WAIT_MS, TECHNICAL_FAILURE, isOffline, keepOffline, useEnvoiGarde } from "../offline-sync";
import { avecDelai } from "@/lib/web/coupure-reseau";
import { coolingFromForm } from "@/lib/haccp/offline-actions";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { impossibleTemperature, temperatureTapee } from "@/lib/haccp/offline-queue";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: FormState = { status: "idle", message: null };
/** Aides à l'écran seulement : la conformité officielle est recalculée par le serveur. */
const num = temperatureTapee;
const big = "h-12 text-base";
const signBtn = "h-12 w-12 shrink-0 rounded-btn border border-border bg-surface-2 text-xl font-semibold text-fg";
const tempInput = "h-12 w-full min-w-0 rounded-btn border bg-field px-3 text-base text-fg shadow-xs";
const split = (temp: string) => ({ neg: temp.startsWith("-"), digits: temp.replace(/^-/, "") });
const join = (neg: boolean, digits: string) => `${neg ? "-" : ""}${digits}`;
const hm = (d: number) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(
    new Date(d),
  );

export type MethodChoice = {
  id: string;
  name: string;
  method: string;
  hint: string;
  maxQuantityKg: string | null;
  container: string | null;
};

export function StartCoolingForm({
  establishmentId,
  methods,
  products,
}: {
  establishmentId: string;
  methods: MethodChoice[];
  products: string[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(startCoolingAction, { uneFois: true }), idle);
  const submit = useKeptSubmit(s, action);
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const [temp, setTemp] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success") {
    setTemp("");
  }
  const m = methods.find((x) => x.id === methodId);
  const low = temp !== "" && !Number.isNaN(num(temp)) && num(temp) < 63;
  return (
    <form ref={ref} action={action} onSubmit={submit} className="space-y-4" data-testid="cooling-start">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="methodId" value={methodId} />
      <div>
        <Label htmlFor="cr-p" required>
          Produit
        </Label>
        <Input
          id="cr-p"
          name="productLabel"
          required
          maxLength={160}
          list="cr-products"
          className={big}
          placeholder="Ex. blanquette de veau"
        />
      </div>
      <datalist id="cr-products">
        {products.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-meta font-medium text-fg">Méthode</legend>
        <div className="grid grid-cols-2 gap-2">
          {methods.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={methodId === k.id}
              onClick={() => setMethodId(k.id)}
              className={`flex min-h-16 flex-col items-start justify-start rounded-btn border px-3 py-2.5 text-left text-meta leading-snug text-fg touch-manipulation ${methodId === k.id ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              <span className="block font-semibold">{k.name}</span>
              <span className="mt-0.5 block text-xs leading-snug text-muted">{k.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="cr-q">Quantité (kg)</Label>
          <Input
            id="cr-q"
            name="quantityKg"
            inputMode="decimal"
            maxLength={8}
            className={big}
            placeholder={m?.maxQuantityKg ? `≤ ${kgText(m.maxQuantityKg)}` : "Ex. 6"}
          />
        </div>
        <div>
          <Label htmlFor="cr-k">Contenant</Label>
          <Input
            id="cr-k"
            name="container"
            maxLength={80}
            className={big}
            key={methodId}
            defaultValue={m?.container ?? ""}
            placeholder="Ex. bac GN 1/1, 5 cm"
          />
        </div>
      </div>
      <div>
        <Label htmlFor="cr-t" required>
          Température de départ (°C)
        </Label>
        <div className="flex gap-1">
          <TemperatureInput
            id="cr-t"
            required
            {...split(temp)}
            onChange={(n, d) => setTemp(join(n, d))}
            placeholder="Ex. 75"
            buttonClassName={signBtn}
            inputClassName={tempInput}
          />
        </div>
        <input type="hidden" name="temperature" value={signedTemperature(split(temp).neg, split(temp).digits)} />
        {low && (
          <p className="mt-1 text-xs text-warning">
            Départ sous 63&nbsp;°C&nbsp;: le chrono part quand même de cette mesure (noté au registre).
          </p>
        )}
      </div>
      <div>
        <Label htmlFor="cr-c">Commentaire</Label>
        <Input id="cr-c" name="comment" maxLength={500} className={big} />
      </div>
      <p className="text-xs text-muted">
        L&apos;heure de départ est prise maintenant par le serveur. Ajoutez des points pendant le service&nbsp;: la
        courbe est tracée avec les heures réelles.
      </p>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
      <button
        type="submit"
        disabled={pending}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : "Démarrer le refroidissement"}
      </button>
    </form>
  );
}

/** Mesure pendant le service : un champ, deux boutons (ajouter le point, terminer), chrono et rappel en direct. */
export function MeasureForm({
  id,
  establishmentId,
  productLabel,
  startAt,
  lastAt,
  exitAt,
  targetTemp,
  maxMinutes,
  checkEveryMinutes,
  steps,
  depart,
}: {
  id: string;
  establishmentId: string;
  productLabel: string;
  startAt: string;
  lastAt: string;
  exitAt: string | null;
  targetTemp: string;
  maxMinutes: number;
  checkEveryMinutes: number | null;
  steps: string[];
  /** Heure du serveur à la préparation de la page (voir useHeureServeur). */
  depart: number;
}) {
  // HACCP-09 : sans réseau (ou serveur injoignable), la mesure est gardée sur l'appareil avec son heure réelle et
  // envoyée toute seule au retour du réseau (bandeau en haut des pages HACCP).
  const [s, action, pending] = useEnvoiGarde(
    sansCoupure(async (prev: FormState, fd: FormData): Promise<FormState> => {
      // Tour 12 HACCP (v0.880) : même identifiant d'appareil pour l'envoi et la copie gardée, jamais compté deux fois.
      const clientRef = crypto.randomUUID();
      fd.set("clientRef", clientRef);
      const keep = (): FormState => {
        const a = coolingFromForm(fd, establishmentId, productLabel, () => clientRef, new Date());
        return a && keepOffline(a)
          ? { status: "success", message: "Pas de réseau : mesure gardée sur l'appareil, envoyée au retour du réseau." }
          : { status: "error", message: "Pas de réseau et stockage indisponible : notez la mesure et refaites-la." };
      };
      if (impossibleTemperature(String(fd.get("temperature") ?? "")))
        return {
          status: "error",
          message: "Ce n'est pas une température possible (−60 à 300 °C). Corrigez la valeur.",
        };
      // Écart déjà visible à l'écran : l'action se demande pendant que la personne est là, pas au retour du réseau (C01-088).
      const vague =
        finishBad && fd.get("intent") === "fin" && correctiveTextProblem(String(fd.get("correctiveAction")));
      if (vague) return { status: "error", message: `Action corrective : ${vague}` };
      if (isOffline()) return keep();
      try {
        const r = await avecDelai(coolingMeasureAction(prev, fd), HACCP_WAIT_MS);
        return r?.status === "error" && r.message === TECHNICAL_FAILURE ? keep() : r;
      } catch (e) {
        if (e instanceof TypeError) return keep(); // envoi impossible (réseau coupé)
        throw e; // redirection après « Terminer », autres erreurs
      }
    }),
    idle,
  );
  const submit = useKeptSubmit(s, action, { offline: true });
  const [temp, setTemp] = useState("");
  const [note, setNote] = useState("");
  const now = useHeureServeur(20_000, depart);
  if (useChanged(s) && s.status === "success") {
    setTemp("");
    setNote("");
  }
  const start = Date.parse(startAt);
  const elapsed = Math.max(0, Math.round((now - start) / 60_000));
  const target = num(targetTemp);
  const exitMin = exitAt ? Math.round((Date.parse(exitAt) - start) / 60_000) : null;
  const late = exitMin === null && elapsed > maxMinutes;
  const due = exitAt || !checkEveryMinutes ? null : Date.parse(lastAt) + checkEveryMinutes * 60_000;
  const t = num(temp);
  const wouldExit = temp !== "" && !Number.isNaN(t) && t < target;
  const finishBad = temp !== "" && !Number.isNaN(t) && (!(t < target) || (exitMin ?? elapsed) > maxMinutes);
  const pct = Math.min(100, Math.round((elapsed / maxMinutes) * 100));
  return (
    <form
      action={action}
      onSubmit={submit}
      className="space-y-2"
      aria-label={`Mesure de ${productLabel}, départ ${fmtTime(startAt)}`}
      data-testid="cooling-measure"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="e" value={establishmentId} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span
          className={
            late ? "font-semibold text-danger" : exitMin !== null ? "font-semibold text-success" : "text-muted"
          }
          data-chrono
        >
          {exitMin !== null
            ? `Sorti de la zone de danger en ${dur(exitMin)}`
            : `${dureeEcoulee(elapsed)} sur ${dur(maxMinutes)}${late ? " : délai dépassé" : ""}`}
        </span>
        {due && (
          <span className={now > due ? "font-semibold text-warning" : "text-muted"}>
            {now > due
              ? `Mesure attendue depuis ${aMoment(new Date(due), new Date(now)).replace(/^à /, "")}`
              : `Prochaine mesure vers ${hm(due)}`}
          </span>
        )}
      </div>
      {exitMin === null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <div
            className={`h-full rounded-full ${late ? "bg-danger" : pct > 75 ? "bg-warning" : "bg-accent"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      <div className="flex gap-1">
        <TemperatureInput
          required
          ariaLabel="Température mesurée (°C)"
          placeholder="T° à cœur"
          {...split(temp)}
          onChange={(n, d) => setTemp(join(n, d))}
          invalid={false}
          buttonClassName={signBtn}
          inputClassName={`${tempInput} flex-1`}
        />
        <input type="hidden" name="temperature" value={signedTemperature(split(temp).neg, split(temp).digits)} />
      </div>
      {steps.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Étape">
          {steps.map((st) => (
            <button
              key={st}
              type="button"
              aria-pressed={note === st}
              onClick={() => setNote(note === st ? "" : st)}
              className={`min-h-9 rounded-full border px-3 text-xs touch-manipulation ${note === st ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg"}`}
            >
              {st}
            </button>
          ))}
        </div>
      )}
      <Input
        name="note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={160}
        aria-label="Étape ou geste (facultatif)"
        placeholder="Étape ou geste (facultatif) : passage en cellule, glace ajoutée…"
        className="h-11 text-sm"
      />
      {finishBad && (
        <Input
          name="correctiveAction"
          maxLength={500}
          aria-label="Action corrective"
          placeholder="Action corrective si vous terminez (ex. produit jeté)"
          className={`${big} border-danger`}
        />
      )}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="submit"
          name="intent"
          value="point"
          disabled={pending}
          className="h-12 rounded-xl border border-accent bg-surface font-semibold text-accent touch-manipulation hover:bg-accent-soft disabled:opacity-50"
        >
          {pending ? "…" : "Ajouter le point"}
        </button>
        <button
          type="submit"
          name="intent"
          value="fin"
          disabled={pending}
          className={`h-12 rounded-xl font-semibold text-white shadow-accent touch-manipulation disabled:opacity-50 ${wouldExit || exitMin !== null ? "bg-success hover:brightness-110" : "bg-accent hover:bg-accent-strong"}`}
        >
          {pending ? "…" : "Terminer"}
        </button>
      </div>
      <div aria-live="polite">
        {s.message &&
          (s.status === "error" ? (
            <p role="alert" className="text-xs text-danger">
              {s.message}
            </p>
          ) : (
            <p className="text-xs text-success">{s.message}</p>
          ))}
      </div>
    </form>
  );
}

export type MethodRow = {
  id: string;
  name: string;
  method: string;
  equipmentId: string | null;
  maxQuantityKg: string | null;
  container: string | null;
  targetTemp: string;
  maxMinutes: number;
  checkEveryMinutes: number | null;
  steps: string | null;
  archived: boolean;
};

export function MethodForm({
  establishmentId,
  kinds,
  equipment,
  initial,
}: {
  establishmentId: string;
  kinds: readonly { code: string; label: string }[];
  equipment: { id: string; name: string }[];
  initial?: MethodRow;
}) {
  const [s, action, pending] = useActionState(sansCoupure(saveCoolingMethodAction), idle);
  const submit = useKeptSubmit(s, action);
  const [kind, setKind] = useState(initial?.method ?? "cellule");
  const p = initial?.id ?? "new";
  return (
    <form
      action={action}
      onSubmit={submit}
      className="space-y-3"
      data-testid={`cooling-method-${initial ? "edit" : "new"}`}
    >
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {initial && <OpenedSince />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`m-n-${p}`} required>
            Nom
          </Label>
          <Input
            id={`m-n-${p}`}
            name="name"
            required
            maxLength={80}
            defaultValue={initial?.name}
            placeholder="Ex. Cellule cuisine"
          />
        </div>
        <div>
          <Label htmlFor={`m-k-${p}`} required>
            Type
          </Label>
          <Select id={`m-k-${p}`} name="method" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        {kind === "cellule" && (
          <div>
            <Label htmlFor={`m-e-${p}`}>Cellule utilisée</Label>
            <Select id={`m-e-${p}`} name="equipmentId" defaultValue={initial?.equipmentId ?? ""}>
              <option value="">Non précisée</option>
              {equipment.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor={`m-q-${p}`}>Quantité max. conseillée (kg)</Label>
          <Input
            id={`m-q-${p}`}
            name="maxQuantityKg"
            inputMode="decimal"
            defaultValue={initial?.maxQuantityKg?.replace(".", ",") ?? ""}
            placeholder="Ex. 10"
          />
        </div>
        <div>
          <Label htmlFor={`m-c-${p}`}>Contenant conseillé</Label>
          <Input
            id={`m-c-${p}`}
            name="container"
            maxLength={80}
            defaultValue={initial?.container ?? ""}
            placeholder="Ex. bac GN 1/1, 5 cm max."
          />
        </div>
        <div>
          <Label htmlFor={`m-t-${p}`}>T° à atteindre (°C, 10 au plus)</Label>
          <Input
            id={`m-t-${p}`}
            name="targetTemp"
            inputMode="decimal"
            defaultValue={initial?.targetTemp.replace(".", ",") ?? "10"}
          />
        </div>
        <div>
          <Label htmlFor={`m-d-${p}`}>Délai (minutes, 120 au plus)</Label>
          <Input
            id={`m-d-${p}`}
            name="maxMinutes"
            inputMode="numeric"
            defaultValue={String(initial?.maxMinutes ?? 120)}
          />
        </div>
        <div>
          <Label htmlFor={`m-r-${p}`}>Rappel&nbsp;: une mesure toutes les (min)</Label>
          <Input
            id={`m-r-${p}`}
            name="checkEveryMinutes"
            inputMode="numeric"
            // Méthode réglée sans rappel : le champ reste vide, sinon l'enregistrer remettait 30 min (C01-193).
            defaultValue={initial ? String(initial.checkEveryMinutes ?? "") : "30"}
            placeholder="Vide : pas de rappel"
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`m-s-${p}`}>Étapes (une par ligne, proposées en un toucher pendant la mesure)</Label>
        <textarea
          id={`m-s-${p}`}
          name="steps"
          rows={3}
          maxLength={600}
          defaultValue={initial?.steps ?? (kind === "paliers" ? "Bain glacé\nPassage en cellule\nChambre froide" : "")}
          className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs"
        />
      </div>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
      <button
        type="submit"
        disabled={pending}
        className="h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "…" : initial ? "Enregistrer" : "Ajouter la méthode"}
      </button>
    </form>
  );
}

export function ArchiveMethod({ id, archived }: { id: string; archived: boolean }) {
  const [s, action, pending] = useActionState(sansCoupure(archiveCoolingMethodAction), idle);
  const submit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={submit} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs text-muted underline underline-offset-2 hover:text-fg"
      >
        {archived ? "Remettre dans la liste" : "Retirer de la liste"}
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}
