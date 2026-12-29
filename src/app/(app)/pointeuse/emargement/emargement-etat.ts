"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { EmargementRow } from "@/lib/services/team/emargement";
import { estMessageCoupure, gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { validateEmargementAction } from "../actions";
import { overlappingKeys } from "@/lib/team/emargement";
import { draftMinutes, initialDraft, type Draft } from "./emargement-commun";

/** Lignes cochées, heures réelles en cours de saisie et validation en lot. */
export function useEmargement(rows: EmargementRow[], canValidate: boolean) {
  const router = useRouter();
  // Seules les lignes touchées sont gardées : les autres suivent les pointages qui arrivent pendant que la page est ouverte.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const editable = (r: EmargementRow) => canValidate && !!r.shiftId && r.status === "a_traiter";
  const selectable = useMemo(
    () => rows.filter((r) => canValidate && r.shiftId && r.status === "a_traiter"),
    [rows, canValidate],
  );
  const draftOf = (r: EmargementRow) => drafts[r.key] ?? initialDraft(r);
  const ready = (r: EmargementRow) => {
    const d = draftOf(r);
    return d.mode === "noshow" || draftMinutes(d) !== null;
  };
  const set = (key: string, patch: Partial<Draft>) =>
    setDrafts((all) => {
      const r = rows.find((x) => x.key === key)!;
      return { ...all, [key]: { ...(all[key] ?? initialDraft(r)), ...patch } };
    });
  const toggle = (key: string, on: boolean) =>
    setChecked((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  // Fin de pause oubliée (tour 132) : « Tout sélectionner » la laisse de côté tant que ses heures n'ont pas été regardées.
  const bulk = selectable.filter((r) => (!r.real?.breakUnended && !r.real?.farFromPlan) || drafts[r.key]);
  const allOn = bulk.length > 0 && bulk.every((r) => checked.has(r.key));
  const byHand = selectable.filter((r) => !bulk.includes(r) && !checked.has(r.key)).length;
  // Une ligne validée entre-temps par quelqu'un d'autre n'a plus de case : elle ne compte plus dans la sélection.
  const chosen = selectable.filter((r) => checked.has(r.key));
  const blocked = chosen.filter((r) => !ready(r));

  const validate = () => {
    const items = chosen.filter(ready).map((r) => {
      const d = draftOf(r);
      return {
        shiftId: r.shiftId!,
        noShow: d.mode === "noshow",
        actualStart: d.mode === "hours" ? d.start : null,
        actualEnd: d.mode === "hours" ? d.end : null,
        actualBreakMinutes: d.mode === "hours" ? Number(d.pause) || 0 : null,
        // Deux repas prévus restent deux : la case dit seulement s'il y en a (AP-105).
        meals: d.mode === "hours" && d.meal ? Math.max(1, r.meals) : 0,
        ...(d.vu && { vu: d.vu }),
      };
    });
    if (!items.length) return;
    start(async () => {
      const r = await gesteSansCoupure(validateEmargementAction(items));
      setMsg({ ok: r.ok, text: r.message });
      // Coupure de réseau : les lignes restent cochées pour recommencer.
      if (estMessageCoupure(r.message)) return;
      // Les lignes refusées restent cochées avec leurs heures : il n'y a plus qu'à corriger et valider.
      const failed = new Set(("failed" in r && r.failed) || (r.ok ? [] : items.map((i) => i.shiftId)));
      setChecked(failed);
      // Le refus a donné les nouveaux horaires : la validation suivante passe en connaissance de cause.
      setDrafts((all) =>
        Object.fromEntries(
          Object.entries(all)
            .filter(([k]) => failed.has(k) || !checked.has(k))
            .map(([k, d]) => [k, failed.has(k) ? { ...d, vu: undefined } : d]),
        ),
      );
      router.refresh();
    });
  };

  const minutesOf = (r: EmargementRow) => (r.status === "valide" ? r.duration : draftMinutes(draftOf(r)));
  // Heures validées ou en cours de saisie : la marque suit ce qui est à l'écran.
  const doubled = useMemo(
    () =>
      overlappingKeys(
        rows.flatMap((r) => {
          const d = drafts[r.key] ?? initialDraft(r);
          const saisie = canValidate && r.shiftId && r.status === "a_traiter" && draftMinutes(d) !== null;
          const h = r.status === "valide" ? r.real : saisie ? d : null;
          return h ? [{ key: r.key, employeeId: r.employee.id, start: h.start, end: h.end }] : [];
        }),
      ),
    [rows, drafts, canValidate],
  );
  const toggleAll = (on: boolean) => setChecked(on ? new Set([...bulk, ...chosen].map((r) => r.key)) : new Set());

  return {
    msg,
    pending,
    drafts,
    canValidate,
    checked,
    selectable,
    allOn,
    byHand,
    noBulk: !bulk.length,
    chosen,
    blocked,
    draftOf,
    set,
    toggle,
    toggleAll,
    validate,
    editable,
    minutesOf,
    doubled,
  };
}
export type Emargement = ReturnType<typeof useEmargement>;

/**
 * Rien de ce qu'une ligne affiche n'a changé : elle n'est pas refaite (audit 360°, chantier 10, tour 202). Avec 100 salariés,
 * chaque chiffre saisi, chaque case cochée et l'ouverture du détail refaisaient les 100 lignes et les 100 cartes.
 * Une donnée d'une autre ligne lue par une cellule doit entrer ici.
 */
type LigneVue = { r: EmargementRow; e: Emargement; onOpen: (key: string) => void };
export const memeLigne = (a: LigneVue, b: LigneVue) =>
  memesHeures(a, b) && a.onOpen === b.onOpen && a.e.checked.has(a.r.key) === b.e.checked.has(b.r.key);

/** Les heures réelles ne dépendent pas de la case : « Tout sélectionner » ne redessine que les cases (C10-183). */
type HeuresVues = Omit<LigneVue, "onOpen">;
export const memesHeures = (a: HeuresVues, b: HeuresVues) =>
  a.r === b.r &&
  a.e.canValidate === b.e.canValidate &&
  a.e.drafts[a.r.key] === b.e.drafts[b.r.key] &&
  a.e.doubled.has(a.r.key) === b.e.doubled.has(b.r.key);
