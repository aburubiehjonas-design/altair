"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { showToast } from "@/components/ui/toast";
import { MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import { AuthNotice } from "@/app/inscription/shell";
import {
  CLE_SAISIE,
  DELAI_REFUS_MS,
  SAISIE_A_REMETTRE,
  lireFormulaire,
  lireSaisie,
  remplir,
  trouverFormulaire,
  type Saisie,
} from "@/lib/web/saisie-gardee";

const lire = () => {
  try {
    return lireSaisie(sessionStorage.getItem(CLE_SAISIE), Date.now());
  } catch {
    return null; // stockage refusé par le navigateur
  }
};
const oublier = () => {
  try {
    sessionStorage.removeItem(CLE_SAISIE);
  } catch {
    // stockage refusé par le navigateur
  }
};

/** Garde la saisie quand l'envoi tombe sur une session expirée, et la remet après la reconnexion (voir `saisie-gardee.ts`). */
export function KeepInput({ owner }: { owner: string }) {
  const path = usePathname();
  const dernier = useRef<Saisie | null>(null);
  const envoye = useRef<HTMLFormElement | null>(null);

  // Dernier envoi, en mémoire seulement : écrit dans l'onglet uniquement si la page suivante est la connexion.
  useEffect(() => {
    const envoi = (e: SubmitEvent) => {
      const form = e.target;
      dernier.current = null;
      if (!(form instanceof HTMLFormElement)) return;
      const lu = lireFormulaire(form);
      if (!lu.champs.some((c) => c.value.trim()) || trouverFormulaire(lu, document) !== form) return;
      dernier.current = { ...lu, path: location.pathname, owner, at: Date.now() };
      envoye.current = form;
    };
    const garder = () => {
      const s = dernier.current;
      // Seulement si la page suivante est la connexion ouverte pour revenir ici (jamais après un envoi réussi).
      const retour = location.pathname === "/login" ? new URLSearchParams(location.search).get("suite") : null;
      if (!s || Date.now() - s.at > DELAI_REFUS_MS || retour?.split("?")[0] !== s.path) return;
      try {
        sessionStorage.setItem(CLE_SAISIE, JSON.stringify(s));
      } catch {
        // stockage plein ou refusé : comme avant, la saisie est perdue
      }
    };
    document.addEventListener("submit", envoi, true);
    return () => {
      document.removeEventListener("submit", envoi, true);
      garder();
    };
  }, [owner]);

  // Envoi réussi qui ouvre une autre page du logiciel : plus rien à garder.
  useEffect(
    () => () => {
      if (location.pathname !== "/login") dernier.current = null;
    },
    [path],
  );

  // Envoi coupé par le réseau : la page est réaffichée vide par React, la saisie y revient (jamais renvoyée toute seule).
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    let finAttente = () => {};
    const remettre = (e: Event) => {
      const s = dernier.current;
      if (!s || s.path !== location.pathname) return;
      e.preventDefault();
      if ((e as CustomEvent).detail === "discret") {
        // Le formulaire est encore là et affiche son message. Seulement si React le vide, et aussitôt : une correction
        // tapée juste après le message n'est jamais remplacée par l'ancienne saisie.
        const form = envoye.current; // son bouton dit encore « Envoi… » : impossible à reconnaître par son texte
        finAttente();
        const vide = (r: Event) => {
          if (r.target !== form) return;
          finAttente();
          queueMicrotask(() => form && remplir(form, s.champs));
        };
        const limite = setTimeout(() => finAttente(), 3000);
        finAttente = () => {
          clearTimeout(limite);
          document.removeEventListener("reset", vide, true);
          finAttente = () => {};
        };
        document.addEventListener("reset", vide, true);
        return;
      }
      const essayer = (reste: number) => {
        const form = trouverFormulaire(s, document);
        if (!form && reste) {
          t = setTimeout(() => essayer(reste - 1), 100);
          return;
        }
        if (form) {
          for (let d = form.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
          remplir(form, s.champs);
          t = setTimeout(() => form.isConnected && remplir(form, s.champs), 300);
        }
        const fichier = form?.querySelector('input[type="file"]') ? " Un fichier joint est à choisir de nouveau." : "";
        showToast(
          form
            ? MESSAGE_COUPURE + fichier
            : "Pas de connexion : l'envoi n'a pas abouti. Vérifiez le réseau, puis réessayez.",
          "erreur",
        );
      };
      t = setTimeout(() => essayer(15), 50);
    };
    window.addEventListener(SAISIE_A_REMETTRE, remettre);
    return () => {
      clearTimeout(t);
      finAttente();
      window.removeEventListener(SAISIE_A_REMETTRE, remettre);
    };
  }, []);

  useEffect(() => {
    const s = lire();
    if (!s) return;
    if (s.owner !== owner) return oublier();
    if (s.path !== path) return;
    // Le formulaire peut arriver après la page, ou s'ouvrir dans une fenêtre.
    const essayer = () => {
      const form = trouverFormulaire(s, document);
      if (!form) return false;
      oublier();
      remplir(form, s.champs);
      // Second passage : les champs apparus après un choix du premier.
      setTimeout(() => form.isConnected && remplir(form, s.champs), 300);
      showToast("Votre saisie est retrouvée. Vérifiez-la, puis enregistrez.");
      return true;
    };
    let obs: MutationObserver | null = null;
    const t = setTimeout(() => {
      if (essayer()) return;
      obs = new MutationObserver(() => {
        if (essayer()) obs?.disconnect();
      });
      obs.observe(document.body, { childList: true, subtree: true });
    }, 300);
    return () => {
      clearTimeout(t);
      obs?.disconnect();
    };
  }, [owner, path]);
  return null;
}

/** Page de connexion : dit pourquoi on y est et que la saisie n'est pas perdue. */
export function KeptInputNotice() {
  const [garde, setGarde] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGarde(!!lire()), 50);
    return () => clearTimeout(t);
  }, []);
  if (!garde) return null;
  return (
    <AuthNotice tone="warning">
      Votre session a expiré. Reconnectez-vous : votre saisie est gardée et sera remise dans le formulaire.
    </AuthNotice>
  );
}
