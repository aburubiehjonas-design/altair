"use client";
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { unitCount } from "@/lib/format/quantite";
import { trouveMots } from "@/lib/format/sans-accent";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import { Search } from "lucide-react";
import { saveCountsAction, teamCountsAction, type StockState } from "../../actions";
import { OfflineNotice, useOfflineQueue } from "@/components/purchasing/offline-queue";
import { Alert, Button } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { countReview } from "@/lib/stock/count-review";
import { cn } from "@/components/ui/cn";
import { D, Money, formatEUR } from "@/lib/finance";
import { INVENTORY_GROUPS } from "@/lib/stock/inventory-groups";
import { compareZones, zoneOf } from "@/lib/stock/storage-zones";
import {
  pendingCountDraft,
  queuedCounts,
  readCountDraft,
  sameEntry,
  writeCountDraft,
  type CountEntries,
  type CountEntry as Entry,
} from "@/lib/stock/count-draft";
import { BarcodeScan } from "@/components/stock/barcode-scan";
import { isNum, normNum, packTotal, splitPacks } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { garderPage } from "@/lib/pwa/garder-page";
import { enFond } from "@/lib/web/coupure-reseau";
import { teamEntries } from "@/lib/stock/team-counts";

export type CountRow = {
  itemId: string;
  name: string;
  unit: string;
  category: string;
  categoryLabel: string;
  family: string | null;
  zone: string | null;
  packLabel: string | null;
  packSize: string | null;
  /** Quantité déjà enregistrée dans le brouillon (unités de stock), "" si non compté. */
  quantity: string;
  /** Stock théorique à la date du comptage (null = inconnu, aucun inventaire validé avant). */
  theoretical: string | null;
  /** Attendu selon les ventes × fiches (estimation) ; null si le produit n'est couvert par aucune fiche ou sans ventes. */
  expected?: string | null;
  lastPrice: string | null;
  /** Dernier prix HT par unité de stock (chiffrage estimé pendant le comptage), null si aucun prix. */
  unitPrice?: string | null;
  /** Code-barres normalisé du produit (scan). */
  barcode: string | null;
};

const idle: StockState = { status: "idle", message: null };
/** Relecture du comptage des collègues (tour 100), et attente la plus longue d'une réponse. */
const TEAM_MS = 20_000;
const TEAM_WAIT_MS = 10_000;
const storageKey = (id: string) => `altair.inventaire.${id}`;

/** Met à jour les saisies gardées sur l'appareil (stockage indisponible : ignoré, la sauvegarde est un confort). */
function keepOnDevice(id: string, change: (kept: CountEntries) => CountEntries) {
  writeStored(storageKey(id), writeCountDraft(change(readCountDraft(readStored(storageKey(id))))));
}

/** « · » devant chaque information sauf la première (classe sur l'élément : une règle « span + span » ralentit toute l'appli). */
const AFTER_DOT = "not-first:before:mx-1.5 not-first:before:content-['·']";

/** Saisie du comptage pensée pour le téléphone : grands boutons − / +, colis + unités, filtres, progression. */
export function CountForm({
  id,
  rows: initialRows,
  zones: zoneChoices,
}: {
  id: string;
  rows: CountRow[];
  zones: string[];
}) {
  const [rows] = useState(initialRows);
  // A-08 (audit Achats 14/12) : la zone se choisit une fois en haut (« Je compte dans… ») ; les produits sans zone
  // comptés sur cet appareil y sont rangés à l'enregistrement, sans liste déroulante par ligne.
  const [here, setHere] = useState("");
  const noZone = rows.filter((r) => !r.zone).length;
  const offline = useOfflineQueue(`inventaire.${id}`, saveCountsAction);
  // AC-08 : le service worker garde cette page d'inventaire pour la rouvrir sans réseau (public/sw.js).
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  // AC-08 : un envoi qui échoue faute de réseau garde le comptage sur l'appareil, au lieu de la page d'erreur.
  const { guard } = offline;
  const guarded = useMemo(() => guard(saveCountsAction), [guard]);
  const [s, a, p] = useEnvoiGarde(guarded, idle);
  const aSubmit = useKeptSubmit(s, a);
  const initial = useMemo(
    () =>
      Object.fromEntries(
        rows.map((r) => [
          r.itemId,
          r.quantity ? splitPacks(normNum(r.quantity), r.packSize) : { packs: "", units: "" },
        ]),
      ),
    [rows],
  );
  const [entries, setEntries] = useState<Record<string, Entry>>(initial);
  // Saisie non enregistrée retrouvée sur cet appareil (onglet fermé, batterie…), lue une fois à l'ouverture.
  const storedBackup = useStored(storageKey(id));
  const [cat, setCat] = useState<string>("");
  // Comptage zone par zone dès qu'un produit a une zone (chambre froide, réserve, bar, cave…).
  const byZone = rows.some((r) => r.zone);
  // Seuls les produits touchés sur cet appareil sont envoyés : deux personnes comptent deux zones sans s'écraser.
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const backup = useMemo(
    () => pendingCountDraft(readCountDraft(storedBackup), initial, touched),
    [storedBackup, initial, touched],
  );
  const [q, setQ] = useState("");
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [scan, setScan] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const onScan = (code: string) => {
    const r = rows.find((x) => x.barcode === code);
    if (!r) {
      setScan({
        tone: "warning",
        text: `Code ${code} inconnu : ajoutez-le sur la fiche du produit (son code-barres) pour le retrouver au prochain scan.`,
      });
      return;
    }
    setCat("");
    setOnlyTodo(false);
    setQ(r.name);
    setScan({ tone: "success", text: `${r.name} : saisissez la quantité comptée.` });
  };

  // Après un enregistrement réussi, ce qui vient de partir n'est plus « à envoyer » : le renvoyer au prochain enregistrement
  // écraserait la correction d'un collègue. Une quantité changée pendant l'envoi reste à envoyer.
  const [sent, setSent] = useState<CountEntries>({});
  const lastSent = useRef<CountEntries>({});
  const markSent = () => {
    const now = Object.fromEntries([...touched].map((i) => [i, entries[i] ?? EMPTY_ENTRY]));
    lastSent.current = now;
    setSent(now);
  };
  // Tour 83 : écran rouvert sans réseau avec un envoi en attente. Ses quantités reviennent à l'écran : sinon un second
  // enregistrement ne contenait que les nouvelles et remplaçait le premier dans l'envoi.
  const [resumed, setResumed] = useState<CountEntries | null>(null);
  if (!resumed && backup && !touched.size && offline.fields && !offline.other) {
    const queued = queuedCounts(backup, offline.fields, new Map(rows.map((r) => [r.itemId, r.packSize])));
    setResumed(queued);
    setSent(queued);
    setEntries((v) => ({ ...v, ...backup }));
    setTouched(new Set(Object.keys(backup)));
  }
  useEffect(() => {
    if (resumed) lastSent.current = resumed;
  }, [resumed]);
  const stateChanged = useChanged(s);
  const queueChanged = useChanged(offline.sent);
  if ((stateChanged && s.status === "success") || (queueChanged && offline.sent?.status === "success"))
    setTouched((t) => new Set([...t].filter((i) => !(i in sent) || !sameEntry(entries[i], sent[i]))));
  useEffect(() => {
    if (s.status !== "success" && offline.sent?.status !== "success") return;
    const done = lastSent.current;
    keepOnDevice(id, (kept) => Object.fromEntries(Object.entries(kept).filter(([i, e]) => !sameEntry(e, done[i]))));
  }, [s, offline.sent, id]);
  // Tour 83 : le service worker ne garde que les pages ouvertes par une adresse. « Nouvel inventaire » arrive ici sans
  // recharger : la page est donc gardée à l'ouverture, puis après chaque enregistrement (copie avec les bonnes quantités).
  const saved = s.status === "success" ? s : null;
  const sentLater = offline.sent?.status === "success" ? offline.sent : null;
  useEffect(() => {
    const t = setTimeout(() => void garderPage(`/stocks/inventaires/${id}`), 1500);
    return () => clearTimeout(t);
  }, [id, saved, sentLater]);

  // Tour 100 : à deux sur le même inventaire, chacun voit avancer le comptage de l'autre. Avant, l'écran gardait les
  // quantités de l'ouverture : « 12 produits pas encore comptés » s'affichait avant de valider, alors qu'ils l'étaient.
  // Une quantité tapée ici et pas encore enregistrée n'est jamais remplacée.
  const [validatedElsewhere, setValidatedElsewhere] = useState(false);
  const live = useRef({ touched, validated: s.status === "success" });
  useEffect(() => {
    live.current = { touched, validated: s.status === "success" };
  });
  useEffect(() => {
    const pull = async () => {
      if (document.visibilityState !== "visible" || navigator.onLine === false) return;
      const before = live.current.touched;
      const r = await enFond(() => teamCountsAction(id), TEAM_WAIT_MS).catch(() => null);
      // Un geste ou un enregistrement pendant la lecture : la réponse est déjà ancienne, la suivante sera juste.
      if (!r || live.current.touched !== before) return;
      if (r.status !== "draft") {
        if (!live.current.validated) setValidatedElsewhere(true);
        return;
      }
      setEntries((v) => teamEntries(rows, v, r.lines, before));
    };
    const t = window.setInterval(() => void pull(), TEAM_MS);
    const back = () => void pull();
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [id, rows]);

  // Fonction stable : une ligne mémorisée (CountLine) ne se redessine que si SA saisie change. Avec 1 000 produits,
  // redessiner toute la liste à chaque chiffre tapé prenait jusqu'à 0,9 s par touche sur un téléphone moyen (audit 23/12).
  const set = useCallback(
    (itemId: string, patch: Partial<Entry>) => {
      setTouched((t) => (t.has(itemId) ? t : new Set(t).add(itemId)));
      setEntries((v) => {
        const entry = { ...(v[itemId] ?? EMPTY_ENTRY), ...patch };
        keepOnDevice(id, (kept) => ({ ...kept, [itemId]: entry }));
        return { ...v, [itemId]: entry };
      });
    },
    [id],
  );

  // Totaux calculés une fois par saisie (et non à chaque lecture : compteurs, puces, chiffrage, filtres).
  const totals = useMemo(
    () => new Map(rows.map((r) => [r.itemId, entryTotal(entries[r.itemId], r.packSize)] as const)),
    [rows, entries],
  );
  const totalOf = (r: CountRow) => totals.get(r.itemId) ?? null;
  const invalidOf = (r: CountRow) => entryInvalid(entries[r.itemId]);
  const counted = rows.filter((r) => totalOf(r) !== null).length;
  const faulty = rows.filter(invalidOf);
  const invalid = faulty.length > 0;

  const chipOf = (r: CountRow) => (byZone ? zoneOf(r.zone) : r.category);
  const chips = useMemo(() => {
    if (byZone) return [...new Set(rows.map((r) => zoneOf(r.zone)))].sort(compareZones).map((z) => [z, z] as const);
    const m = new Map(rows.map((r) => [r.category, r.categoryLabel]));
    return INVENTORY_GROUPS.filter((g) => m.has(g.code)).map((g) => [g.code, g.label] as const);
  }, [rows, byZone]);
  // Chiffrage estimé pendant le comptage (dernier prix connu) ; la valeur définitive est calculée à la validation.
  const estimate = useMemo(() => {
    const by = new Map<string, D>();
    let total = new D(0);
    let noPrice = 0;
    for (const r of rows) {
      const t = totalOf(r);
      if (t === null) continue;
      if (!r.unitPrice) {
        noPrice += 1;
        continue;
      }
      const v = t.times(r.unitPrice);
      by.set(r.category, (by.get(r.category) ?? new D(0)).plus(v));
      total = total.plus(v);
    }
    return { by, total, noPrice };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- totalOf lit rows et entries, déjà listés
  }, [rows, entries]);
  const clearUnpriced = () => {
    const ids = rows.filter((r) => !r.unitPrice && totalOf(r) !== null).map((r) => r.itemId);
    if (!ids.length) return;
    setTouched((t) => new Set([...t, ...ids]));
    const emptied = Object.fromEntries(ids.map((i) => [i, EMPTY_ENTRY]));
    setEntries((v) => ({ ...v, ...emptied }));
    keepOnDevice(id, (kept) => ({ ...kept, ...emptied }));
  };
  const eur = (d: D) => formatEUR(Money.of(d.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)));
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!cat || chipOf(r) === cat) &&
      (!onlyTodo || totalOf(r) === null) &&
      (!needle || trouveMots(`${r.name} ${r.family ?? ""}`, needle)),
  );
  const groups = new Map<string, CountRow[]>();
  for (const r of shown) {
    const key = r.family ?? "Autres";
    const k = cat ? key : `${byZone ? zoneOf(r.zone) : r.categoryLabel} · ${key}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const ordered = [...groups.entries()].sort(
    ([x], [y]) =>
      (byZone && !cat ? compareZones(x.split(" · ")[0]!, y.split(" · ")[0]!) : 0) || x.localeCompare(y, "fr"),
  );

  return (
    <form
      data-brouillon
      action={a}
      onSubmit={(e) => {
        const send = (ev: FormEvent<HTMLFormElement>) => {
          markSent();
          if (offline.keepIfOffline(ev)) return;
          aSubmit(ev);
        };
        const by = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (by?.value !== "validate") return send(e);
        // Valider ne se défait pas, et le bouton est sous le pouce à côté d'« Enregistrer » : on relit d'abord.
        const message = countReview(rows.map((r) => ({ ...r, total: totalOf(r) })));
        confirmSubmit(e, { message, confirmLabel: "Valider l'inventaire", danger: false }, send);
      }}
      className="space-y-4"
    >
      <input type="hidden" name="id" value={id} />
      {here && <input type="hidden" name="zone" value={here} />}
      <OfflineNotice queue={offline} what="le comptage" />
      {validatedElsewhere && (
        <Alert tone="warning" title="Cet inventaire vient d'être validé sur un autre appareil">
          Il ne peut plus être modifié.{" "}
          <a href={`/stocks/inventaires/${id}`} className="font-semibold underline underline-offset-2">
            Voir le résultat
          </a>
        </Alert>
      )}
      {rows
        .filter((r) => touched.has(r.itemId))
        .map((r) => {
          const t = totalOf(r);
          return (
            <Fragment key={r.itemId}>
              <input type="hidden" name={`q:${r.itemId}`} value={t === null ? "" : t.toString()} />
              <input type="hidden" name={`u:${r.itemId}`} value={r.unit} />
            </Fragment>
          );
        })}

      {backup && (
        <Alert tone="warning" title="Une saisie non enregistrée a été retrouvée sur cet appareil">
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEntries((v) => ({ ...v, ...backup }));
                setTouched((t) => new Set([...t, ...Object.keys(backup)]));
              }}
            >
              Reprendre cette saisie
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                keepOnDevice(id, (kept) => Object.fromEntries(Object.entries(kept).filter(([i]) => !(i in backup))))
              }
            >
              L&apos;ignorer
            </Button>
          </div>
        </Alert>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              aria-label="Rechercher un produit"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Rechercher un produit ou une famille"
              className="h-11 w-full rounded-btn border border-border pl-9 pr-3 text-sm text-fg shadow-xs placeholder:text-muted lg:h-10"
            />
          </div>
          <BarcodeScan onCode={onScan} label="Scanner" />
        </div>
        {noZone > 0 && zoneChoices.length > 0 && (
          <label className="flex flex-wrap items-center gap-2 text-meta" data-count-here>
            <span className="text-muted">Je compte dans</span>
            <select
              value={here}
              onChange={(e) => setHere(e.target.value)}
              className="h-11 rounded-btn border border-border bg-surface px-2 text-sm lg:h-10"
              aria-label="Zone où je compte"
            >
              <option value="">— (ne pas ranger)</option>
              {zoneChoices.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            {here && (
              <span className="text-muted">
                Les {noZone} produit{noZone > 1 ? "s" : ""} sans zone que vous comptez y seront rangés.
              </span>
            )}
          </label>
        )}
        {scan && (
          <div aria-live="polite" data-scan-result>
            <Alert tone={scan.tone} title={scan.text} />
          </div>
        )}
        <div
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label={byZone ? "Zone" : "Catégorie"}
          data-count-chips={byZone ? "zone" : "categorie"}
        >
          {[["", "Tout"] as const, ...chips].map(([code, label]) => {
            const list = code ? rows.filter((r) => chipOf(r) === code) : rows;
            const done = list.filter((r) => totalOf(r) !== null).length;
            return (
              <button
                key={code || "all"}
                type="button"
                onClick={() => setCat(code)}
                aria-pressed={cat === code}
                data-chip={code || "tout"}
                className={cn(
                  "h-10 shrink-0 rounded-full border px-3.5 text-meta font-semibold touch-manipulation",
                  cat === code
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg",
                )}
              >
                {label}{" "}
                <span className={cn("num ml-1 text-xs", done === list.length && list.length ? "text-success" : "")}>
                  {done}/{list.length}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-meta">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={onlyTodo}
              onChange={(e) => setOnlyTodo(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />{" "}
            À compter
          </label>
        </div>
      </div>

      {!shown.length && (
        <p className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-4 py-10 text-center text-sm text-muted">
          {onlyTodo ? "Tous les produits affichés sont comptés." : "Aucun produit ne correspond."}
        </p>
      )}

      <div className="space-y-5">
        {ordered.map(([title, list]) => {
          const done = list.filter((r) => totalOf(r) !== null).length;
          return (
            <section key={title} aria-label={title}>
              <header className="mb-1.5 flex items-baseline justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">{title}</h3>
                <span className={cn("num text-xs", done === list.length ? "text-success" : "text-muted")}>
                  {done} / {list.length}
                </span>
              </header>
              <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                {list.map((r) => (
                  <CountLine key={r.itemId} r={r} entry={entries[r.itemId] ?? EMPTY_ENTRY} onChange={set} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-count-estimate aria-label="Chiffrage estimé">
        <div className="rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Total de l&apos;inventaire</p>
          <p className="num text-sm font-bold">{eur(estimate.total)} HT</p>
        </div>
        {INVENTORY_GROUPS.map((g) => (
          <div key={g.code} className="rounded-xl border border-border bg-surface px-3 py-2" data-estimate={g.code}>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">{g.label}</p>
            <p className="num text-sm font-bold">{eur(estimate.by.get(g.code) ?? new D(0))} HT</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        Estimation au dernier prix{estimate.noPrice ? ` · ${estimate.noPrice} sans prix` : ""}. Vide = non compté, 0 =
        absent.
        {/* Tour 14 (v0.867) : la validation refuse les produits comptés sans prix d'achat et demande de vider leur quantité ;
            avec 25 produits concernés, il fallait les vider un par un. Ce bouton le fait en un geste (ils seront comptés au
            prochain inventaire). */}
        {estimate.noPrice > 0 && (
          <>
            {" "}
            <button
              type="button"
              onClick={clearUnpriced}
              className="font-semibold text-accent underline underline-offset-2 touch-manipulation"
              data-clear-unpriced
            >
              Vider {estimate.noPrice > 1 ? `ces ${estimate.noPrice} produits` : "ce produit"}
            </button>
          </>
        )}
      </p>

      <div className="sticky bottom-[var(--tabbar-h)] z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 sm:py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="num text-sm font-medium leading-tight">
              {counted} / {rows.length} <span className="hidden min-[400px]:inline">produits </span>comptés
            </p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
              <div
                className="h-full rounded-full bg-accent transition-[width]"
                style={{ width: `${rows.length ? Math.round((counted / rows.length) * 100) : 0}%` }}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>
              Enregistrer
            </Button>
            <Button type="submit" name="intent" value="validate" disabled={p || invalid || !counted}>
              Valider
            </Button>
          </div>
        </div>
        {faulty[0] && (
          <div className="mt-2">
            <NumberFault
              id={faulty[0].itemId}
              name={faulty[0].name}
              why={numberFault(
                Object.values(entries[faulty[0].itemId] ?? {}).find((x) => x.trim() !== "" && !isNum(x)) ?? "",
                "quantité",
              )}
              others={faulty.length - 1}
              reveal={() => {
                setQ("");
                setCat("");
              }}
            />
          </div>
        )}
        {/* Tour 83 : « Brouillon enregistré » restait affiché après une nouvelle saisie, pas encore enregistrée. */}
        {s.status === "success" && touched.size > 0 && !p && (
          <p className="mt-2 text-xs text-muted" data-count-unsaved>
            {touched.size} produit{touched.size > 1 ? "s" : ""} à enregistrer.
          </p>
        )}
        {!invalid && !counted && (
          <p className="mt-2 text-xs text-muted">Comptez au moins un produit pour pouvoir valider.</p>
        )}
        <div aria-live="polite" className="empty:hidden mt-2">
          {s.message && (s.status !== "success" || !touched.size) && (
            <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
          )}
        </div>
      </div>
    </form>
  );
}

const EMPTY_ENTRY: Entry = { packs: "", units: "" };
const entryTotal = (e: Entry | undefined, packSize: string | null) =>
  e ? packTotal(e.packs, e.units, packSize) : null;
const entryInvalid = (e: Entry | undefined) =>
  !!e && ((e.packs.trim() !== "" && !isNum(e.packs)) || (e.units.trim() !== "" && !isNum(e.units)));

const CountLine = memo(function CountLine({
  r,
  entry,
  onChange: change,
}: {
  r: CountRow;
  entry: Entry;
  onChange: (itemId: string, p: Partial<Entry>) => void;
}) {
  const total = entryTotal(entry, r.packSize);
  const invalid = entryInvalid(entry);
  const onChange = (p: Partial<Entry>) => change(r.itemId, p);
  const ref = r.expected ?? r.theoretical;
  // Pas d'écart contre un théorique inconnu ou nul (stock jamais suivi) : il n'aurait aucun sens (A-08).
  const gap = total !== null && ref != null && !new D(ref).isZero() ? total.minus(ref) : null;
  const pack = r.packSize ? `${r.packLabel ?? "Colis"} de ${unitCount(r.packSize, r.unit)}` : null;
  return (
    <li
      data-ligne={r.itemId}
      className={cn(
        // Lignes hors écran non dessinées par le navigateur (content-visibility) : avec 1 000 produits, chaque chiffre
        // tapé recalculait la mise en page des ~18 000 éléments de la page.
        "flex flex-col gap-2 px-3 py-2.5 [contain-intrinsic-size:auto_7rem] [content-visibility:auto] sm:flex-row sm:items-center sm:gap-4",
        total !== null && "bg-success/5",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{r.name}</p>
        {/* Séparateur « · » seulement ENTRE deux informations (avant : « · aucun prix » quand rien ne précédait). */}
        <p className="mt-0.5 text-xs text-muted">
          {r.theoretical !== null && !new D(r.theoretical).isZero() && (
            <span className={AFTER_DOT}>Théorique : {unitCount(r.theoretical, r.unit)}</span>
          )}
          {r.expected != null && (
            <span
              className={AFTER_DOT}
              title="Stock théorique moins la consommation des ventes de caisse d'après les fiches (estimation)"
            >
              attendu selon les ventes : {unitCount(r.expected, r.unit)}
            </span>
          )}
          {gap !== null && !gap.isZero() && (
            <span className={cn(AFTER_DOT, "font-medium", gap.lt(0) ? "text-warning" : "text-info")}>
              écart {gap.gt(0) ? "+" : "−"}
              {unitCount(gap.abs(), r.unit)}
            </span>
          )}
          <span className={AFTER_DOT} data-count-price>
            {r.lastPrice ?? "aucun prix"}
          </span>
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {pack && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wider text-muted">{pack}</p>
            <Stepper
              label={`Colis ${r.name}`}
              value={entry.packs}
              onChange={(v) => onChange({ packs: v })}
              invalid={invalid && entry.packs !== "" && !isNum(entry.packs)}
            />
          </div>
        )}
        <div>
          {pack && <p className="mb-1 text-xs uppercase tracking-wider text-muted">+ au détail</p>}
          <Stepper
            label={`Quantité ${r.name}`}
            value={entry.units}
            onChange={(v) => onChange({ units: v })}
            unit={r.unit}
            invalid={invalid && entry.units !== "" && !isNum(entry.units)}
          />
        </div>
        {pack && total !== null && <p className="num pb-3 text-xs text-muted lg:pb-2">= {unitCount(total, r.unit)}</p>}
      </div>
    </li>
  );
});
