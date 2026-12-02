"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { submitRoundAction, syncOfflineReadingsAction } from "./actions";
import { batchFromForm, pendingCount, readQueue, writeQueue, type OfflineBatch } from "@/lib/haccp/offline-queue";
import { Alert } from "@/components/ui/primitives";

export type RoundRow = { id: string; name: string; location: string | null; min: string | null; max: string | null; range: string; todayCount: number; expected: number; last: string | null; lastConform: boolean | null };

export const CORRECTIVE_ACTIONS = [
  "Porte mal fermée : refermée, contrôle refait 30 min après",
  "Produits transférés dans un autre équipement",
  "Thermostat réglé, contrôle refait 30 min après",
  "Dégivrage en cours, contrôle refait après",
  "Produits contrôlés : à cœur conformes, conservés",
  "Produits jetés (température trop élevée trop longtemps)",
  "Technicien appelé",
];

/** Valeur affichée seulement (aide à la saisie) : la conformité officielle est recalculée par le serveur en Decimal. */
const num = (v: string) => Number(v.replace(",", ".").replace("−", "-"));

/** Tournée des températures sur téléphone : un champ par équipement, signe − prérempli pour le froid négatif, action corrective demandée si hors plage. */
export function RoundForm({ establishmentId, rows }: { establishmentId: string; rows: RoundRow[] }) {
  const [s, setS] = useState<{ status: "idle" | "success" | "error"; message: string | null }>({ status: "idle", message: null });
  const [pending, setPending] = useState(false);
  const [round, setRound] = useState(0);
  const offline = useOfflineQueue(establishmentId);
  // Chaque relevé reçoit son identifiant sur l'appareil avant l'envoi. Sans réseau, ou si l'envoi échoue (Wi-Fi sans Internet,
  // serveur injoignable), la tournée est gardée sur l'appareil avec l'heure réelle du relevé et repart toute seule ensuite :
  // aucune saisie n'est perdue, aucune n'est comptée deux fois. Une erreur de saisie laisse le formulaire tel quel.
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity() || pending) return;
    const batch = batchFromForm(new FormData(form), () => crypto.randomUUID(), new Date());
    if (!batch) { setS({ status: "error", message: "Saisissez au moins une température." }); return; }
    const keepIt = () => { if (offline.keep(batch)) { setS({ status: "idle", message: null }); setRound((r) => r + 1); } };
    if (typeof navigator !== "undefined" && navigator.onLine === false) { keepIt(); return; }
    setPending(true);
    try {
      const r = await submitRoundAction({ establishmentId: batch.establishmentId, readAt: batch.readAt, entries: batch.entries });
      if (r.ok) { offline.clearNotice(); setS({ status: "success", message: r.message }); setRound((x) => x + 1); }
      else if (r.retry) keepIt();
      else setS({ status: "error", message: r.message });
    } catch {
      keepIt();
    } finally {
      setPending(false);
    }
  }
  // Filtre par zone (emplacement de l'équipement) : les lignes masquées gardent leur saisie et partent avec le formulaire.
  const zones = [...new Set(rows.map((r) => r.location?.trim()).filter((z): z is string => !!z))].sort((a, b) => a.localeCompare(b, "fr"));
  const [zone, setZone] = useState<string | null>(null);
  const visible = (r: RoundRow) => zone === null || (zone === "" ? !r.location?.trim() : r.location?.trim() === zone);
  return (
    <form onSubmit={onSubmit} className="space-y-3" key={round}>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <datalist id="haccp-actions">{CORRECTIVE_ACTIONS.map((a) => <option key={a} value={a} />)}</datalist>
      {zones.length > 0 && (
        <div role="group" aria-label="Zone" className="flex flex-wrap gap-2">
          {[{ k: null, l: "Toutes les zones" }, ...zones.map((z) => ({ k: z, l: z })), ...(rows.some((r) => !r.location?.trim()) ? [{ k: "", l: "Sans zone" }] : [])].map((z) => {
            const n = z.k === null ? rows.length : rows.filter((r) => (z.k === "" ? !r.location?.trim() : r.location?.trim() === z.k)).length;
            return <button key={z.k ?? "*"} type="button" aria-pressed={zone === z.k} onClick={() => setZone(z.k)}
              className={`min-h-11 rounded-full border px-4 text-sm font-medium ${zone === z.k ? "border-accent bg-accent-soft text-fg" : "border-border-strong bg-surface text-fg shadow-xs hover:bg-surface-2"}`}>{z.l} ({n})</button>;
          })}
        </div>
      )}
      <ul className="space-y-3">{rows.map((r) => <Row key={r.id} r={r} hidden={!visible(r)} />)}</ul>
      <div className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-4">
        <div aria-live="polite">
          {offline.notice && <Alert tone={offline.notice.tone} title={offline.notice.text} />}
          {!offline.notice && s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        </div>
        {offline.pending > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-fg">
            <span>{offline.pending} relevé(s) gardé(s) sur cet appareil, en attente de réseau.{offline.failed ? ` ${offline.failed}` : ""}</span>
            <span className="flex gap-2">
              <button type="button" onClick={offline.flush} className="min-h-11 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Envoyer maintenant</button>
              {offline.failed && <button type="button" onClick={offline.dropFailed} className="min-h-11 rounded-[10px] border border-danger/25 bg-danger/8 px-3 text-sm font-semibold text-danger hover:border-danger">Supprimer les relevés refusés</button>}
            </span>
          </div>
        )}
        <button type="submit" disabled={pending} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">
          {pending ? "Enregistrement…" : "Enregistrer les relevés"}
        </button>
      </div>
    </form>
  );
}

/** File des tournées saisies hors ligne : gardées sur l'appareil, envoyées au retour du réseau (une seule fois chacune). */
function useOfflineQueue(establishmentId: string) {
  const [queue, setQueue] = useState<OfflineBatch[]>([]);
  const [notice, setNotice] = useState<{ tone: "success" | "danger" | "warning"; text: string } | null>(null);
  const busy = useRef(false);
  const store = () => { try { return window.localStorage; } catch { return null; } };
  const flush = useCallback(async () => {
    if (busy.current || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    busy.current = true;
    try {
      let sent = 0;
      for (const b of readQueue(store())) {
        if (b.error) continue;
        let r: Awaited<ReturnType<typeof syncOfflineReadingsAction>>;
        try { r = await syncOfflineReadingsAction({ establishmentId: b.establishmentId, readAt: b.readAt, entries: b.entries }); } catch { break; }
        if (r.retry) break;
        const rest = readQueue(store()).flatMap((x) => (x.id !== b.id ? [x] : r.ok ? [] : [{ ...x, error: r.message }]));
        writeQueue(store(), rest);
        if (r.ok) sent += b.entries.length; else setNotice({ tone: "danger", text: `Relevé hors ligne refusé : ${r.message}` });
      }
      if (sent) setNotice({ tone: "success", text: `${sent} relevé(s) saisi(s) hors ligne envoyé(s).` });
    } finally {
      busy.current = false;
      setQueue(readQueue(store()));
    }
  }, []);
  useEffect(() => {
    setQueue(readQueue(store()));
    void flush();
    const on = () => void flush();
    window.addEventListener("online", on);
    // Wi-Fi « connecté » sans Internet : l'évènement « online » ne vient jamais, on réessaie donc régulièrement.
    const timer = window.setInterval(on, 60_000);
    return () => { window.removeEventListener("online", on); window.clearInterval(timer); };
  }, [flush]);
  const keep = (b: OfflineBatch) => {
    const q = [...readQueue(store()), b];
    if (!writeQueue(store(), q)) { setNotice({ tone: "danger", text: "Pas de réseau et stockage de l'appareil indisponible : notez les relevés et saisissez-les au retour du réseau." }); return false; }
    setQueue(q);
    setNotice({ tone: "warning", text: `Envoi impossible pour le moment : ${b.entries.length} relevé(s) gardé(s) sur l'appareil avec l'heure de saisie. Envoi automatique dès que le serveur répond.` });
    return true;
  };
  const dropFailed = () => { const q = readQueue(store()).filter((b) => !b.error); writeQueue(store(), q); setQueue(q); setNotice(null); };
  const mine = queue.filter((b) => b.establishmentId === establishmentId);
  const failedN = pendingCount(mine.filter((b) => b.error));
  return { pending: pendingCount(mine), failed: failedN ? `${failedN} refusé(s) : ${mine.find((b) => b.error)?.error}` : "", notice, keep, clearNotice: () => setNotice(null), flush: () => void flush(), dropFailed };
}

function Row({ r, hidden }: { r: RoundRow; hidden?: boolean }) {
  const negative = r.max !== null && num(r.max) <= 0;
  const [neg, setNeg] = useState(negative);
  const [digits, setDigits] = useState("");
  const clean = digits.replace(/^[-−+]/, "").trim();
  const value = clean ? `${neg ? "-" : ""}${clean}` : "";
  const t = value ? num(value) : NaN;
  const out = !Number.isNaN(t) && ((r.min !== null && t < num(r.min)) || (r.max !== null && t > num(r.max)));
  const done = r.todayCount >= r.expected;
  return (
    <li hidden={hidden && !out} className={`rounded-2xl border bg-surface p-4 shadow-xs ${out ? "border-danger" : "border-border"}`}>
      <input type="hidden" name="equipmentId" value={r.id} />
      <input type="hidden" name={`t:${r.id}`} value={value} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-fg">{r.name}</p>
          <p className="text-xs text-muted">{r.location ? `${r.location} · ` : ""}Plage {r.range}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${done ? "bg-success/12 text-success" : "bg-warning/12 text-warning"}`}>Aujourd&apos;hui {r.todayCount}/{r.expected}</span>
      </div>
      <p className="mt-1 text-[11px] text-muted">{r.last ? <>Dernier relevé : {r.last}{r.lastConform === false && <span className="text-danger"> (hors plage)</span>}</> : "Aucun relevé : donnée manquante"}</p>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={() => setNeg((v) => !v)} aria-label={neg ? "Température négative (appuyer pour passer en positif)" : "Température positive (appuyer pour passer en négatif)"}
          className="h-14 w-14 shrink-0 rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg touch-manipulation">{neg ? "−" : "+"}</button>
        <input aria-label={`Température ${r.name}`} inputMode="decimal" autoComplete="off" enterKeyHint="next" value={digits}
          onChange={(e) => { const v = e.target.value; if (/^[-−]/.test(v)) setNeg(true); setDigits(v.replace(/[^\d,.]/g, "")); }}
          placeholder={negative ? "18" : "3,5"}
          className={`h-14 min-w-0 flex-1 rounded-xl border px-4 text-right text-2xl font-semibold tabular-nums text-fg ${out ? "border-danger" : "border-border"}`} />
        <span className="w-8 text-lg text-muted">°C</span>
      </div>
      {out && (
        <div className="mt-3 space-y-1">
          <p className="text-sm font-medium text-danger">Hors plage : que faites-vous ?</p>
          <input name={`a:${r.id}`} list="haccp-actions" required aria-label={`Action corrective ${r.name}`} placeholder="Action corrective (obligatoire)"
            className="h-12 w-full rounded-xl border border-danger px-3 text-sm text-fg" />
        </div>
      )}
      <details className="mt-2"><summary className="cursor-pointer text-xs text-muted">Ajouter un commentaire</summary>
        <input name={`c:${r.id}`} aria-label={`Commentaire ${r.name}`} maxLength={500} className="mt-2 h-10 w-full rounded-[10px] border border-border px-3 text-sm text-fg" />
      </details>
    </li>
  );
}
