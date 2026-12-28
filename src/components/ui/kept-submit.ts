"use client";
import { startTransition, useEffect, useRef, type FormEvent } from "react";
import { showToast } from "@/components/ui/toast";
import { insecable } from "@/lib/format/espaces";
import { MESSAGE_COUPURE, estMessageCoupure } from "@/lib/web/coupure-reseau";

/**
 * Le message d'un formulaire s'affiche souvent sous son bouton : au téléphone, il restait derrière la barre du bas et la
 * personne croyait que rien ne s'était passé. La page avance juste assez pour le montrer ; déjà visible, elle ne bouge pas.
 */
export function showFormMessage(form: HTMLElement, message: string | null | undefined) {
  if (!message) return;
  // L'écran colle les signes au mot (`insecable`), le message reçu non : même phrase, sans tenir compte du type d'espace.
  const cherche = insecable(message);
  const box = [...form.querySelectorAll<HTMLElement>("[aria-live],[role=alert],[role=status],p,span")].find((e) =>
    insecable(e.textContent ?? "").includes(cherche),
  );
  if (!box) return;
  box.style.scrollMargin = "5rem 0 calc(var(--tabbar-h, 0px) + 0.5rem)";
  box.scrollIntoView({ block: "nearest" });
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
    const secrets = [
      ...f.querySelectorAll<HTMLInputElement>(
        "input[type=password],input[autocomplete=one-time-code],input[data-secret]",
      ),
    ];
    const typed = secrets.filter((el) => el.value);
    for (const el of secrets) el.value = "";
    // Chargé seulement après une erreur : ce module est dans toutes les pages, au budget de poids près.
    import("./retaper").then((m) => m.guideRetry(f, secrets, typed, sent.current)).catch(() => {});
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
