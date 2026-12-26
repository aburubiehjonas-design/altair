"use client";
/** Inscription : envoi, première faute, reprise de la saisie et e-mail de la société (voir `signup-form.tsx`). */
import { sansCoupureErreur } from "@/lib/web/coupure-reseau";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { signupAction, type SignupState } from "./actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { premiereFaute } from "@/lib/structure/controles-inscription";
/** Une case fautive repliée n'est pas montrée par le navigateur : le bouton d'envoi semblait ne rien faire. */
export const ouvrirAutour = (el: Element | null) => {
  const repli = el?.closest("details");
  if (repli) repli.open = true;
};

export function useInscription() {
  const [state, action, pending] = useActionState<SignupState, FormData>(sansCoupureErreur(signupAction), {
    done: false,
    error: null,
  });
  // Adresse e-mail mal tapée, vue seulement après l'envoi : « Corriger mon adresse » rouvre le formulaire, saisie gardée.
  const saisie = useRef<FormData | null>(null);
  const [repris, setRepris] = useState<SignupState | null>(null);
  const envoyer = (f: FormData) => {
    saisie.current = f;
    action(f);
  };
  const envoi = useKeptSubmit(state, envoyer);
  // Faute de frappe vue avant l'envoi : rien ne part, les mots de passe restent. La réponse du serveur prend la même place.
  const [avant, setAvant] = useState<SignupState | null>(null);
  const [corrige, setCorrige] = useState<SignupState | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const f = premiereFaute(new FormData(e.currentTarget));
    setAvant(f && { done: false, ...f });
    if (!f) return envoi(e);
    e.preventDefault();
  };
  const faute = avant ?? state;
  const champFautif = faute.error && faute.field !== "acceptTerms" ? faute.field : undefined;
  useEffect(() => {
    if (!champFautif) return;
    const el = document.getElementById(champFautif);
    ouvrirAutour(el);
    el?.focus();
  }, [faute, champFautif]);
  const parti = state.done && repris !== state;
  useEffect(() => {
    if (parti) window.scrollTo({ top: 0 });
  }, [parti]);
  useEffect(() => {
    if (!repris || !saisie.current) return;
    for (const [nom, valeur] of saisie.current) {
      const el = document.getElementById(nom);
      if (el instanceof HTMLInputElement && typeof valeur === "string" && !["password", "confirm"].includes(nom))
        if (el.type === "checkbox") el.checked = true;
        else el.value = valeur;
    }
    document.getElementById("email")?.focus();
  }, [repris]);

  // E-mail de la société : reprend l'e-mail de connexion tant qu'il n'a pas été changé à la main.
  useEffect(() => {
    const login = document.getElementById("email") as HTMLInputElement | null;
    const co = document.getElementById("contactEmail") as HTMLInputElement | null;
    if (!login || !co) return;
    let mirrored = co.value;
    const sync = () => {
      if (!co.value.trim() || co.value === mirrored) {
        co.value = login.value;
        mirrored = login.value;
      }
    };
    login.addEventListener("input", sync);
    return () => login.removeEventListener("input", sync);
  }, [repris]);
  return { state, pending, envoyer, submit, faute, champFautif, corrige, setCorrige, parti, setRepris };
}
export type Inscription = ReturnType<typeof useInscription>;
