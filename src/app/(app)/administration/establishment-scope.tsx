"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { LONG_LIST_FILTER_FROM } from "@/components/ui/long-list";
import { Input } from "@/components/ui/primitives";
import { searchKey } from "@/lib/search/pages";

/**
 * Où une personne a accès : partout, ou aux établissements cochés. La liste n'apparaît qu'avec « Seulement » : visible sous
 * « Tous », on y cochait un restaurant et l'accès partait quand même pour tous (audit 360° C07-123).
 */
export function EstablishmentScope({
  ests,
  all,
  selected,
  restricted,
}: {
  ests: { id: string; name: string }[];
  all: boolean;
  selected: string[];
  /** L'administrateur n'a lui-même accès qu'à certains établissements : il ne peut pas donner « tous ». */
  restricted: boolean;
}) {
  const cadre = useRef<HTMLFieldSetElement>(null);
  const [tous, setTous] = useState(all && !restricted);
  const [choisis, setChoisis] = useState(selected.length);
  const [q, setQ] = useState("");

  // Les cases appartiennent au formulaire : après un envoi, il les remet seul à leur valeur de départ.
  useEffect(() => {
    const form = cadre.current?.form;
    if (!form) return;
    const relire = () =>
      setTimeout(() => {
        const f = cadre.current;
        if (!f) return;
        setTous(!!f.querySelector<HTMLInputElement>('input[value="tous"]')?.checked);
        setChoisis(f.querySelectorAll('input[name="establishmentIds"]:checked').length);
        setQ("");
      });
    form.addEventListener("reset", relire);
    return () => form.removeEventListener("reset", relire);
  }, []);

  const key = searchKey(q);
  const montre = (name: string) => key.split(" ").every((m) => searchKey(name).includes(m));
  const cocher = (oui: boolean) => {
    const cases = [...(cadre.current?.querySelectorAll<HTMLInputElement>('input[name="establishmentIds"]') ?? [])];
    const noms = new Map(ests.map((e) => [e.id, e.name]));
    // Un vrai toucher sur chaque case : le formulaire voit le changement et garde la saisie comme d'habitude.
    for (const c of cases) if (c.checked !== oui && montre(noms.get(c.value) ?? "")) c.click();
  };
  return (
    <fieldset
      ref={cadre}
      className="space-y-2 text-sm"
      data-establishment-scope
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (t.name === "scope") setTous(t.value === "tous");
        if (t.name === "establishmentIds")
          setChoisis(e.currentTarget.querySelectorAll('input[name="establishmentIds"]:checked').length);
      }}
    >
      <legend className="mb-1.5 text-meta font-medium text-fg">Établissements</legend>
      {restricted ? (
        <>
          <input type="hidden" name="scope" value="restreint" />
          <p className="text-xs text-muted">
            Vous ne pouvez donner accès qu&apos;aux établissements de votre périmètre :
          </p>
        </>
      ) : (
        <>
          <label className="flex min-h-9 items-center gap-2">
            <input
              type="radio"
              name="scope"
              value="tous"
              defaultChecked={all && !restricted}
              className="h-4 w-4 shrink-0"
            />{" "}
            Tous (y compris les futurs)
          </label>
          <label className="flex min-h-9 items-center gap-2">
            <input
              type="radio"
              name="scope"
              value="restreint"
              defaultChecked={!all || restricted}
              className="h-4 w-4 shrink-0"
            />{" "}
            Seulement certains
          </label>
        </>
      )}
      <div className="space-y-2" hidden={tous} data-establishment-choice>
        {ests.length >= LONG_LIST_FILTER_FROM && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              // Entrée cherche, sans enregistrer le formulaire autour.
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              placeholder="Chercher un établissement"
              aria-label="Chercher un établissement"
              autoComplete="off"
              className="min-w-0 flex-1 basis-60"
            />
            <span className="text-meta text-muted" role="status" data-establishment-count>
              {choisis} sur {ests.length}
            </span>
            {/* Grand groupe : 63 cases une par une (C07-162). Après une recherche, seulement les établissements trouvés. */}
            {[true, false].map((oui) => (
              <button
                key={String(oui)}
                type="button"
                onClick={() => cocher(oui)}
                className="min-h-9 rounded-btn px-2 text-meta font-semibold text-accent hover:bg-surface-2 pointer-coarse:min-h-11"
              >
                {oui ? "Tout cocher" : "Tout décocher"}
                {key && <span className="sr-only"> parmi les établissements trouvés</span>}
              </button>
            ))}
          </div>
        )}
        {/* Grand groupe : la liste défile dans son cadre, « Enregistrer » reste à portée (audit 360° C07-015). */}
        <div
          className={cn(
            "grid gap-2 sm:grid-cols-2 lg:grid-cols-3",
            ests.length > 12 && "max-h-72 overflow-y-auto rounded-btn border border-border bg-surface-2 p-2",
          )}
        >
          {/* Établissements déjà donnés en tête : dans un grand groupe, ils se perdaient au milieu de la liste. */}
          {[...ests]
            .sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)))
            .map((e) => (
              <label
                key={e.id}
                // Écartée par la recherche : seulement masquée, une case cochée reste enregistrée.
                className={cn(
                  "min-h-9 cursor-pointer items-center gap-2 rounded-btn border border-border bg-surface px-3 text-meta font-medium shadow-xs hover:border-border-strong",
                  montre(e.name) ? "flex" : "hidden",
                )}
              >
                <input
                  type="checkbox"
                  name="establishmentIds"
                  value={e.id}
                  defaultChecked={selected.includes(e.id)}
                  className="h-4 w-4 shrink-0"
                />
                <span className="min-w-0 break-words">{e.name}</span>
              </label>
            ))}
          {!!key && !ests.some((e) => montre(e.name)) && (
            <p className="text-muted">Aucun établissement ne correspond.</p>
          )}
        </div>
      </div>
    </fieldset>
  );
}
