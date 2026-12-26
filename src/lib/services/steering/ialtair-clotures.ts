/**
 * « Est-ce que novembre est clôturé ? » (C19-288) : l'état des mois de la page Clôtures. Lecture seule, sans aucun montant.
 * Sans le droit ou sans le module, IA.LTAIR garde sa réponse habituelle.
 */
import { db } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import { lirePeriode } from "@/lib/ialtair/periode";
import { MOIS } from "@/lib/ialtair/periode-commun";
import { type Reponse } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { closedMonthsIn, monthLabel } from "@/lib/services/finance/period-guard";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc } from "@/lib/services/steering/ialtair-exemples";

const PAGE = "/finance/clotures";
const CLOS = /(?<= |^)(?:clotures?|cloturee?s?|cloturer)(?= |$)/;
/** La clôture de la caisse, de l'exercice ou d'un compte est une autre question. */
const AUTRE = /(?<= |^)(?:caisses?|z|exercices?|bilans?|comptes?|pourquoi|service|journee|jour|soir|contrats?)(?= |$)/;
const MOIS_DITS = /(?<= |^)(?:mois|dernier|derniere|periodes?)(?= |$)/;

/** Un mois dit : « novembre », « le mois dernier ». « Quel mois ? » n'en est pas un. */
const NOMME = new RegExp(`(?<= |^)(?:${MOIS.join("|")}|mois (?:dernier|passe|precedent)|ce mois)(?= |$)`);

const minuscule = (mois: string) => monthLabel(mois).toLowerCase();

export async function repondreClotures(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, avant, site, today, tousSites, compte } = e;
  // « Novembre est clôturé ? », puis « et octobre ? » ou « et au Café ? » : la même demande.
  const suite =
    !CLOS.test(l.texte) &&
    !!avant?.precision &&
    CLOS.test(avant.precision) &&
    l.suite &&
    !l.intentions.length &&
    (NOMME.test(l.texte) || !!site.id);
  const demande = suite && !NOMME.test(l.texte) ? avant!.precision! : l.texte;
  if (compte || (!suite && !CLOS.test(demande)) || AUTRE.test(demande)) return null;
  const p = NOMME.test(demande) ? lirePeriode(demande, today) : null;
  if (!p && !MOIS_DITS.test(demande)) return null;
  if (!hasPermission(ctx, "finance.view") || pathHidden(PAGE, vue.view)) return null;
  const sites = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!sites.length) return null;
  // « Le dernier mois clôturé », « quel mois est clôturé ? » : tous les mois. « Novembre est clôturé ? » : celui-là.
  const mois = p?.nature === "mois" ? p.entiere.from.slice(0, 7) : null;
  const fini = monthOf(addDaysIso(monthOf(today).from, -1));
  const lus: { nom: string; mois: string[] }[] = [];
  for (const s of sites)
    lus.push({ nom: s.name, mois: await closedMonthsIn(db, ctx.organizationId, s.id, "1900-01-01", fini.to) });
  const seul = sites.length === 1;
  const etat = (clos: string[]) => {
    if (mois) return `${minuscule(mois)} ${clos.includes(mois) ? "est clôturé" : "n'est pas clôturé"}.`;
    const dernier = clos.at(-1);
    return dernier ? `dernier mois clôturé, ${minuscule(dernier)}.` : "aucun mois clôturé.";
  };
  const phrases = lus.map((x) => etat(x.mois));
  // Le même état partout se dit une fois.
  const dit = new Set(phrases).size === 1 ? phrases[0]! : lus.map((x, i) => `${x.nom} : ${phrases[i]}`).join(" ");
  const texte =
    mois && mois > fini.from.slice(0, 7)
      ? `${monthLabel(mois)} n'est pas terminé : un mois se clôture une fois fini.`
      : dit;
  const geste = /(?<= |^)(?:comment|cloturer)(?= |$)/.test(demande)
    ? "Un mois terminé se clôture sur la page Clôtures, établissement par établissement. "
    : "";
  return c.fin(
    [
      bloc({
        sujet: "page",
        titre: "Mois clôturés",
        portee: seul ? sites[0]!.name : "tous les établissements",
        texte: geste + texte.charAt(0).toUpperCase() + texte.slice(1),
        certitude: "sure",
        aSavoir: ["Dans un mois clôturé, aucune écriture n'est acceptée tant qu'il n'est pas rouvert."],
        liens: [{ href: PAGE, label: "Voir les clôtures" }],
      }),
    ],
    [],
    {
      sujets: [],
      periode: null,
      precision: suite ? `mois cloture ${demande}` : demande,
      question: null,
      etablissement: site.id,
    },
  );
}
