"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { remettreChoixSuivis } from "@/lib/web/choix-suivis";
import { hideToast, joindreToast, showToast } from "@/components/ui/toast";
import { CLE_SAISIE, oublierSaisie } from "@/lib/web/cle-saisie";
import { ENVOI_COUPURE, ENVOI_MUET, MESSAGE_COUPURE, MESSAGE_MUET } from "@/lib/web/coupure-reseau";
import { SAISIE_A_GARDER, SAISIE_A_REMETTRE } from "@/lib/web/saisie-signaux";
import { texteCoupe } from "@/lib/web/texte-coupe";
import { oublierPremiersGestes, premiersGestes } from "@/lib/web/premiers-gestes";
import {
  DELAI_REFUS_MS,
  DUREE_SAISIE_MS,
  gardeReglage,
  gardeSiCachee,
  gardeSiQuittee,
  lireFormulaire,
  pageDeRetour,
  rechercheUtile,
  remettreSaisie,
  remplir,
  rouvrirFenetre,
  saisieEnAttente,
  suitLeRestaurant,
  sansDatesDeLaVeille,
  trouverFormulaire,
  type Saisie,
  rappelSecrets,
} from "@/lib/web/saisie-gardee";

/** Listes « Restaurant » de l'en-tête et de la page. */
const CHOIX_RESTAURANT = "[data-restaurant-switcher], [data-establishment-picker]";

export type GardeSaisieProps = {
  owner: string;
  /** Tablette HACCP : prénom choisi, null quand l'écran demande « Qui êtes-vous ? ». Absent ailleurs. */
  prenom?: string | null;
  /** Le dernier envoi a été refusé parce que le prénom choisi avait expiré. */
  prenomRefuse?: boolean;
};

/** Garde la saisie quand l'envoi tombe sur une session expirée, et la remet après la reconnexion (voir `saisie-gardee.ts`). */
export function GardeSaisie({ owner, prenom, prenomRefuse = false }: GardeSaisieProps) {
  const path = usePathname();
  const router = useRouter();
  const dernier = useRef<Saisie | null>(null);
  const envoye = useRef<HTMLFormElement | null>(null);
  /** Dernier bouton d'envoi touché, même sans rien à remettre (« Fini », « Retirer »). */
  const geste = useRef<{ path: string; at: number } | null>(null);
  const touche = useRef<{ form: HTMLFormElement; path: string; at: number } | null>(null);
  const enSuspens = useRef<Saisie | null>(null);
  const quitte = useRef<HTMLFormElement | null>(null);
  const [changements, setChangements] = useState(0);

  // Dernier envoi, en mémoire seulement : écrit dans l'onglet uniquement si la page suivante est la connexion.
  useEffect(() => {
    const envoi = (e: Event, bouton?: string) => {
      const form = e.target;
      dernier.current = null;
      if (!(form instanceof HTMLFormElement)) return;
      geste.current =
        form.getAttribute("method")?.toLowerCase() === "get" ? null : { path: location.pathname, at: Date.now() };
      const lu = lireFormulaire(form);
      if (!lu.champs.some((c) => c.value.trim()) || trouverFormulaire(lu, document) !== form) return;
      dernier.current = {
        ...lu,
        ...(bouton === undefined ? {} : { bouton }),
        path: location.pathname,
        recherche: rechercheUtile(location.pathname, location.search),
        owner,
        at: Date.now(),
      };
      envoye.current = form;
    };
    const garder = () => {
      const s = dernier.current;
      // Seulement si la page suivante est la connexion ouverte pour revenir ici (jamais après un envoi réussi).
      const retour = location.pathname === "/login" ? new URLSearchParams(location.search).get("suite") : null;
      if (!s || Date.now() - s.at > DELAI_REFUS_MS || pageDeRetour(retour) !== s.path) return;
      try {
        sessionStorage.setItem(CLE_SAISIE, JSON.stringify(s));
      } catch {
        // stockage plein ou refusé : comme avant, la saisie est perdue
      }
    };
    for (const { e, bouton } of premiersGestes()) if (e.type === "submit") envoi(e, bouton);
    const ecoute = (e: Event) => envoi(e);
    document.addEventListener("submit", ecoute, true);
    return () => {
      document.removeEventListener("submit", ecoute, true);
      garder();
    };
  }, [owner]);

  // Un texte collé ou dicté trop long était coupé par le champ sans un mot : la fin manquait dans le registre (tour 115).
  useEffect(() => {
    const plein = (e: Event) => {
      const texte = texteCoupe(e.target);
      if (texte && e.isTrusted) showToast(texte, "erreur");
    };
    document.addEventListener("input", plein, true);
    return () => document.removeEventListener("input", plein, true);
  }, []);
  // Formulaire commencé, pas encore envoyé (appli HACCP, tours 12 et 13).
  useEffect(() => {
    const tape = (e: Event) => {
      const form = (e.target as HTMLInputElement | null)?.form;
      // Autre restaurant choisi en pleine rédaction : le texte attend le retour, toujours lié au premier.
      if (form?.matches(CHOIX_RESTAURANT) && suitLeRestaurant(location.pathname)) {
        if (!touche.current) return;
        garder();
        quitte.current = touche.current.form;
        touche.current = null;
        setChangements((n) => n + 1);
        return;
      }
      // Une recherche n'est pas une saisie.
      if (!form || form.getAttribute("method")?.toLowerCase() === "get" || form.closest("[role=search]")) return;
      touche.current = { form, path: location.pathname, at: Date.now() };
    };
    const envoi = (e: Event) => {
      if (e.target === touche.current?.form) touche.current = null;
    };
    // La page se recharge (nouvelle version, jour changé, écran tiré vers le bas) : la saisie va dans l'onglet et en revient.
    const garder = () => {
      const c = touche.current;
      // Un formulaire qui a son propre brouillon se remet seul.
      if (!c?.form.isConnected || c.path !== location.pathname || c.form.matches("[data-brouillon]")) return;
      const lu = lireFormulaire(c.form);
      if (!lu.champs.some((x) => x.value.trim())) return;
      try {
        sessionStorage.setItem(
          CLE_SAISIE,
          JSON.stringify({ ...lu, path: c.path, owner, at: Date.now(), tapeLe: c.at } satisfies Saisie),
        );
      } catch {
        // stockage plein ou refusé : comme avant, la saisie est perdue
      }
    };
    // Téléphone qui ferme la page pendant une photo ou un appel : aucun autre signal que « page cachée ».
    let cachee = false;
    const visibilite = () => {
      if (document.visibilityState === "hidden") {
        const c = touche.current;
        const ici = location.pathname;
        // Réglages (C07-312) : on quitte la page pour lire son SIRET dans un e-mail, le téléphone la ferme, tout était à refaire.
        cachee = !!c && (gardeSiCachee(ici) || gardeReglage(ici, lireFormulaire(c.form).ids));
        if (cachee) garder();
      } else if (cachee) {
        cachee = false;
        oublierSaisie();
      }
    };
    for (const { e } of premiersGestes()) (e.type === "submit" ? envoi : tape)(e);
    oublierPremiersGestes();
    document.addEventListener("input", tape, true);
    document.addEventListener("submit", envoi, true);
    document.addEventListener("visibilitychange", visibilite);
    window.addEventListener(SAISIE_A_GARDER, garder);
    return () => {
      document.removeEventListener("input", tape, true);
      document.removeEventListener("submit", envoi, true);
      document.removeEventListener("visibilitychange", visibilite);
      window.removeEventListener(SAISIE_A_GARDER, garder);
    };
  }, [owner]);

  // Texte commencé (légende, réponse, actualité), puis un autre onglet touché : il attend le retour sur la page.
  useEffect(
    () => () => {
      const c = touche.current;
      if (!c || c.path !== path || location.pathname === path) return;
      const lu = lireFormulaire(c.form); // sorti de l'écran, il garde ce qui était tapé
      if (!gardeSiQuittee(path) && !gardeReglage(path, lu.ids)) return;
      touche.current = null;
      if (c.form.matches("[data-brouillon]")) return;
      if (!lu.champs.some((x) => x.value.trim())) return;
      const fichier = [...c.form.querySelectorAll<HTMLInputElement>('input[type="file"]')].some((i) => i.files?.length);
      try {
        sessionStorage.setItem(
          CLE_SAISIE,
          JSON.stringify({ ...lu, path, owner, at: Date.now(), tapeLe: c.at, prenom, fichier } satisfies Saisie),
        );
      } catch {
        // stockage plein ou refusé : comme avant, la saisie est perdue
      }
    },
    [path, owner, prenom],
  );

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
      // Écran resté en place derrière « Qui êtes-vous ? » : ses photos y sont encore (C01-093).
      const fichier =
        form !== envoye.current && form.querySelector('input[type="file"]')
          ? " Un fichier joint est à choisir de nouveau."
          : "";
      showToast(`Votre saisie est revenue. Vérifiez-la, puis enregistrez.${fichier}${rappelSecrets(s)}`);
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
      const detail: unknown = (e as CustomEvent).detail;
      // Erreur du serveur : seulement l'envoi qui vient d'échouer, jamais une saisie enregistrée plus tôt sur cette page.
      const panne = typeof detail === "object" && detail ? (detail as { depuis: number }).depuis : null;
      const g = geste.current;
      if (!s && panne !== null && g?.path === location.pathname && panne - g.at <= DELAI_REFUS_MS) {
        // Bouton seul (« Fini ») : la page revenait sans dire que le geste n'avait peut-être pas compté (tour 218).
        geste.current = null;
        showToast("ALTAIR répond de nouveau. Vérifiez que votre dernier geste a bien été pris en compte.", "erreur");
        return;
      }
      if (!s || s.path !== location.pathname) return;
      if (panne !== null && panne - s.at > DELAI_REFUS_MS) return;
      e.preventDefault();
      if (detail === "discret") {
        // Le formulaire est encore là et affiche son message. Seulement si React le vide, et aussitôt : une correction
        // tapée juste après le message n'est jamais remplacée par l'ancienne saisie.
        // Envoi refusé, formulaire toujours rempli : de nouveau une saisie en cours.
        if (envoye.current) touche.current = { form: envoye.current, path: s.path, at: s.at };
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
        if (panne !== null) {
          // L'erreur a pu survenir juste après l'enregistrement : à vérifier avant de renvoyer.
          if (form)
            showToast(
              `Votre saisie est revenue. Vérifiez qu'elle n'est pas déjà enregistrée, puis enregistrez.${fichier}${rappelSecrets(s)}`,
            );
          return;
        }
        showToast(
          form
            ? (detail === "muet" ? MESSAGE_MUET : MESSAGE_COUPURE) + fichier + rappelSecrets(s)
            : detail === "muet"
              ? ENVOI_MUET
              : ENVOI_COUPURE,
          "erreur",
        );
      };
      t = setTimeout(() => essayer(15), 50);
    };
    // Corrigé et renvoyé aussitôt : c'est l'envoi réussi qui vide le formulaire, l'ancienne saisie refusée ne revient pas
    // (repas du personnel : « -1 » portion et le salarié déjà enregistré réapparaissaient).
    const renvoi = () => finAttente();
    document.addEventListener("submit", renvoi, true);
    window.addEventListener(SAISIE_A_REMETTRE, remettre);
    return () => {
      document.removeEventListener("submit", renvoi, true);
      clearTimeout(t);
      finAttente();
      arreter();
      window.removeEventListener(SAISIE_A_REMETTRE, remettre);
    };
  }, []);

  useEffect(() => {
    const s = saisieEnAttente();
    if (!s) return;
    if (s.owner !== owner) return oublierSaisie();
    if (s.path !== path) return;
    if (s.prenom !== undefined && s.prenom !== prenom) {
      // Tablette : « Qui êtes-vous ? » d'abord ; un collègue ne reçoit pas le texte d'un autre.
      if (prenom) oublierSaisie();
      return;
    }
    // Revenu de la connexion sur la page nue : d'abord le bon format (carrousel, vidéo), puis la saisie.
    const voulue = s.recherche && !location.search ? s.recherche : null;
    if (voulue) router.replace(`${path}${voulue}`, { scroll: false });
    // Le formulaire peut arriver après la page, ou s'ouvrir dans une fenêtre.
    let avis = 0;
    const essayer = () => {
      if (voulue && location.search !== voulue) return false;
      const form = trouverFormulaire(s, document);
      // Le changement de restaurant n'est pas encore affiché : ce formulaire est celui que l'on quitte.
      if (!form || form === quitte.current) return false;
      quitte.current = null;
      oublierSaisie();
      // Téléphone lent : la personne écrit déjà dans le formulaire, son nouveau texte passe avant l'ancien.
      if (touche.current?.form === form) return true;
      // Formulaire dans une fenêtre fermée par le rechargement : elle se rouvre, sinon personne ne voit la saisie revenue.
      const fenetre = form.closest("dialog");
      if (fenetre && !fenetre.open) fenetre.showModal();
      for (let d = form.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
      remettreSaisie(form, sansDatesDeLaVeille(s, Date.now()));
      hideToast(avis);
      const fichier = s.fichier ? " Un fichier joint est à choisir de nouveau." : "";
      joindreToast(`Votre saisie est retrouvée. Vérifiez-la, puis enregistrez.${fichier}${rappelSecrets(s)}`);
      return true;
    };
    let obs: MutationObserver | null = null;
    let relance: ReturnType<typeof setTimeout>;
    const t = setTimeout(() => {
      if (essayer()) return;
      obs = new MutationObserver(() => {
        if (!essayer()) return;
        obs?.disconnect();
        clearTimeout(relance);
      });
      obs.observe(document.body, { childList: true, subtree: true });
      // Formulaire d'une fenêtre fermée : rien ne disait que la saisie attendait (C14-195).
      const { fenetre } = s;
      if (fenetre)
        relance = setTimeout(() => {
          if (!rouvrirFenetre(fenetre, document))
            avis = showToast(`Votre saisie est gardée. Rouvrez « ${fenetre} » pour la retrouver.`, "ok", 12_000);
        }, 900);
    }, 300);
    return () => {
      clearTimeout(t);
      clearTimeout(relance);
      obs?.disconnect();
    };
  }, [owner, path, router, changements, prenom]);
  return null;
}
