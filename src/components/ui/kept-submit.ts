"use client";
import { startTransition, useEffect, useRef, type FormEvent } from "react";
import { showToast } from "@/components/ui/toast";
import { MESSAGE_COUPURE, estMessageCoupure } from "@/lib/web/coupure-reseau";

/**
 * Le message d'un formulaire s'affiche souvent sous son bouton : au téléphone, il restait derrière la barre du bas et la
 * personne croyait que rien ne s'était passé. La page avance juste assez pour le montrer ; déjà visible, elle ne bouge pas.
 */
export function showFormMessage(form: HTMLElement, message: string | null | undefined) {
  if (!message) return;
  const box = [...form.querySelectorAll<HTMLElement>('[aria-live], [role="alert"], [role="status"], p, span')].find(
    (e) => e.textContent?.includes(message),
  );
  if (!box) return;
  box.style.scrollMargin = "5rem 0 calc(var(--tabbar-h, 0px) + 0.5rem)";
  box.scrollIntoView({ block: "nearest" });
}

/**
 * Où remettre le curseur après une erreur, avant de vider les secrets : le premier champ signalé, sinon le secret à
 * retaper. Un numéro de sécurité sociale resté vide n'est pas à retaper : la page sautait dessus, loin de l'erreur (C02-173).
 */
export function firstToFix(secrets: Iterable<HTMLInputElement>, invalid: Iterable<HTMLElement>): HTMLElement | null {
  const [wrong] = invalid;
  if (wrong) return wrong;
  const all = [...secrets];
  return all.find((el) => el.value) ?? all.find((el) => el.required) ?? null;
}

/**
 * Envoi d'un formulaire à une action serveur sans la remise à zéro automatique de React :
 * en cas d'erreur, la saisie reste à l'écran pour être corrigée (sauf mots de passe, codes à usage unique et champs data-secret, vidés) ; après un succès, le formulaire est remis à zéro comme avant.
 * `offline` : l'action garde elle-même la saisie sur l'appareil, elle est appelée même sans réseau.
 * Le bouton qui a servi à envoyer (name/value) est transmis.
 */
export function useKeptSubmit(state: unknown, dispatch: (fd: FormData) => void, options?: { offline?: boolean }) {
  const form = useRef<HTMLFormElement | null>(null);
  const first = useRef(true);
  const sent = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const f = form.current;
    if (!f) return;
    const s = state as { status?: string; error?: string | null; message?: string | null } | null;
    showFormMessage(f, s?.error ?? s?.message);
    // Le bouton désactivé pendant l'envoi a perdu le curseur : il y revient, sinon le lecteur d'écran repart du haut.
    if (document.activeElement === document.body && sent.current?.isConnected)
      sent.current.focus({ preventScroll: true });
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
    const retaper = firstToFix(secrets, f.querySelectorAll<HTMLElement>('[aria-invalid="true"]'));
    const typed = [...secrets].filter((el) => el.value && el.type !== "password");
    secrets.forEach((el) => {
      el.value = "";
    });
    // Un numéro de sécurité sociale ou un IBAN vidé loin de l'erreur passait inaperçu : la fiche partait sans lui.
    const names = typed.flatMap((el) => el.labels?.[0]?.textContent?.replace("*", "").trim() || []);
    if (names.length) showToast(`Par sécurité, à retaper avant d'enregistrer : ${names.join(", ")}.`, "erreur");
    if (document.activeElement === document.body || document.activeElement === sent.current) retaper?.focus();
  }, [state]);
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    form.current = e.currentTarget;
    // Appareil hors ligne : rien ne part, la saisie reste (pour tous les formulaires d'ALTAIR).
    if (navigator.onLine === false && !options?.offline) return showToast(MESSAGE_COUPURE, "erreur");
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = submitter ? new FormData(e.currentTarget, submitter) : new FormData(e.currentTarget);
    // Seul un bouton qui avait le curseur le retrouve.
    sent.current = submitter && document.activeElement === submitter ? submitter : null;
    startTransition(() => dispatch(fd));
  };
}

/** Même chose pour un formulaire qui s'envoie sans `useKeptSubmit` : à poser en `ref` sur le `<form>`. */
export function useShownMessage(state: { message?: string | null }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (form.current) showFormMessage(form.current, state.message);
  }, [state]);
  return form;
}
