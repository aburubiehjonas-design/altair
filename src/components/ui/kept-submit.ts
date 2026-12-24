"use client";
import { startTransition, useEffect, useRef, type FormEvent } from "react";
import { showToast } from "@/components/ui/toast";
import { MESSAGE_COUPURE, estMessageCoupure } from "@/lib/web/coupure-reseau";

/**
 * Envoi d'un formulaire à une action serveur sans la remise à zéro automatique de React :
 * en cas d'erreur, la saisie reste à l'écran pour être corrigée (sauf mots de passe, codes à usage unique et champs data-secret, vidés) ; après un succès, le formulaire est remis à zéro comme avant.
 * `offline` : l'action garde elle-même la saisie sur l'appareil, elle est appelée même sans réseau.
 * Le bouton qui a servi à envoyer (name/value) est transmis.
 */
export function useKeptSubmit(state: unknown, dispatch: (fd: FormData) => void, options?: { offline?: boolean }) {
  const form = useRef<HTMLFormElement | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const f = form.current;
    if (!f) return;
    const s = state as { status?: string; error?: string | null; message?: string | null } | null;
    if (s?.status === "success") {
      f.reset();
      return;
    }
    // Coupure : le message dit « votre saisie est gardée », le mot de passe aussi (il n'a pas quitté la page).
    if (estMessageCoupure(s?.error ?? s?.message)) return;
    // Erreur : la saisie reste, sauf les secrets (mots de passe, codes à usage unique, codes PIN, jetons d'API).
    const secrets = f.querySelectorAll<HTMLInputElement>(
      'input[type="password"], input[autocomplete="one-time-code"], input[data-secret]',
    );
    secrets.forEach((el) => {
      el.value = "";
    });
    // Le bouton désactivé pendant l'envoi a perdu le curseur : il revient sur le premier secret à retaper.
    if (document.activeElement === document.body) secrets[0]?.focus();
  }, [state]);
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    form.current = e.currentTarget;
    // Appareil hors ligne : rien ne part, la saisie reste (pour tous les formulaires d'ALTAIR).
    if (navigator.onLine === false && !options?.offline) return showToast(MESSAGE_COUPURE, "erreur");
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = submitter ? new FormData(e.currentTarget, submitter) : new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
}
