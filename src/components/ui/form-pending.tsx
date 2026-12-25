"use client";
import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { showToast } from "@/components/ui/toast";
import { GESTE_COUPURE } from "@/lib/web/coupure-reseau";

/**
 * À placer dans un formulaire branché directement sur une action serveur (`<form action={…}>` sans ActionForm) : ses
 * boutons d'envoi sont désactivés tant que l'action n'a pas répondu, pour qu'un deuxième appui ne l'exécute pas deux fois.
 * Sans réseau (v0.896, appli HACCP) : l'envoi s'arrête avec un message. Avant, toucher un prénom sur la tablette en chambre
 * froide remplaçait tout l'écran par « ALTAIR est momentanément indisponible ».
 */
export function FormPending() {
  const { pending } = useFormStatus();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!pending || !form) return;
    const buttons = [...form.querySelectorAll<HTMLButtonElement>("button:not([type=button]):not([type=reset])")].filter(
      (b) => !b.disabled,
    );
    form.setAttribute("aria-busy", "true");
    for (const b of buttons) b.disabled = true;
    return () => {
      form.removeAttribute("aria-busy");
      for (const b of buttons) b.disabled = false;
    };
  }, [pending]);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const stop = (e: Event) => {
      if (navigator.onLine !== false || e.defaultPrevented) return;
      e.preventDefault();
      showToast(GESTE_COUPURE, "erreur");
    };
    form.addEventListener("submit", stop);
    return () => form.removeEventListener("submit", stop);
  }, []);
  return <span ref={ref} hidden />;
}
