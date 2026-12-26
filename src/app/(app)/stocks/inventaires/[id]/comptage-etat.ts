"use client";
/** Comptage d'inventaire : saisies, brouillon de l'appareil, envoi et relecture du comptage des collègues. */
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useStored } from "@/lib/react/use-stored";
import { saveCountsAction, teamCountsAction } from "../../actions";
import { useOfflineQueue } from "@/components/purchasing/offline-queue";
import {
  pendingCountDraft,
  queuedCounts,
  readCountDraft,
  sameEntry,
  type CountEntries,
  type CountEntry as Entry,
} from "@/lib/stock/count-draft";
import { normNum, splitPacks } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { garderPage } from "@/lib/pwa/garder-page";
import { enFond } from "@/lib/web/coupure-reseau";
import { teamEntries } from "@/lib/stock/team-counts";
import { EMPTY_ENTRY, idle, keepOnDevice, storageKey, TEAM_MS, TEAM_WAIT_MS, type CountRow } from "./comptage-commun";

export type Comptage = ReturnType<typeof useComptage>;

export function useComptage(id: string, initialRows: CountRow[]) {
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

  const validatedElsewhere = useEquipe({ id, rows, touched, saved: s.status === "success", setEntries });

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
  return {
    id,
    rows,
    here,
    setHere,
    noZone,
    offline,
    s,
    a,
    p,
    aSubmit,
    entries,
    setEntries,
    cat,
    setCat,
    byZone,
    touched,
    setTouched,
    backup,
    q,
    setQ,
    onlyTodo,
    setOnlyTodo,
    scan,
    onScan,
    markSent,
    validatedElsewhere,
    set,
  };
}

/** Vrai si l'inventaire a été validé sur un autre appareil. */
function useEquipe({
  id,
  rows,
  touched,
  saved,
  setEntries,
}: {
  id: string;
  rows: CountRow[];
  /** Produits saisis ici. */ touched: Set<string>;
  /** Dernier enregistrement réussi. */ saved: boolean;
  setEntries: Dispatch<SetStateAction<Record<string, Entry>>>;
}) {
  // Tour 100 : à deux sur le même inventaire, chacun voit avancer le comptage de l'autre. Avant, l'écran gardait les
  // quantités de l'ouverture : « 12 produits pas encore comptés » s'affichait avant de valider, alors qu'ils l'étaient.
  // Une quantité tapée ici et pas encore enregistrée n'est jamais remplacée.
  const [validatedElsewhere, setValidatedElsewhere] = useState(false);
  const live = useRef({ touched, validated: saved });
  useEffect(() => {
    live.current = { touched, validated: saved };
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
  }, [id, rows, setEntries]);
  return validatedElsewhere;
}
