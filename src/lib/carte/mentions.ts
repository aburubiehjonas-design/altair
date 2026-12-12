/**
 * Ma carte, mentions obligatoires (v0.380) : contrôle par règles des textes de la carte (sans IA, rien n'est envoyé).
 *
 * Sources (vérifiées le 12/12/2026) : fiche DGCCRF « Restaurants : droits et obligations des professionnels »
 * (mise à jour du 10/02/2025) : arrêté n° 25-268 du 8 juin 1967 et arrêté du 27 mars 1987 (prix TTC, « service
 * compris », boisson comprise ou non sur les menus, prix du couvert, cinq vins ou boissons), décret n° 2002-1465 (origine
 * des viandes bovines, porcines, ovines et de volaille) ; décret n° 2015-447 (allergènes : information écrite du client).
 * ALTAIR signale ; il ne certifie pas la conformité de la carte (le restaurateur reste responsable de ses mentions).
 */
import { isPrice } from "./rules";

export type MentionStatus = "ok" | "manque" | "verifier";
export type MentionCheck = {
  code: "service" | "ht" | "viandes" | "boisson" | "allergenes" | "maison";
  label: string;
  status: MentionStatus;
  /** Ce qu'il faut faire, en mots simples. */
  hint: string;
  /** Texte proposé à ajouter en bas de la carte (bouton « Ajouter la mention »). */
  add?: string;
  /** Textes de la carte concernés (plats de viande sans origine, etc.), 5 au plus. */
  examples?: string[];
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/œ/gi, "oe").toLowerCase();

/** Viandes dont l'origine doit être indiquée (décret 2002-1465) : bœuf, veau, porc, agneau, mouton, volaille. */
const MEAT = /\b(boeuf|veau|porc|agneau|mouton|poulet|volaille|canard|dinde|pintade|caille|entrecote|faux[- ]filet|bavette|onglet|rumsteck|rumsteak|tournedos|chateaubriand|cote de boeuf|steak|tartare de boeuf|burger|hamburger|cheeseburger|magret|confit de canard|travers|jambon|saucisse|merguez|andouillette|souris d'agneau|gigot|cordon bleu|blanquette|pot[- ]au[- ]feu|bourguignon|carpaccio de boeuf)\b/;
const ORIGIN = /\b(origine|provenance|ne,? eleve|nee?s? et elevee?s?|elevee? en|abattue?s? en|france|francaise?s?|ue|union europeenne|irlande|ecosse|espagne|allemagne|pays-bas|belgique|italie|argentine|bresil|uruguay|australie|nouvelle-zelande|royaume-uni|pologne|label rouge|charolais|limousin|aubrac|normande|salers|black angus|wagyu)\b/;
const MENU = /\b(menu|formule)s?\b/;

/**
 * Contrôle des mentions à partir de tous les textes de la carte tels qu'ils seront imprimés (modifiés et ajoutés compris).
 */
export function checkMentions(texts: string[]): MentionCheck[] {
  const lines = texts.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = norm(lines.join("\n"));
  const out: MentionCheck[] = [];

  const service = /service compris|prix nets|prix net\b|taxes et service compris|ttc,? service compris/.test(all);
  out.push(service
    ? { code: "service", label: "Prix service compris", status: "ok", hint: "La mention est sur la carte." }
    : { code: "service", label: "Prix service compris", status: "manque", hint: "La carte doit dire que les prix s'entendent taxes et service compris.", add: "Prix nets, taxes et service compris" });

  const ht = lines.filter((l) => /\bH\.?T\.?\b/.test(l) && /\d/.test(l));
  if (ht.length) out.push({ code: "ht", label: "Prix TTC", status: "manque", hint: "Un prix de carte est toujours affiché toutes taxes comprises, jamais hors taxe.", examples: ht.slice(0, 5) });

  const meats = lines.filter((l) => MEAT.test(norm(l)) && !isPrice(l));
  if (meats.length) {
    const origin = ORIGIN.test(all);
    out.push(origin
      ? { code: "viandes", label: "Origine des viandes", status: "verifier", hint: "Une origine est indiquée : vérifiez qu'elle couvre chaque viande de bœuf, veau, porc, agneau et volaille.", examples: meats.slice(0, 5) }
      : { code: "viandes", label: "Origine des viandes", status: "manque", hint: "Indiquez le pays d'origine des viandes (bœuf, veau, porc, agneau, volaille), plat par plat ou en bas de carte.",
        add: "Origine de nos viandes : France", examples: meats.slice(0, 5) });
  }

  if (MENU.test(all)) {
    const drink = /boissons? (non )?comprises?|boissons? incluses?|hors boissons?|boissons? en sus|sans boisson|boisson offerte/.test(all);
    out.push(drink
      ? { code: "boisson", label: "Boisson comprise ou non", status: "ok", hint: "Les menus précisent si la boisson est comprise." }
      : { code: "boisson", label: "Boisson comprise ou non", status: "manque", hint: "Sur chaque menu ou formule, indiquez si la boisson est comprise.", add: "Menus et formules hors boissons" });
  }

  const allergens = /allergen/.test(all);
  out.push(allergens
    ? { code: "allergenes", label: "Allergènes", status: "ok", hint: "La carte renvoie vers l'information sur les allergènes." }
    : { code: "allergenes", label: "Allergènes", status: "verifier", hint: "Les 14 allergènes doivent être donnés par écrit au client : ajoutez une phrase qui dit où les trouver (liste ou QR code).",
      add: "Liste des allergènes disponible sur demande" });

  const maison = lines.filter((l) => /\bmaison\b/i.test(l) && !/fait maison/i.test(l));
  if (maison.length) out.push({ code: "maison", label: "Mention « maison »", status: "verifier", hint: "« Maison » est réservé aux plats vraiment cuisinés sur place à partir de produits bruts : la DGCCRF le contrôle souvent.", examples: maison.slice(0, 5) });

  return out;
}

export const mentionScore = (checks: MentionCheck[]) => ({ missing: checks.filter((c) => c.status === "manque").length, toCheck: checks.filter((c) => c.status === "verifier").length });
