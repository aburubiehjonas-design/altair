"use client";
import { useEffect, useRef } from "react";
import { showToast } from "@/components/ui/toast";

const lisse = (t: string) => t.replace(/\r\n?/g, "\n").trim();
/** Ce que les champs montrent, sans l'empreinte ni les champs que React ajoute. */
const saisie = (form: HTMLFormElement) =>
  JSON.stringify(
    [...new FormData(form)]
      .filter(([k]) => k !== "vue" && !k.startsWith("$"))
      .map(([k, v]) => [k, typeof v === "string" ? lisse(v) : v.name]),
  );

/**
 * À poser dans un formulaire « Publier maintenant » ou « Valider » dont le texte se modifie juste à côté, dans un autre
 * formulaire : si la personne a corrigé le texte sans l'enregistrer, c'est l'ancien qui partait. Le geste s'arrête, avec
 * l'explication, et rien n'est perdu (tour 53 de l'appli Marketing).
 * `zone` : identifiant du bloc qui contient le formulaire de saisie. `vue` : empreinte de ce qui est enregistré.
 * `texte` : le texte enregistré, quand la zone de saisie reste en place après une mise à jour de la page.
 */
export function EnregistrerDabord({ zone, vue, texte }: { zone: string; vue: string; texte?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const depart = useRef<string | null>(null);
  useEffect(() => {
    const f = document.getElementById(zone)?.querySelector("form");
    depart.current = f ? saisie(f) : null;
  }, [zone, vue]);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const arrete = (e: SubmitEvent) => {
      const f = document.getElementById(zone)?.querySelector("form");
      if (!f) return;
      const change =
        texte === undefined
          ? depart.current !== null && saisie(f) !== depart.current
          : lisse(f.querySelector("textarea")?.value ?? texte) !== lisse(texte);
      if (!change) return;
      e.preventDefault();
      e.stopPropagation();
      f.scrollIntoView({ block: "nearest" });
      showToast("Votre correction n'est pas enregistrée : enregistrez-la d'abord.", "erreur");
    };
    form.addEventListener("submit", arrete);
    return () => form.removeEventListener("submit", arrete);
  }, [zone, texte]);
  return <span ref={ref} hidden />;
}
