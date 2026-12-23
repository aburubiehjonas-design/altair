"use client";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "./cn";
import { MOIS, anneesProposees, moisChoisi } from "@/lib/format/mois-saisi";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "defaultValue"> & {
  defaultValue?: string | undefined;
};

/**
 * Champ « mois » (audit 360°, chantier 11). Firefox et Safari sur ordinateur ne connaissent pas `<input type="month">` :
 * ils affichaient un champ de texte vide de toute aide, où il fallait deviner « 2026-12 ». Sur ces navigateurs, deux listes
 * (mois, année) le remplacent et envoient la même valeur « AAAA-MM ». Les autres gardent le sélecteur de l'appareil.
 */
export function MonthInput({ className, defaultValue = "", name, id, required, min, max, ...props }: Props) {
  const [lists, setLists] = useState(false);
  const natif = useRef<HTMLInputElement>(null);
  const cadre = useRef<HTMLSpanElement>(null);
  const [depart, setDepart] = useState(defaultValue);

  useEffect(() => {
    const el = natif.current;
    // Un navigateur qui ne connaît pas « month » répond « text ».
    if (!el || el.type === "month") return;
    setDepart(el.value);
    setLists(true);
  }, []);

  useEffect(() => {
    const boite = cadre.current;
    if (!lists || !boite) return;
    const [mois, annee] = boite.querySelectorAll("select");
    const envoi = boite.querySelector<HTMLInputElement>("input[type=hidden]");
    if (!mois || !annee || !envoi) return;
    const lire = () => {
      envoi.value = moisChoisi(annee.value, mois.value);
      // Une seule des deux listes remplie : le formulaire demande l'autre au lieu d'ignorer le choix.
      const moitie = !!mois.value !== !!annee.value;
      mois.required = annee.required = !!required || moitie;
      return moitie;
    };
    // Écoute directe, sous le formulaire : la valeur est à jour avant un envoi automatique (SubmitOnChange).
    const change = (e: Event) => {
      if (lire()) e.stopPropagation();
    };
    const reset = () => setTimeout(lire, 0);
    const form = boite.closest("form");
    boite.addEventListener("change", change);
    form?.addEventListener("reset", reset);
    return () => {
      boite.removeEventListener("change", change);
      form?.removeEventListener("reset", reset);
    };
  }, [lists, required]);

  if (!lists)
    return (
      <input
        ref={natif}
        type="month"
        id={id}
        name={name}
        required={required}
        min={min}
        max={max}
        defaultValue={defaultValue}
        className={className}
        {...props}
      />
    );

  const classes = (className ?? "").split(/\s+/);
  const largeur = classes.filter((c) => /(^|:)(w-|flex-1$)/.test(c));
  const liste = cn(classes.filter((c) => !largeur.includes(c)).join(" "), "min-w-0 flex-1 px-2");
  const [a0 = "", m0 = ""] = depart.split("-");
  const libelle = props["aria-label"];
  return (
    <span ref={cadre} className={cn("inline-flex min-w-44 gap-1.5", largeur.join(" "))} data-month-lists>
      <input type="hidden" name={name} defaultValue={depart} />
      <select
        id={id}
        className={liste}
        defaultValue={m0}
        required={required}
        disabled={props.disabled}
        aria-label={libelle ? `${libelle} : mois` : id ? undefined : "Mois"}
      >
        <option value="">Mois</option>
        {MOIS.map((m, i) => (
          <option key={m} value={String(i + 1).padStart(2, "0")}>
            {m}
          </option>
        ))}
      </select>
      <select
        className={liste}
        defaultValue={a0}
        required={required}
        disabled={props.disabled}
        aria-label={libelle ? `${libelle} : année` : "Année"}
      >
        <option value="">Année</option>
        {anneesProposees(depart, String(min ?? ""), String(max ?? "")).map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
    </span>
  );
}
