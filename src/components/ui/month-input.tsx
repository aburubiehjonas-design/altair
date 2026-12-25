"use client";
import { useEffect, useRef, useState, type ComponentProps, type ComponentType } from "react";

export type MonthInputProps = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "defaultValue"> & {
  defaultValue?: string | undefined;
};
type Lists = ComponentType<Omit<MonthInputProps, "defaultValue"> & { depart: string }>;

/**
 * Champ « mois » (audit 360°, chantier 11). Firefox et Safari sur ordinateur ne connaissent pas `<input type="month">` :
 * ils affichaient un champ de texte vide de toute aide, où il fallait deviner « 2026-12 ». Sur ces navigateurs, deux listes
 * (mois, année) le remplacent et envoient la même valeur « AAAA-MM » ; leur code n'est chargé que là. Les autres gardent le
 * sélecteur de l'appareil.
 */
export function MonthInput({ defaultValue = "", ...props }: MonthInputProps) {
  const natif = useRef<HTMLInputElement>(null);
  const [lists, setLists] = useState<{ Lists: Lists; depart: string } | null>(null);

  useEffect(() => {
    // Un navigateur qui ne connaît pas « month » répond « text ».
    if (!natif.current || natif.current.type === "month") return;
    import("./month-lists").then(
      // Valeur lue à l'arrivée du code : une saisie faite entre-temps est reprise.
      (m) => natif.current && setLists({ Lists: m.MonthLists, depart: natif.current.value }),
      () => undefined,
    );
  }, []);

  if (lists) return <lists.Lists {...props} depart={lists.depart} />;
  return <input {...props} ref={natif} type="month" defaultValue={defaultValue} />;
}
