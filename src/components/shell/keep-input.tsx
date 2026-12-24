"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { remettreChoixSuivis } from "@/lib/web/choix-suivis";
import { showToast } from "@/components/ui/toast";
import { MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";
import {
  CLE_SAISIE,
  DELAI_REFUS_MS,
  DUREE_SAISIE_MS,
  SAISIE_A_REMETTRE,
  lireFormulaire,
  remettreSaisie,
  remplir,
  saisieEnAttente,
  trouverFormulaire,
  type Saisie,
} from "@/lib/web/saisie-gardee";

const oublier = () => {
  try {
    sessionStorage.removeItem(CLE_SAISIE);
  } catch {
    // stockage refusé par le navigateur
  }
};

/** Garde la saisie quand l'envoi tombe sur une session expirée, et la remet après la reconnexion (voir `saisie-gardee.ts`). */
export function KeepInput({
  owner,
  prenom,
  prenomRefuse = false,
}: {
  owner: string;
  /** Tablette HACCP : prénom choisi, null quand l'écran demande « Qui êtes-vous ? ». Absent ailleurs. */
  prenom?: string | null;
  /** Le dernier envoi a été refusé parce que le prénom choisi avait expiré. */
  prenomRefuse?: boolean;
}) {
  const path = usePathname();
  const dernier = useRef<Saisie | null>(null);
  const envoye = useRef<HTMLFormElement | null>(null);
  const touche = useRef<{ form: HTMLFormElement; path: string } | null>(null);
  const enSuspens = useRef<Saisie | null>(null);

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

  // Tablette HACCP, tour 12 : « Qui êtes-vous ? » remplace la page, donc le formulaire commencé. Gardé en mémoire seulement.
  const surTablette = prenom !== undefined;
  useEffect(() => {
    if (!surTablette) return;
    const tape = (e: Event) => {
      const form = (e.target as HTMLInputElement | null)?.form;
      if (form?.closest("main")) touche.current = { form, path: location.pathname };
    };
    const envoi = (e: Event) => {
      if (e.target === touche.current?.form) touche.current = null;
    };
    document.addEventListener("input", tape, true);
    document.addEventListener("submit", envoi, true);
    return () => {
      document.removeEventListener("input", tape, true);
      document.removeEventListener("submit", envoi, true);
    };
  }, [surTablette]);
  useEffect(() => {
    if (prenom === undefined) return;
    const commence = touche.current;
    if (prenomRefuse && dernier.current && Date.now() - dernier.current.at < DELAI_REFUS_MS) {
      enSuspens.current = dernier.current;
    } else if (commence && !commence.form.isConnected) {
      // Le formulaire a quitté l'écran, ses champs gardent ce qui était tapé.
      const lu = lireFormulaire(commence.form);
      if (lu.champs.some((c) => c.value.trim()))
        enSuspens.current = { ...lu, path: commence.path, owner, at: Date.now() };
      touche.current = null;
    }
    const s = enSuspens.current;
    if (!prenom || !s) return;
    if (s.path !== path || Date.now() - s.at > DUREE_SAISIE_MS) {
      enSuspens.current = null;
      return;
    }
    let t: ReturnType<typeof setTimeout>;
    const essayer = (reste: number) => {
      const form = trouverFormulaire(s, document);
      if (!form) {
        if (reste) t = setTimeout(() => essayer(reste - 1), 100);
        return;
      }
      enSuspens.current = null;
      for (let d = form.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
      remettreSaisie(form, s);
      const fichier = form.querySelector('input[type="file"]') ? " Un fichier joint est à choisir de nouveau." : "";
      showToast(`Votre saisie est revenue. Vérifiez-la, puis enregistrez.${fichier}`);
    };
    t = setTimeout(() => essayer(20), 50);
    return () => clearTimeout(t);
  }, [prenom, prenomRefuse, path, owner]);

  // Formulaire remis à zéro après un enregistrement : les listes et cases suivies par React gardent le choix affiché.
  useEffect(() => {
    const remis = (e: Event) => {
      const form = e.target;
      if (form instanceof HTMLFormElement) queueMicrotask(() => remettreChoixSuivis(form.elements));
    };
    document.addEventListener("reset", remis, true);
    return () => document.removeEventListener("reset", remis, true);
  }, []);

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
    let arreter = () => {};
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
          arreter = remettreSaisie(form, s);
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
      arreter();
      window.removeEventListener(SAISIE_A_REMETTRE, remettre);
    };
  }, []);

  useEffect(() => {
    const s = saisieEnAttente();
    if (!s) return;
    if (s.owner !== owner) return oublier();
    if (s.path !== path) return;
    // Le formulaire peut arriver après la page, ou s'ouvrir dans une fenêtre.
    const essayer = () => {
      const form = trouverFormulaire(s, document);
      if (!form) return false;
      oublier();
      remettreSaisie(form, s);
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
