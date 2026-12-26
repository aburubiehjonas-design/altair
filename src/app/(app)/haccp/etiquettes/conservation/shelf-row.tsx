"use client";
import { deNom } from "@/lib/format/lieu";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import type { FormState } from "@/components/ui/action-form";
import { saveShelfLifeAction } from "../actions";
import { usePret } from "@/lib/react/use-pret";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: FormState = { status: "idle", message: null };

/** Une ligne de la liste : [id, nom, jours, consigne de conservation (fiches seulement)]. */
export type ShelfRowData = [id: string, name: string, days: number | null, storageNote?: string | null];
type Target = "recipe" | "item" | "thaw";
type RowState = { pending: boolean; s: FormState; n: number };
const WIDE = "(min-width: 1200px)";
const isWide = () => window.matchMedia(WIDE).matches;
const onWide = (f: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};
/** Lignes envoyées avec la page, puis lignes ajoutées par paquet, chacune dans sa propre tâche (téléphone fluide). */
const FIRST = 40;
const STEP = 150;
/** Téléphone et tablette (moins de 1200 px) : lignes montrées d'abord, le reste sur « Afficher les N suivantes ». */
const FOLDED = 20;

/**
 * Liste réglable des durées J+n (v0.707) : un seul composant client par liste au lieu d'un par ligne. Chaque ligne garde
 * son formulaire, son bouton OK, son état d'envoi et son message ; la saisie reste en cas d'erreur et le formulaire est
 * remis à zéro après un succès, comme avant (useKeptSubmit). Une boutique de 900 produits affichait 2 700 formulaires,
 * chacun avec ses champs cachés d'action et ses crochets React : la page pesait 2,7 Mo et bloquait le téléphone.
 * Les 40 premières lignes arrivent avec la page, les suivantes s'ajoutent juste après par paquets de 150 : la liste
 * finale est la même, dans le même ordre.
 * Appli HACCP, tour 9 : sur téléphone et tablette, trois listes de 900 produits faisaient 76 000 px de haut. Elles sont
 * repliées à 20 lignes, et la suite n'est construite qu'à la demande.
 */
export function ShelfList({ target, rows, canManage }: { target: Target; rows: ShelfRowData[]; canManage: boolean }) {
  const [states, setStates] = useState<Record<string, RowState>>({});
  const forms = useRef(new Map<string, HTMLFormElement>());
  const seen = useRef(new Map<string, number>());
  const [shown, setShown] = useState(FIRST);
  const [open, setOpen] = useState(false);
  const wide = useSyncExternalStore(onWide, isWide, () => false);
  useEffect(() => {
    if (shown >= rows.length || !(open || wide)) return;
    const t = setTimeout(() => startTransition(() => setShown((n) => n + STEP)), 0);
    return () => clearTimeout(t);
  }, [shown, rows.length, open, wide]);
  // Après un succès, remise à zéro du formulaire une fois la page rafraîchie (nouvelle valeur par défaut affichée).
  useEffect(() => {
    for (const [id, st] of Object.entries(states)) {
      if (seen.current.get(id) === st.n) continue;
      seen.current.set(id, st.n);
      if (!st.pending && st.s.status === "success") forms.current.get(id)?.reset();
    }
  }, [states]);
  const submit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = e.currentTarget;
      const fd = new FormData(f);
      const id = String(fd.get("id"));
      // Ce que la ligne affichait (C07-087), joint à l'envoi plutôt qu'en champs cachés : la liste peut avoir 900 lignes.
      const lue = rows.find((r) => r[0] === id);
      if (lue) {
        fd.set("vuDays", String(lue[2] ?? ""));
        fd.set("vuNote", lue[3] ?? "");
      }
      forms.current.set(id, f);
      setStates((m) => ({ ...m, [id]: { pending: true, s: m[id]?.s ?? idle, n: (m[id]?.n ?? 0) + 1 } }));
      startTransition(async () => {
        const s = await sansCoupure(saveShelfLifeAction)(idle, fd);
        startTransition(() => setStates((m) => ({ ...m, [id]: { pending: false, s, n: (m[id]?.n ?? 0) + 1 } })));
      });
    },
    [rows],
  );
  const pret = usePret();
  const rest = rows.length - FOLDED;
  return (
    <>
      <ul className={`divide-y divide-border ${open ? "" : "max-[1199.98px]:[&>li:nth-child(n+21)]:hidden"}`}>
        {(shown >= rows.length ? rows : rows.slice(0, shown)).map((r) => (
          <ShelfRow
            key={r[0]}
            target={target}
            r={r}
            canManage={canManage}
            st={states[r[0]]}
            pret={pret}
            onSubmit={submit}
          />
        ))}
      </ul>
      {rest > 0 && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-shelf-more={target}
          className="flex min-h-12 w-full touch-manipulation items-center justify-center border-t border-border px-4 text-sm font-semibold text-accent min-[1200px]:hidden print:hidden"
        >
          Afficher {rest > 1 ? `les ${rest} suivantes` : "la suivante"}
        </button>
      )}
    </>
  );
}

const ShelfRow = memo(function ShelfRow({
  target,
  r: [id, name, days, storageNote],
  canManage,
  st,
  pret,
  onSubmit,
}: {
  target: Target;
  r: ShelfRowData;
  canManage: boolean;
  st: RowState | undefined;
  pret: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}) {
  if (!canManage)
    return (
      <li className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <span>{name}</span>
        <span className="text-muted">
          {days ? `J+${days}` : "Donnée manquante"}
          {storageNote ? ` · ${storageNote}` : ""}
        </span>
      </li>
    );
  const p = st?.pending ?? false;
  const s = st?.s ?? idle;
  return (
    <li className="py-2.5">
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2 text-sm">
        <input type="hidden" name="target" value={target} />
        <input type="hidden" name="id" value={id} />
        <span className="min-w-40 flex-1 font-medium text-fg">{name}</span>
        <label className="flex items-center gap-1 text-muted">
          J+
          <input
            name="days"
            defaultValue={days ?? ""}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={3}
            aria-label={`Jours de conservation ${deNom(name)}`}
            placeholder="?"
            className="num h-10 w-14 rounded-btn border border-border px-2 text-center text-fg"
          />
        </label>
        {target === "recipe" && (
          <input
            name="storageNote"
            defaultValue={storageNote ?? ""}
            maxLength={120}
            aria-label={`Consigne de conservation ${deNom(name)}`}
            placeholder="Ex. entre 0 et 3 °C"
            className="h-10 w-48 max-sm:flex-auto rounded-btn border border-border px-3 text-fg"
          />
        )}
        <button
          type="submit"
          disabled={p || !pret}
          className="h-10 rounded-btn border border-border bg-surface px-3 font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {p ? "…" : "OK"}
        </button>
        {s.message && (
          <span
            className={`text-xs ${s.status === "success" ? "text-success" : "text-danger"}`}
            role={s.status === "error" ? "alert" : "status"}
          >
            {s.message}
          </span>
        )}
      </form>
    </li>
  );
});
