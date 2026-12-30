"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, Input } from "@/components/ui/primitives";

type Plage = { o: string; c: string };
type Jour = { code: string; nom: string; valeur: string };

/** « 12:00-14:30 19:00-22:30 », l'écriture que l'action serveur sait lire, vers deux plages. */
export function lirePlages(valeur: string): Plage[] {
  return valeur
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => {
      const [o = "", c = ""] = p.split("-");
      return { o, c };
    });
}
export const ecrirePlages = (plages: Plage[]) =>
  plages
    .filter((p) => p.o || p.c)
    .map((p) => `${p.o}-${p.c}`)
    .join(" ");

/**
 * Horaires de la page Facebook (C04-452) : des heures à choisir, comme pour Google, au lieu d'une ligne à écrire. Chaque jour
 * reste envoyé sous son ancien nom et son ancienne écriture : un jour non touché est donc reconnu comme tel par le serveur.
 */
export function HorairesPage({ jours, disabled }: { jours: Jour[]; disabled?: boolean }) {
  const [semaine, setSemaine] = useState(() =>
    Object.fromEntries(jours.map((j) => [j.code, lirePlages(j.valeur)] as const)),
  );
  const change = (code: string, plages: Plage[]) => setSemaine((s) => ({ ...s, [code]: plages }));
  const premier = jours[0]!;
  const modele = semaine[premier.code]!;
  const partout = jours.every((j) => ecrirePlages(semaine[j.code]!) === ecrirePlages(modele));
  return (
    <div data-facebook-horaires>
      <ul className="divide-y divide-border border-y border-border">
        {jours.map((j) => {
          const plages = semaine[j.code]!;
          return (
            <li
              key={j.code}
              className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2 py-2 text-sm max-[359px]:grid-cols-1"
              data-jour={j.code}
            >
              <input type="hidden" name={`h_${j.code}`} value={ecrirePlages(plages)} />
              <span className="font-medium">{j.nom}</span>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {plages.length === 0 && <span className="text-muted">Fermé</span>}
                {plages.map((p, n) => (
                  <span key={n} className="inline-flex max-w-full items-center gap-1">
                    {(["o", "c"] as const).map((k) => (
                      <span key={k} className="contents">
                        {k === "c" && <span aria-hidden>–</span>}
                        <Input
                          type="time"
                          // Une heure sans l'autre : le navigateur demande celle qui manque, sur la case vide.
                          required
                          value={p[k]}
                          aria-label={`${j.nom}, ${n === 0 ? "première" : "deuxième"} plage, ${k === "o" ? "ouverture" : "fermeture"}`}
                          onChange={(e) =>
                            change(
                              j.code,
                              plages.map((x, i) => (i === n ? { ...x, [k]: e.target.value } : x)),
                            )
                          }
                          // Au téléphone, l'horloge du champ mangeait la moitié de l'heure ; toucher la case ouvre déjà le choix.
                          className="w-24 min-w-0 px-2 sm:w-32 max-sm:[&::-webkit-calendar-picker-indicator]:hidden"
                        />
                      </span>
                    ))}
                    {!disabled && (
                      <button
                        type="button"
                        aria-label={`Retirer la ${n === 0 ? "première" : "deuxième"} plage : ${j.nom}`}
                        onClick={() =>
                          change(
                            j.code,
                            plages.filter((_, i) => i !== n),
                          )
                        }
                        className="inline-flex size-11 shrink-0 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg lg:size-9"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                  </span>
                ))}
                {!disabled && plages.length < 2 && (
                  <button
                    type="button"
                    aria-label={`${plages.length ? "Ajouter une deuxième plage" : "Ouvrir ce jour"} : ${j.nom}`}
                    onClick={() => change(j.code, [...plages, { o: "", c: "" }])}
                    className="inline-flex h-11 items-center gap-1 rounded-btn px-2 text-accent hover:bg-surface-2 lg:h-9"
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    {plages.length ? "2e plage" : "Ouvrir"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!disabled && modele.length > 0 && modele.every((p) => p.o && p.c) && !partout && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => setSemaine(Object.fromEntries(jours.map((j) => [j.code, modele])))}
        >
          Comme {premier.nom.toLowerCase()} toute la semaine
        </Button>
      )}
    </div>
  );
}
