"use client";
import { startTransition, useEffect, useRef, type FormEvent } from "react";

/**
 * Envoi d'un formulaire à une action serveur sans la remise à zéro automatique de React :
 * en cas d'erreur, la saisie reste à l'écran pour être corrigée (sauf mots de passe, codes à usage unique et champs data-secret, vidés) ; après un succès, le formulaire est remis à zéro comme avant.
 * Le bouton qui a servi à envoyer (name/value) est transmis.
 */
export function useKeptSubmit(state: unknown, dispatch: (fd: FormData) => void) {
  const form = useRef<HTMLFormElement | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const f = form.current;
    if (!f) return;
    if ((state as { status?: string } | null)?.status === "success") {
      f.reset();
      return;
    }
    // Erreur : la saisie reste, sauf les secrets (mots de passe, codes à usage unique, codes PIN, jetons d'API).
    f.querySelectorAll<HTMLInputElement>(
      'input[type="password"], input[autocomplete="one-time-code"], input[data-secret]',
    ).forEach((el) => {
      el.value = "";
    });
  }, [state]);
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    form.current = e.currentTarget;
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = submitter ? new FormData(e.currentTarget, submitter) : new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
}
