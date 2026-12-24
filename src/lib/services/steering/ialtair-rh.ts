/** Réponses d'IA.LTAIR sur l'équipe : effectif, fins de contrat et titres de séjour, solde de congés. Lecture seule. */
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import type { Bloc } from "@/lib/ialtair/reponse";
import { CONTRACT_KINDS } from "@/lib/team/hr";
import { leaveBalancesFor } from "@/lib/services/team/leave";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { listEmployees } from "@/lib/services/team/team";
import {
  SITES_MAX,
  blocChiffres,
  lienSite,
  nombreFr,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";
import { nomDe, nommees } from "@/lib/services/steering/ialtair-presence";

const LIGNES = 40;
const frDate = (d: string) => d.split("-").reverse().join("/");
const fiches = async (d: Demande) => listEmployees(d.ctx, d.ids.slice(0, SITES_MAX));

/** « Combien de salariés j'ai ? » : les fiches ouvertes, par type de contrat. */
export const effectif: Reponseur = async (d) => {
  const tous = await fiches(d);
  const par = new Map<string, number>();
  for (const { contract } of tous) {
    const nom = contract
      ? (CONTRACT_KINDS.find((k) => k.code === contract.kind)?.label ?? contract.kind)
      : "Sans contrat enregistré";
    par.set(nom, (par.get(nom) ?? 0) + 1);
  }
  return blocChiffres("equipe_jour", d, null, {
    titre: "Effectif",
    texte: tous.length
      ? `${pluriel(tous.length, "personne")} dans votre équipe aujourd'hui.`
      : "Aucune fiche de salarié n'est ouverte.",
    chiffres: [],
    certitude: tous.length ? "sure" : "absente",
    sources: ["Équipe › fiches ouvertes"],
    ...(par.size
      ? {
          tableau: {
            colonnes: ["Contrat", "Personnes"],
            nombres: [1],
            lignes: [...par].sort((a, b) => b[1] - a[1]).map(([nom, n]) => [nom, String(n)]),
          },
        }
      : {}),
    liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
  });
};

/** Fins de contrat, périodes d'essai et titres de séjour : les mêmes alertes que la page RH. `null` sans le droit. */
export async function echeancesRh(d: Demande): Promise<Bloc | null> {
  if (!hasPermission(d.ctx, "team.view")) return null;
  const sites = d.sites.slice(0, SITES_MAX);
  const items = (await Promise.all(sites.map((s) => rhWatch(d.ctx, s.id, d.today)))).flatMap((r) => r.items);
  const sejour = /sejour|autorisation de travail/.test(d.texte),
    essai = /essai/.test(d.texte);
  const cles = sejour ? /^(?:sejour|autorisation)-/ : essai ? /^essai-/ : /^(?:cdd|essai)-/;
  const xs = items.filter((x) => cles.test(x.key)).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  const cache = sejour && !hasPermission(d.ctx, "team.sensitive");
  return blocChiffres("equipe_jour", d, null, {
    titre: sejour ? "Titres de séjour à renouveler" : essai ? "Périodes d'essai" : "Contrats de l'équipe",
    texte: cache
      ? "Votre compte ne peut pas voir les titres de séjour."
      : xs.length
        ? `${pluriel(xs.length, "échéance proche", "échéances proches")} dans l'équipe.`
        : "Aucune échéance proche dans l'équipe.",
    chiffres: [],
    certitude: cache ? "absente" : "sure",
    sources: ["RH › à surveiller"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Échéance", "Date", "Détail"],
            lignes: xs.slice(0, LIGNES).map((x) => [x.title, x.date ? frDate(x.date) : "—", x.detail]),
          },
        }
      : {}),
    aSavoir: sejour
      ? ["Compté : les titres qui arrivent à échéance dans les 60 jours ou déjà échus, s'ils sont notés dans la fiche."]
      : [],
    liens: [lienSite(d, "/rh", "Ouvrir RH")],
  });
}

/** « Combien de jours de congés reste-t-il à Camille ? » */
export const soldeConges: Reponseur = async (d) => {
  const tous = (await fiches(d)).map((x) => x.employee);
  const cites = nommees(tous, d.ecrit);
  const qui = cites.length ? cites : tous;
  const soldes = await leaveBalancesFor(
    d.ctx,
    qui.map((e) => e.id),
  );
  const lignes = qui.flatMap((e) => {
    const r = soldes.get(e.id);
    return r?.cp.eligible ? [{ e, cp: r.cp }] : [];
  });
  const un = lignes.length === 1 ? lignes[0]! : null;
  return blocChiffres("absences", d, null, {
    titre: "Congés payés restants",
    texte: un
      ? `${nomDe(un.e)} : ${nombreFr(un.cp.total)} jours ${un.cp.unit} restants${un.cp.upcoming === "0.00" ? "" : `, dont ${nombreFr(un.cp.upcoming)} déjà posés`}.`
      : lignes.length
        ? `Solde de ${pluriel(lignes.length, "personne")}.`
        : "Aucun compteur de congés payés pour cette question.",
    chiffres: [],
    certitude: lignes.length ? "sure" : "absente",
    sources: ["RH › compteurs de congés"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Restants", "Déjà posés"],
            nombres: [1, 2],
            lignes: lignes
              .slice(0, LIGNES)
              .map(({ e, cp }) => [nomDe(e), `${nombreFr(cp.total)} j`, `${nombreFr(cp.upcoming)} j`]),
            ...(lignes.length > LIGNES ? { reste: `${lignes.length - LIGNES} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: lignes.length ? ["Compteurs tenus dans ALTAIR : le bulletin de paie fait foi."] : [],
    liens: [lienSite(d, "/rh/conges", "Voir les congés")],
  });
};
