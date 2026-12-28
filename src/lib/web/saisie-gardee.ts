/**
 * Session expirée pendant une saisie : l'envoi renvoie à la page de connexion et tout ce qui était tapé disparaissait
 * (audit du 23/12/2026). La saisie du dernier envoi est gardée dans l'onglet, puis remise dans le même formulaire une fois
 * la même personne reconnectée dans la même société. Rien n'est jamais envoyé automatiquement ; ni mot de passe, ni code,
 * ni fichier n'est gardé.
 */
import { CLE_SAISIE, OUVERTE_LE, oublierSaisie } from "@/lib/web/cle-saisie";
import { boutonDe } from "@/lib/web/premiers-gestes";
import { CHAMPS_LUS } from "@/lib/web/saisie-fusion";

/** Au-delà, la saisie est oubliée. */
export const DUREE_SAISIE_MS = 30 * 60_000;
/** Un envoi suivi de la page de connexion dans ce délai : c'est lui qui a été refusé. */
export const DELAI_REFUS_MS = 60_000;

/** Écrans où l'on rédige au téléphone : l'appareil photo ou une autre appli peut faire fermer la page par le système. */
const GARDE_SI_CACHEE = /^\/(haccp|achats|fournisseurs|stocks|menus|instagram|facebook|reputation|mon-planning)(\/|$)/;
/** Écrans où un texte commencé attend aussi un retour en arrière (onglet du bas touché par erreur). */
const MARKETING = /^\/(instagram|facebook|reputation)(\/|$)/;
/**
 * HACCP (tour 103) : les écrans où l'on rédige. Jamais les relevés (températures, huiles, refroidissement, thermomètres,
 * nettoyage du jour) : une mesure ou un « fait » ne revient pas tout seul plus tard, on le refait.
 */
const HACCP_REDIGE =
  /^\/haccp\/(actions-correctives|alerte|allergenes|appareils|checklists\/modeles|controleur|equipements|etiquettes|heures|laboratoire|nettoyage\/plan|nuisibles|personnel|pms|qualite|receptions|sondes|tracabilite)(\/|$)/;
/**
 * Administratif (C05-141, C05-142) : fiche de poste, accident, document, contact, étape de vente, panne signalée,
 * entretien. Leurs formulaires nomment tous leur fiche ou leur restaurant. Pas les dossiers de contrôle : un accord
 * s'y donne.
 */
const ADMINISTRATIF_REDIGE =
  /^\/(administratif\/(annuaire|documents|pannes|postes|securite|ventes)|maintenance\/panne)(\/|$)/;
export const gardeSiCachee = (path: string) => GARDE_SI_CACHEE.test(path) || ADMINISTRATIF_REDIGE.test(path);
export const gardeSiQuittee = (path: string) =>
  MARKETING.test(path) || HACCP_REDIGE.test(path) || ADMINISTRATIF_REDIGE.test(path);
/** Restaurant changé en pleine rédaction : le texte ramène au premier (Marketing). En HACCP, on reste sur le nouveau. */
export const suitLeRestaurant = (path: string) => MARKETING.test(path);

/** Réglages : un autre menu touché avant « Enregistrer » effaçait la saisie sans un mot (C07-132). */
const REGLAGES_DU_COMPTE = /^\/(administration|profil|equipe\/emails)$/;
const REGLAGES_DU_RESTAURANT =
  /^\/(administration\/etablissements\/[^/]+|(achats|ventes|pointeuse)\/reglages|haccp\/heures|planning\/modeles|stocks\/seuils|finance\/benefice)$/;
/**
 * Le texte d'un restaurant ne revient jamais dans la page d'un autre : le formulaire doit nommer sa fiche. Accès des membres,
 * abonnement, fermeture et suppressions n'y sont pas : on y repart toujours de l'état enregistré.
 */
export const gardeReglage = (path: string, ids: string) =>
  REGLAGES_DU_COMPTE.test(path) || (REGLAGES_DU_RESTAURANT.test(path) && ids !== "");

/** Ce qui, dans l'adresse, change le formulaire affiché (jamais « ok=1 » ni une recherche). */
export function rechercheUtile(path: string, search: string): string {
  if (!suitLeRestaurant(path)) return "";
  const lu = new URLSearchParams(search);
  const garde = new URLSearchParams();
  for (const k of ["type", "e", "photo"]) {
    const v = lu.get(k);
    if (v && /^[\w-]{1,40}$/.test(v)) garde.set(k, v);
  }
  const q = garde.toString();
  return q && `?${q}`;
}

export type Champ = { name: string; type: string; value: string; checked?: boolean; perime?: boolean };
export type Saisie = {
  path: string;
  owner: string;
  at: number;
  ids: string;
  bouton: string;
  champs: Champ[];
  appuis?: string[];
  /** Format et établissement ouverts (`?type=carrousel`) : la connexion ne ramène que sur la page. */
  recherche?: string;
  /** Tablette partagée : prénom choisi quand la page a été quittée. Le texte ne revient qu'à cette personne. */
  prenom?: string | null;
  /** Un fichier était choisi : le navigateur ne permet pas de le remettre, le message le dit. */
  fichier?: boolean;
  /** Ce que ce formulaire traite, quand la page en a plusieurs pareils (« code=secours »). */
  cible?: string;
  /** Champs secrets qui étaient remplis (n° de sécurité sociale, IBAN) : leur nom seul, jamais ce qui était tapé. */
  aRetaper?: string[];
  /** Dernière frappe, quand la saisie est gardée plus tard qu'elle n'a été tapée. */
  tapeLe?: number;
  /** Ce qui était enregistré quand la personne a commencé : empreinte (`version-vue.ts`) ou champs lus (`saisie-fusion.ts`). */
  debut?: Record<string, string>;
  /** Première ouverture du formulaire (`<OpenedSince />`). */
  ouverteLe?: number;
  /** Titre de la fenêtre qui contenait le formulaire : après la reconnexion, elle est fermée et son contenu pas encore là. */
  fenetre?: string;
};

type Formulaire = Pick<
  Saisie,
  "ids" | "bouton" | "champs" | "appuis" | "debut" | "ouverteLe" | "fenetre" | "aRetaper" | "cible"
>;
type Element = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const IGNORES = new Set(["hidden", "password", "file", "submit", "button", "reset", "image"]);
const SECRET = 'input[type="password"], input[autocomplete="one-time-code"], [data-secret]';

/** Un champ suivi par React n'a pas toujours de nom : son étiquette ou son texte d'aide le désigne aussi bien. */
const nomDe = (e: Element) =>
  e.name ||
  e.getAttribute("aria-label") ||
  e.getAttribute("placeholder") ||
  (e.hasAttribute("data-temp-input") ? "température" : "");

/** Choix faits par boutons (« Cuisson », « Friteuse 2 ») : aucun champ ne les porte. Le signe ± est dans la température. */
const boutonsChoix = (form: HTMLFormElement) =>
  Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="button"][aria-pressed]:not([data-temp-sign])'));
/** `data-choix` : bouton sans texte à lui (une photo parmi d'autres « Jamais publiée »). `data-rang` : ordre des touchers. */
const texteDe = (b: HTMLButtonElement) => b.dataset.choix ?? b.textContent?.trim() ?? "";
const appuisDe = (form: HTMLFormElement) =>
  boutonsChoix(form)
    .filter((b) => b.getAttribute("aria-pressed") === "true" && texteDe(b))
    .sort((a, b) => Number(a.dataset.rang ?? 0) - Number(b.dataset.rang ?? 0))
    .map(texteDe);

function champsDe(form: HTMLFormElement): Element[] {
  return Array.from(form.elements).filter(
    (e): e is Element =>
      (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement) &&
      !!nomDe(e) &&
      !IGNORES.has(e.type) &&
      !e.matches(SECRET),
  );
}

/** Vidé sans un mot, un IBAN manquait à la fiche enregistrée ensuite (C11-183). Un mot de passe vide se voit, il est exigé. */
function secretsRemplis(form: HTMLFormElement): string[] {
  return Array.from(form.elements)
    .filter((e): e is HTMLInputElement => e instanceof HTMLInputElement && e.type !== "password" && !!e.value)
    .filter((e) => e.matches(SECRET))
    .flatMap((e) => e.labels?.[0]?.textContent?.replace("*", "").trim() || []);
}
/** Suite du message « Votre saisie est revenue ». */
export const rappelSecrets = (s: { aRetaper?: string[] }) =>
  s.aRetaper?.length ? ` Par sécurité, à retaper : ${s.aRetaper.join(", ")}.` : "";

/** Fiche visée par le formulaire (champs cachés « …id ») : la saisie d'une fiche ne va jamais dans une autre. */
function idsDe(form: HTMLFormElement): string {
  return Array.from(form.querySelectorAll<HTMLInputElement>('input[type="hidden"]'))
    .filter((e) => /id$/i.test(e.name) && !e.name.startsWith("$"))
    .map((e) => `${e.name}=${e.value}`)
    .sort()
    .join("&");
}

/**
 * Vingt affiches obligatoires sur la page, toutes « Enregistrer » pour le même restaurant : seul leur code les distingue
 * (C11-185). Noms choisis un à un : jamais un jeton ni une date d'ouverture.
 */
const CIBLES = /^(code|target|kind|type|topic|famille|team|scope|day|jour|date|week|month|periode)$/;
const cibleDe = (form: HTMLFormElement) =>
  Array.from(form.querySelectorAll<HTMLInputElement>('input[type="hidden"]'))
    .filter((e) => CIBLES.test(e.name))
    .map((e) => `${e.name}=${e.value}`)
    .sort()
    .join("&");

/** Empreinte jointe au formulaire (24 signes) ; les autres champs « vue » du logiciel sont des noms d'écran. */
const estEmpreinte = (v: string) => /^[0-9a-f]{24}$/.test(v);

/** Champs cachés qui disent au serveur ce que la personne avait sous les yeux en commençant. */
function debutDe(form: HTMLFormElement): Record<string, string> {
  const garde = form.dataset?.debut;
  if (garde) return JSON.parse(garde) as Record<string, string>;
  const debut: Record<string, string> = {};
  for (const e of form.querySelectorAll<HTMLInputElement>('input[type="hidden"]'))
    if (e.name === CHAMPS_LUS || (e.name === "vue" && estEmpreinte(e.value))) debut[e.name] = e.value;
  return debut;
}

/**
 * Texte retrouvé après un détour : un collègue a pu réécrire la fiche entre-temps. L'envoi joint ce qui était affiché au
 * début, pas ce que montre la page rouverte : le serveur refuse, ou garde les champs du collègue, au lieu de les remplacer
 * sans qu'ils soient lus (tour 54 de l'appli Marketing). Fait au moment de l'envoi, car React réécrit les champs cachés à
 * chaque mise à jour. Fini dès que le formulaire est remis à zéro.
 */
function garderDebut(form: HTMLFormElement, { ids, debut, ouverteLe }: Formulaire): void {
  if (ouverteLe && idsDe(form) === ids) form.dispatchEvent(new CustomEvent(OUVERTE_LE, { detail: ouverteLe }));
  if (!debut || form.dataset.debut || idsDe(form) !== ids) return;
  form.dataset.debut = JSON.stringify(debut);
  const joindre = (e: FormDataEvent) => {
    for (const [nom, v] of Object.entries(debut)) if (e.formData.has(nom)) e.formData.set(nom, v);
  };
  form.addEventListener("formdata", joindre);
  form.addEventListener(
    "reset",
    () => {
      form.removeEventListener("formdata", joindre);
      delete form.dataset.debut;
    },
    { once: true },
  );
}

/** Heure d'ouverture tenue par `<OpenedSince />`. */
function ouverture(form: HTMLFormElement): { ouverteLe?: number } {
  const at = Number(form.querySelector<HTMLInputElement>('input[name="ouvertDepuis"]')?.dataset?.ouvertLe);
  return at > 0 ? { ouverteLe: at } : {};
}

const champDe = (e: Element): Champ => ({
  name: nomDe(e),
  type: e.type,
  value: e instanceof HTMLSelectElement && e.multiple ? "" : e.value,
  ...(e.type === "checkbox" || e.type === "radio" ? { checked: (e as HTMLInputElement).checked } : {}),
});

export function lireFormulaire(form: HTMLFormElement): Formulaire {
  const debut = debutDe(form);
  const fenetre = form.closest?.("dialog")?.getAttribute("aria-label");
  const aRetaper = secretsRemplis(form);
  const cible = cibleDe(form);
  return {
    ...(cible ? { cible } : {}),
    ...(aRetaper.length ? { aRetaper } : {}),
    ...(fenetre ? { fenetre } : {}),
    ...(Object.keys(debut).length ? { debut } : {}),
    ...ouverture(form),
    ids: idsDe(form),
    bouton: boutonDe(form),
    appuis: appuisDe(form),
    champs: champsDe(form).map(champDe),
  };
}

type Cle = Pick<Champ, "name" | "type">;
const cleDe = (e: Element): Cle => ({ name: nomDe(e), type: e.type });
/** Clé de chaque champ : son nom, son type et son rang parmi les champs du même nom. */
export function cles(champs: Cle[]): string[] {
  const vus = new Map<string, number>();
  return champs.map((c) => {
    const base = `${c.name}:${c.type}`;
    const rang = vus.get(base) ?? 0;
    vus.set(base, rang + 1);
    return `${base}:${rang}`;
  });
}

/** Part des champs en commun (1 = mêmes champs). Certains champs n'apparaissent qu'après un choix : « CDD » montre une date de fin. */
export function ressemblance(a: Cle[], b: Cle[]): number {
  const kb = new Set(cles(b));
  const communs = cles(a).filter((k) => kb.has(k)).length;
  return communs / Math.max(a.length, b.length, 1);
}

/**
 * Un choix de la saisie change les champs du formulaire : le type « Offre » d'une actualité en ajoute huit et en retire deux,
 * et la page rouverte montrait encore ceux du type par défaut (C11-184). Reconnu seulement si ce choix diffère bien, avec au
 * moins trois champs communs ; la fiche et le bouton doivent de toute façon être les mêmes.
 */
export function autreChoix(rouvert: Champ[], saisie: Champ[]): boolean {
  const cs = cles(saisie);
  const communs = cles(rouvert).flatMap((k, i) => {
    const j = cs.indexOf(k);
    return j < 0 ? [] : [[rouvert[i]!, saisie[j]!] as const];
  });
  if (communs.length < 3 || communs.length < 0.6 * Math.min(rouvert.length, saisie.length)) return false;
  return communs.some(([a, b]) => a.type === "select-one" && a.value !== b.value);
}

/** Restaurant choisi dans une liste : s'il n'y est plus proposé, ce texte n'est pas pour ce formulaire. */
const autreRestaurant = (form: HTMLFormElement, champs: Champ[]) => {
  const voulu = champs.find((c) => c.name === "establishmentId")?.value;
  const liste = champsDe(form).find((e) => e.name === "establishmentId");
  return !!voulu && liste instanceof HTMLSelectElement && !Array.from(liste.options).some((o) => o.value === voulu);
};

/** Le formulaire de la saisie, seulement s'il est le seul possible sur la page : au moindre doute, rien n'est rempli. */
export function trouverFormulaire(saisie: Formulaire, doc: Document): HTMLFormElement | null {
  const possibles = Array.from(doc.forms).filter((f) => !autreRestaurant(f, saisie.champs));
  const proches = possibles.filter((f) => ressemblance(champsDe(f).map(cleDe), saisie.champs) >= 0.6);
  const vise = (f: HTMLFormElement) => idsDe(f) === saisie.ids && boutonDe(f) === saisie.bouton;
  const exacts = proches.filter(vise);
  const trouves = exacts.length
    ? exacts
    : possibles.filter((f) => vise(f) && autreChoix(champsDe(f).map(champDe), saisie.champs));
  if (trouves.length > 1) {
    const memes = trouves.filter((f) => cibleDe(f) === (saisie.cible ?? ""));
    return memes.length === 1 ? memes[0]! : null;
  }
  if (trouves.length) return trouves[0]!;
  // Un choix par bouton change la fiche visée ou le texte du bouton d'envoi : `remettreSaisie` refait d'abord ce choix.
  const appuis = saisie.appuis ?? [];
  if (!appuis.length) return null;
  const parChoix = proches.filter((f) => {
    const textes = boutonsChoix(f).map(texteDe);
    return appuis.every((a) => textes.includes(a));
  });
  return parChoix.length === 1 ? parChoix[0]! : null;
}

/**
 * Refait les choix par bouton, puis remet les champs, seulement si le formulaire vise bien la même fiche. Un second passage
 * remplit les champs apparus après un choix, jamais celui que la personne vient de corriger. Rend de quoi l'annuler.
 */
export function remettreSaisie(form: HTMLFormElement, saisie: Formulaire): () => void {
  const deja = new Set(appuisDe(form));
  const aRefaire = (saisie.appuis ?? []).filter((a) => !deja.has(a));
  for (const a of aRefaire) {
    boutonsChoix(form)
      .find((b) => texteDe(b) === a)
      ?.click();
  }
  const corriges = new Set<EventTarget>();
  // `isTrusted` : frappe de la personne, et non les événements envoyés par `remplir`.
  const corrige = (e: Event) => {
    if (e.isTrusted && e.target) corriges.add(e.target);
  };
  form.addEventListener("input", corrige, true);
  const passer = () => {
    garderDebut(form, saisie);
    if (form.isConnected && idsDe(form) === saisie.ids) remplir(form, saisie.champs, corriges);
  };
  if (!aRefaire.length) passer();
  const finir = () => form.removeEventListener("input", corrige, true);
  const minuteries = [...(aRefaire.length ? [100] : []), 300].map((ms) => setTimeout(passer, ms));
  minuteries.push(setTimeout(finir, 301));
  return () => {
    minuteries.forEach(clearTimeout);
    finir();
  };
}

/** Remet les valeurs comme si la personne les tapait (les champs suivis par React reçoivent aussi l'événement). */
export function remplir(form: HTMLFormElement, champs: Champ[], corriges?: ReadonlySet<EventTarget>): void {
  const voulus = new Map(cles(champs).map((k, i) => [k, champs[i]!]));
  const presents = champsDe(form);
  const k = cles(presents.map(cleDe));
  presents.forEach((e, i) => {
    const c = voulus.get(k[i]!);
    if (!c || c.perime || corriges?.has(e)) return;
    if (c.checked !== undefined) {
      // Bouton radio : seul celui qui était choisi est touché.
      if (e.type === "radio" && e.value !== c.value) return;
      if ((e as HTMLInputElement).checked !== c.checked && (c.checked || e.type === "checkbox")) e.click();
      return;
    }
    if (e instanceof HTMLSelectElement && (e.multiple || !Array.from(e.options).some((o) => o.value === c.value)))
      return;
    if (e.value === c.value) return;
    const proto = Object.getPrototypeOf(e) as object;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(e, c.value);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const jourParis = (ms: number) => new Date(ms).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
/** Saisie commencée un autre jour : ses dates étaient celles de la veille, la page rechargée propose les bonnes. */
export function sansDatesDeLaVeille(s: Saisie, now: number): Saisie {
  if (jourParis(s.tapeLe ?? s.at) === jourParis(now)) return s;
  return { ...s, champs: s.champs.map((c) => (/^date/.test(c.type) ? { ...c, perime: true } : c)) };
}

/** Rouvre la fenêtre de la saisie par son bouton, seulement s'il n'y en a qu'un à l'écran pour ce titre (C14-195). */
export function rouvrirFenetre(titre: string, doc: Pick<Document, "querySelectorAll">): boolean {
  const boutons = Array.from(doc.querySelectorAll<HTMLElement>('button[aria-haspopup="dialog"]')).filter(
    (b) => b.nextElementSibling?.getAttribute("aria-label") === titre && b.getClientRects().length > 0,
  );
  if (boutons.length === 1) boutons[0]!.click();
  return boutons.length === 1;
}

/** Saisie encore valable ? (forme lisible, moins de 30 minutes) */
export function lireSaisie(brut: string | null, now: number): Saisie | null {
  if (!brut) return null;
  try {
    const s = JSON.parse(brut) as Saisie;
    if (typeof s.path !== "string" || typeof s.owner !== "string" || !Array.isArray(s.champs)) return null;
    return now - s.at >= 0 && now - s.at < DUREE_SAISIE_MS ? s : null;
  } catch {
    return null;
  }
}

/** Saisie gardée dans cet onglet, si elle est encore valable. */
export function saisieEnAttente(): Saisie | null {
  try {
    const s = lireSaisie(sessionStorage.getItem(CLE_SAISIE), Date.now());
    if (!s) oublierSaisie(); // trop ancienne ou illisible : elle ne reste pas dans l'onglet
    return s;
  } catch {
    return null; // stockage refusé par le navigateur
  }
}

/**
 * Page où ramène la connexion (« suite= »). Une page ouverte avec ses paramètres (« ?e= ») y est encodée derrière
 * `/notifications/ouvrir/` (`companyReturnPath`) : sans la relire, la saisie d'une session expirée n'était plus gardée.
 */
export function pageDeRetour(suite: string | null): string | null {
  const code = /^\/notifications\/ouvrir\/[^/]+\/[^/]+\/([A-Za-z0-9_-]+)$/.exec(suite ?? "")?.[1];
  let page = suite;
  if (code)
    try {
      page = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      return null;
    }
  return page?.split(/[?#]/)[0] ?? null;
}
