"use client";
import { compareNoms } from "@/lib/format/ordre";
import { deNom } from "@/lib/format/lieu";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { notifyStored, readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { submitRoundAction } from "./actions";
import { HACCP_WAIT_MS, flushReadings, personOnScreen, protegerStockage, useRepriseEnvoi } from "./offline-sync";
import { usePret } from "@/lib/react/use-pret";
import { avecDelai } from "@/lib/web/coupure-reseau";
import { CORRECTIVE_ACTIONS, correctiveTextProblem } from "@/lib/haccp/corrective-text";
import {
  batchFromForm,
  impossibleTemperature,
  temperatureTapee,
  OFFLINE_KEY,
  pendingCount,
  readQueue,
  writeQueue,
  type OfflineBatch,
} from "@/lib/haccp/offline-queue";
import { readRoundDraft, roundDraftFromForm, roundDraftKey, type RoundDraft } from "@/lib/haccp/round-draft";
import { heureParis } from "@/lib/format/heure-paris";
import { Alert } from "@/components/ui/primitives";
import { TemperatureInput, champSuivant, signedTemperature } from "@/components/haccp/temperature-input";
import { pluriel } from "@/lib/format/pluriel";

/** Sonde connectée active reliée à l'équipement (dernière mesure reçue, telle qu'envoyée). */
export type RoundSensor = {
  name: string;
  temperature: string | null;
  at: string | null;
  silent: boolean;
  conform: boolean | null;
};
export type RoundRow = {
  id: string;
  name: string;
  location: string | null;
  min: string | null;
  max: string | null;
  range: string;
  todayCount: number;
  expected: number;
  last: string | null;
  lastConform: boolean | null;
  sensor?: RoundSensor | null;
};

/** Valeur affichée seulement (aide à la saisie) : la conformité officielle est recalculée par le serveur en Decimal. */
const num = temperatureTapee;

/** Tournée des températures sur téléphone : un champ par équipement, signe − affiché d'office dans le champ pour le froid négatif (bouton ± pour l'inverser), action corrective demandée si hors plage. */
export function RoundForm({
  establishmentId,
  rows,
  canManage = false,
}: {
  establishmentId: string;
  rows: RoundRow[];
  canManage?: boolean;
}) {
  const [s, setS] = useState<{
    status: "idle" | "success" | "error";
    message: string | null;
    /** Équipement à corriger : le motif s'écrit aussi sur sa carte. */
    fautif?: string;
  }>({
    status: "idle",
    message: null,
  });
  const [pending, setPending] = useState(false);
  const [round, setRound] = useState(0);
  // Équipements à l'ouverture : une mise à jour de la page pendant la tournée ne relit pas le brouillon.
  const [openingIds] = useState(() => rows.map((r) => r.id));
  const offline = useOfflineQueue(establishmentId);
  // Tournée interrompue (appel, bouton retour, page rechargée) : les températures déjà tapées reviennent pendant 30 minutes.
  const ready = usePret();
  const draftKey = roundDraftKey(establishmentId);
  const kept = useMemo(
    () =>
      ready && round === 0
        ? // eslint-disable-next-line react-hooks/purity -- âge du brouillon, lu une fois à l'ouverture
          readRoundDraft(readStored(draftKey), Date.now(), openingIds)
        : null,
    [ready, round, draftKey, openingIds],
  );
  const startedAt = useRef<number | null>(null);
  const saving = useRef<number | undefined>(undefined);
  const remember = (form: HTMLFormElement) => {
    window.clearTimeout(saving.current);
    // Après la frappe : les champs cachés portent alors la valeur avec son signe.
    saving.current = window.setTimeout(() => {
      startedAt.current ??= kept?.at ?? Date.now();
      const raw = roundDraftFromForm(new FormData(form), startedAt.current);
      if (raw === null) startedAt.current = null;
      if (raw !== null || readStored(draftKey) !== null) writeStored(draftKey, raw);
    }, 200);
  };
  const newRound = () => {
    window.clearTimeout(saving.current);
    startedAt.current = null;
    writeStored(draftKey, null);
    setRound((r) => r + 1);
  };
  // Chaque relevé reçoit son identifiant sur l'appareil avant l'envoi. Sans réseau, ou si l'envoi échoue (Wi-Fi sans Internet,
  // serveur injoignable), la tournée est gardée sur l'appareil avec l'heure réelle du relevé et repart toute seule ensuite :
  // aucune saisie n'est perdue, aucune n'est comptée deux fois. Une erreur de saisie laisse le formulaire tel quel.
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity() || pending) return;
    const batch = batchFromForm(new FormData(form), () => crypto.randomUUID(), new Date());
    if (!batch) {
      setS({ status: "error", message: "Saisissez au moins une température." });
      return;
    }
    const wrong = batch.entries.find((x) => impossibleTemperature(x.temperature));
    if (wrong) {
      const name = rows.find((r) => r.id === wrong.equipmentId)?.name ?? "Équipement";
      setS({
        status: "error",
        message: `${name} : « ${wrong.temperature.replace("-", "−")} » n'est pas une température possible (−60 à 300 °C). Corrigez la valeur.`,
        fautif: wrong.equipmentId,
      });
      form
        .querySelector<HTMLElement>(`[name="t:${wrong.equipmentId}"]`)
        ?.closest("li")
        ?.scrollIntoView({ block: "center" });
      return;
    }
    // Dit tout de suite, même sans réseau : au retour du réseau, l'équipe est partie (C01-088).
    const vague = batch.entries.find((x) => {
      const r = rows.find((y) => y.id === x.equipmentId);
      const t = num(x.temperature);
      const out = !!r && ((r.min !== null && t < num(r.min)) || (r.max !== null && t > num(r.max)));
      return out && correctiveTextProblem(x.correctiveAction);
    });
    if (vague) {
      const name = rows.find((r) => r.id === vague.equipmentId)?.name ?? "Équipement";
      setS({
        status: "error",
        message: `${name} : ${correctiveTextProblem(vague.correctiveAction)}`,
        fautif: vague.equipmentId,
      });
      const field = form.querySelector<HTMLElement>(`[name="a:${vague.equipmentId}"]`);
      field?.closest("li")?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
      return;
    }
    const keepIt = () => {
      if (offline.keep(batch)) {
        setS({ status: "idle", message: null });
        newRound();
      }
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      keepIt();
      return;
    }
    setPending(true);
    try {
      // Chaque relevé porte son identifiant d'appareil : un envoi parti malgré le délai n'est jamais compté deux fois.
      const r = await avecDelai(
        submitRoundAction({ establishmentId: batch.establishmentId, readAt: batch.readAt, entries: batch.entries }),
        HACCP_WAIT_MS,
      );
      if (r.ok) {
        offline.clearNotice();
        setS({ status: "success", message: r.message });
        newRound();
      } else if (r.retry) keepIt();
      else setS({ status: "error", message: r.message });
    } catch {
      keepIt();
    } finally {
      setPending(false);
    }
  }
  // Filtre par zone (emplacement de l'équipement) : les lignes masquées gardent leur saisie et partent avec le formulaire.
  const zones = [...new Set(rows.map((r) => r.location?.trim()).filter((z): z is string => !!z))].sort(compareNoms);
  const [zone, setZone] = useState<string | null>(null);
  const visible = (r: RoundRow) => zone === null || (zone === "" ? !r.location?.trim() : r.location?.trim() === zone);
  return (
    <form
      data-brouillon
      onSubmit={onSubmit}
      onInvalidCapture={(e) => {
        // Champ obligatoire vide : le navigateur ne le sort pas de sous le bouton fixé en bas de l'écran.
        const champ = e.target as HTMLElement;
        if (e.currentTarget.querySelector(":invalid") === champ)
          requestAnimationFrame(() => champ.scrollIntoView({ block: "center" }));
      }}
      onInput={(e) => remember(e.currentTarget)}
      onClick={(e) => remember(e.currentTarget)}
      className="space-y-3 [&_button]:scroll-mb-40 [&_input]:scroll-mb-40"
      // Recréé seulement pour remettre une tournée gardée : sinon une température tapée pendant que la page finissait de
      // charger disparaissait sous le doigt (tour 40).
      key={`${kept ? "reprise" : "neuve"}-${round}`}
    >
      {kept && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
          role="status"
          data-round-reprise
        >
          <p className="min-w-0 flex-1 basis-56">
            Tournée commencée à {heureParis(kept.at)} :{" "}
            {pluriel(
              Object.keys(kept.draft).length,
              "température reprise, pas encore enregistrée",
              "températures reprises, pas encore enregistrées",
            )}
            .
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              newRound();
            }}
            className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
          >
            Recommencer à vide
          </button>
        </div>
      )}
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <datalist id="haccp-actions">
        {CORRECTIVE_ACTIONS.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      {zones.length > 0 && (
        <div role="group" aria-label="Zone" className="flex flex-wrap gap-2">
          {[
            { k: null, l: "Toutes les zones" },
            ...zones.map((z) => ({ k: z, l: z })),
            ...(rows.some((r) => !r.location?.trim()) ? [{ k: "", l: "Sans zone" }] : []),
          ].map((z) => {
            const n =
              z.k === null
                ? rows.length
                : rows.filter((r) => (z.k === "" ? !r.location?.trim() : r.location?.trim() === z.k)).length;
            return (
              <button
                key={z.k ?? "*"}
                type="button"
                aria-pressed={zone === z.k}
                onClick={() => setZone(z.k)}
                className={`min-h-11 rounded-full border px-4 text-sm font-medium ${zone === z.k ? "border-accent bg-accent-soft text-fg" : "border-border-strong bg-surface text-fg shadow-xs hover:bg-surface-2"}`}
              >
                {z.l} ({n})
              </button>
            );
          })}
        </div>
      )}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <Row
            key={r.id}
            r={r}
            hidden={!visible(r)}
            canManage={canManage}
            draft={kept?.draft[r.id]}
            faute={s.fautif === r.id ? s.message : null}
          />
        ))}
      </ul>
      {/* Audit applis AP2-06 (v0.741) : les messages collés en bas reposent sur un fond plein ; le texte des cartes ne passe
          plus au travers (les fonds teintés d'Alert sont transparents à 92 %).
          Tour 17 : téléphone couché ou clavier ouvert, la barre reste au bout de la liste ; collée, elle cachait les champs. */}
      <div
        className="sticky [@media(max-height:520px)]:static bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-[calc(var(--tabbar-h)+1rem)]"
        data-round-sticky
      >
        <div aria-live="polite" className="rounded-tile bg-surface empty:hidden">
          {/* Un refus se lit une seule fois : l'encadré du dessous donne le motif et les relevés concernés. */}
          {offline.notice && !(offline.refused.length && offline.notice.tone === "danger") && (
            <Alert tone={offline.notice.tone} title={offline.notice.text} />
          )}
          {!offline.notice && s.message && (
            <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
          )}
        </div>
        {offline.pending > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-warning/25 bg-[color-mix(in_srgb,var(--warning)_8%,var(--surface))] px-4 py-3 text-sm text-fg shadow-card">
            <span>
              {offline.waiting > 0 &&
                `${pluriel(offline.waiting, "relevé gardé")} sur cet appareil, en attente de réseau. `}
              {offline.failed}
            </span>
            {offline.refused.length > 0 && (
              <ul className="max-h-32 w-full list-disc overflow-y-auto pl-5" data-releves-refuses>
                {offline.refused.flatMap((b) =>
                  b.entries.map((x) => (
                    <li key={x.clientRef}>
                      {rows.find((r) => r.id === x.equipmentId)?.name ?? "Équipement retiré"} :{" "}
                      {x.temperature.replace("-", "−").replace(".", ",")} °C à {heureParis(Date.parse(b.readAt))}
                    </li>
                  )),
                )}
              </ul>
            )}
            <span className="flex gap-2">
              <button
                type="button"
                onClick={offline.failed ? offline.retryFailed : offline.flush}
                className="min-h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                {offline.failed ? "Réessayer" : "Envoyer maintenant"}
              </button>
              {offline.failed && (
                <button
                  type="button"
                  onClick={offline.dropFailed}
                  className="min-h-11 rounded-btn border border-danger/25 bg-danger/8 px-3 text-sm font-semibold text-danger hover:border-danger"
                >
                  Supprimer
                </button>
              )}
            </span>
          </div>
        )}
        <button
          type="submit"
          disabled={pending || !ready}
          className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
        >
          {pending ? "Enregistrement…" : "Enregistrer les relevés"}
        </button>
      </div>
    </form>
  );
}

/** File des tournées saisies hors ligne : gardées sur l'appareil, envoyées au retour du réseau (une seule fois chacune). */
function useOfflineQueue(establishmentId: string) {
  const raw = useStored(OFFLINE_KEY);
  const queue = useMemo(() => readQueue({ getItem: () => raw, setItem: () => {} }), [raw]);
  const [notice, setNotice] = useState<{ tone: "success" | "danger" | "warning"; text: string } | null>(null);
  const store = () => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  };
  const [others, setOthers] = useState<string[]>([]);
  const reprise = useRepriseEnvoi();
  const flush = useCallback(
    async function envoyer() {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const r = await flushReadings();
      setOthers(r.others);
      reprise(r.coupe, r.sent, () => void envoyer());
      if (r.refused) setNotice({ tone: "danger", text: `Relevé hors ligne refusé : ${r.refused}` });
      else if (r.sent)
        setNotice({
          tone: "success",
          text: `${pluriel(r.sent, "relevé saisi hors ligne envoyé", "relevés saisis hors ligne envoyés")}.`,
        });
    },
    [reprise],
  );
  useEffect(() => {
    void flush();
    const on = () => void flush();
    window.addEventListener("online", on);
    // Wi-Fi « connecté » sans Internet : l'évènement « online » ne vient jamais, on réessaie donc régulièrement.
    const timer = window.setInterval(on, 60_000);
    return () => {
      window.removeEventListener("online", on);
      window.clearInterval(timer);
    };
  }, [flush]);
  const keep = (b: OfflineBatch) => {
    const q = [...readQueue(store()), { ...b, person: personOnScreen() }];
    if (!writeQueue(store(), q)) {
      setNotice({
        tone: "danger",
        text: "Pas de réseau et stockage de l'appareil indisponible : notez les relevés et saisissez-les au retour du réseau.",
      });
      return false;
    }
    notifyStored();
    protegerStockage();
    setNotice({
      tone: "warning",
      text: `Envoi impossible pour le moment : ${pluriel(b.entries.length, "relevé gardé")} sur l'appareil avec l'heure de saisie. Envoi automatique dès que le serveur répond.`,
    });
    return true;
  };
  const dropFailed = () => {
    // Seulement les refus de cet établissement : ceux d'un autre restaurant n'ont pas été montrés.
    const q = readQueue(store()).filter((b) => !b.error || b.establishmentId !== establishmentId);
    writeQueue(store(), q);
    notifyStored();
    setNotice(null);
  };
  const retryFailed = () => {
    writeQueue(
      store(),
      readQueue(store()).map((b) => (b.establishmentId === establishmentId ? { ...b, error: null } : b)),
    );
    notifyStored();
    setNotice(null);
    void flush();
  };
  const mine = queue.filter((b) => b.establishmentId === establishmentId && !others.includes(b.id));
  const failedN = pendingCount(mine.filter((b) => b.error));
  return {
    pending: pendingCount(mine),
    waiting: pendingCount(mine) - failedN,
    failed: failedN
      ? `${pluriel(failedN, "relevé pas enregistré", "relevés pas enregistrés")} : ${mine.find((b) => b.error)?.error}`
      : "",
    notice,
    keep,
    clearNotice: () => setNotice(null),
    flush: () => void flush(),
    dropFailed,
    retryFailed,
    refused: mine.filter((b) => b.error),
  };
}

function Row({
  r,
  hidden,
  canManage,
  draft,
  faute,
}: {
  r: RoundRow;
  hidden?: boolean;
  canManage: boolean;
  draft?: RoundDraft[string];
  faute?: string | null;
}) {
  // « Sonde connectée » d'office quand une sonde active est reliée ; « Manuel » reste toujours possible (sonde muette, contrôle croisé…).
  const [mode, setMode] = useState<"sonde" | "manuel">(!draft && r.sensor && !r.sensor.silent ? "sonde" : "manuel");
  const negative = r.max !== null && num(r.max) <= 0;
  const [neg, setNeg] = useState(draft ? /^[-−]/.test(draft.t) : negative);
  const [digits, setDigits] = useState(draft ? draft.t.replace(/^[-−]/, "") : "");
  const value = signedTemperature(neg, digits);
  const t = value ? num(value) : NaN;
  const out =
    mode === "manuel" && !Number.isNaN(t) && ((r.min !== null && t < num(r.min)) || (r.max !== null && t > num(r.max)));
  const done = r.todayCount >= r.expected;
  // Relevés du jour déjà faits et conformes : la carte se replie, le reste à faire se voit d'un coup d'œil. Un relevé hors
  // plage reste ouvert (à contrôler de nouveau), une saisie en cours aussi. Les champs repliés restent dans le formulaire.
  const [redo, setRedo] = useState(false);
  const folded = done && r.lastConform === true && mode === "manuel" && !redo && !value && !draft;
  const card = useRef<HTMLLIElement>(null);
  return (
    <li
      ref={card}
      hidden={hidden && !out}
      data-round-fait={folded ? "" : undefined}
      className={`rounded-2xl border bg-surface p-4 shadow-xs ${out ? "border-danger" : "border-border"}`}
    >
      {/* Tour 63 : téléphone couché ou clavier ouvert, la barre du bas (et son message) reste au bout de la liste. L'écran
          remontait à la carte fautive sans rien dire. Aux autres hauteurs, le message collé en bas suffit. */}
      {faute && (
        <p
          className="mb-3 hidden rounded-xl bg-danger px-3 py-2 text-sm font-semibold text-white [@media(max-height:520px)]:block"
          data-round-faute
        >
          {faute}
        </p>
      )}
      <input type="hidden" name="equipmentId" value={r.id} />
      <input type="hidden" name={`t:${r.id}`} value={mode === "manuel" ? value : ""} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-fg">{r.name}</p>
          <p className="text-xs text-muted">
            {r.location ? `${r.location} · ` : ""}Plage {r.range}
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${done ? "bg-success/12 text-success" : "bg-warning/12 text-warning"}`}
        >
          Aujourd&apos;hui {r.todayCount}/{r.expected}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {r.last ? (
          <>
            Dernier relevé&nbsp;: {r.last}
            {r.lastConform === false && <span className="text-danger"> (hors plage)</span>}
          </>
        ) : (
          "Aucun relevé : donnée manquante"
        )}
      </p>
      {folded && (
        <button
          type="button"
          aria-label={`Refaire un relevé ${r.name}`}
          onClick={() => {
            flushSync(() => setRedo(true));
            card.current?.querySelector<HTMLInputElement>("[data-temp-input]")?.focus();
          }}
          className="-mb-2.5 mt-0.5 inline-flex min-h-11 touch-manipulation items-center text-sm font-semibold text-accent hover:underline"
        >
          Refaire un relevé
        </button>
      )}
      <div
        role="radiogroup"
        aria-label={`Mode de relevé ${r.name}`}
        className={`mt-3 grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1 ${folded ? "hidden" : "grid"}`}
      >
        {(
          [
            ["sonde", "Sonde connectée"],
            ["manuel", "Manuel"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={mode === k}
            onClick={() => setMode(k)}
            className={`min-h-11 rounded-btn text-sm font-semibold ${mode === k ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"}`}
          >
            {l}
          </button>
        ))}
      </div>
      {mode === "sonde" && (
        <div className="mt-3 rounded-xl border border-border bg-surface-2 p-3 text-sm" data-sensor-panel>
          {!r.sensor ? (
            <p className="text-muted">
              Aucune sonde connectée reliée à cet équipement&nbsp;: le relevé se fera tout seul dès qu&apos;une sonde y
              sera reliée.{" "}
              {canManage ? (
                <a href="/haccp/sondes" className="font-semibold text-accent hover:underline">
                  Relier une sonde
                </a>
              ) : (
                "Demandez à votre responsable de la relier."
              )}{" "}
              En attendant, passez en «&nbsp;Manuel&nbsp;».
            </p>
          ) : (
            <>
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-muted">Relevé automatique · {r.sensor.name}</span>
                <span
                  className={`text-2xl font-semibold tabular-nums ${r.sensor.conform === false ? "text-danger" : "text-fg"}`}
                >
                  {r.sensor.temperature ?? "Donnée manquante"}
                </span>
              </p>
              <p className="mt-1 text-xs text-muted">
                {r.sensor.at ? `Dernière mesure reçue le ${r.sensor.at}` : "Aucune mesure reçue pour l'instant"}
                {r.sensor.conform === false && (
                  <span className="text-danger"> (hors plage&nbsp;: action corrective ouverte)</span>
                )}
              </p>
              {r.sensor.silent && (
                <p className="mt-1 text-sm font-medium text-warning">
                  Sonde muette&nbsp;: faites le relevé en «&nbsp;Manuel&nbsp;».
                </p>
              )}
              <p className="mt-1 text-xs text-muted">Rien à saisir&nbsp;: la sonde enregistre elle-même le relevé.</p>
            </>
          )}
        </div>
      )}
      <div
        role="group"
        aria-label={`Saisie ${deNom(r.name)}`}
        className="mt-3 flex items-center gap-2"
        hidden={mode === "sonde" || folded}
      >
        <TemperatureInput
          neg={neg}
          digits={digits}
          onChange={(n, d) => {
            setNeg(n);
            setDigits(d);
          }}
          ariaLabel={`Température ${r.name}`}
          defaultNeg={negative}
          invalid={out}
          buttonClassName="h-14 w-14 shrink-0 rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
          inputClassName="h-14 min-w-0 flex-1 rounded-xl border px-4 text-right text-2xl font-semibold tabular-nums text-fg"
        />
        <span className="w-8 text-lg text-muted">°C</span>
      </div>
      {mode === "manuel" && negative && !neg && value !== "" && (
        <p className="mt-2 text-sm font-medium text-warning" data-temp-sign-hint>
          Température positive pour un froid négatif&nbsp;? Touchez ± pour la passer en «&nbsp;−&nbsp;».
        </p>
      )}
      {out && (
        <div className="mt-3 space-y-1">
          <p className="text-sm font-medium text-danger">Hors plage&nbsp;: que faites-vous&nbsp;?</p>
          <input
            name={`a:${r.id}`}
            maxLength={500}
            list="haccp-actions"
            required
            defaultValue={draft?.a}
            enterKeyHint="next"
            onKeyDown={champSuivant}
            data-temp-suite
            aria-label={`Action corrective ${r.name}`}
            placeholder="Action corrective (obligatoire)"
            className="h-12 w-full rounded-xl border border-danger px-3 text-sm text-fg"
          />
        </div>
      )}
      <details className="mt-2" hidden={folded} open={draft?.c ? true : undefined}>
        <summary
          aria-label={`Ajouter un commentaire : ${r.name}`}
          className="inline-flex min-h-8 cursor-pointer items-center text-xs text-muted"
        >
          Ajouter un commentaire
        </summary>
        <input
          name={`c:${r.id}`}
          defaultValue={draft?.c}
          aria-label={`Commentaire ${r.name}`}
          maxLength={500}
          enterKeyHint="next"
          onKeyDown={champSuivant}
          className="mt-2 h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
        />
      </details>
    </li>
  );
}
