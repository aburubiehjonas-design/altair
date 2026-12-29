import { type AccessContext, hasPermission } from "@/lib/auth/permissions";
import { motsPropres } from "@/lib/ialtair/precision";
import { type NomLu, nomsProches, remplacer } from "@/lib/ialtair/noms";
import { normaliser } from "@/lib/ialtair/texte";
import { lirePeriode } from "@/lib/ialtair/periode";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { type Demande, SITES_MAX } from "@/lib/services/steering/ialtair-commun";

export const frDate = (d: string) => d.split("-").reverse().join("/");
export const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
export const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];

export type Fiche = Awaited<ReturnType<typeof listEmployees>>[number]["employee"];
export const nomDe = (e: Fiche) => `${e.firstName ?? ""} ${e.lastName ?? ""}`.trim();
/** Les personnes de l'équipe nommées dans la question, au prénom ou au nom. */
export function nommees(equipe: readonly Fiche[], texte: string): Fiche[] {
  const mots = motsPropres(texte);
  const cites = equipe.flatMap((e) => {
    const siens = normaliser(`${e.firstName ?? ""} ${e.lastName ?? ""} ${e.birthName ?? ""}`).split(" ");
    const dits = mots.filter((m) => siens.includes(m));
    return dits.length ? [{ e, dits }] : [];
  });
  // « Yanis Martin » : le prénom et le nom désignent une seule personne, et non tous les Martin.
  return cites
    .filter((x) => !cites.some((y) => y.dits.length > x.dits.length && x.dits.every((m) => y.dits.includes(m))))
    .map((x) => x.e);
}

/** Une question sur quelqu'un : planning, congés, heures, contrat. */
const SUR_QUELQU_UN =
  /(?<= |^)(?:travail\w*|boss\w*|plannings?|horaires?|shifts?|conges?|absen\w*|heures?|contrats?|cdd|cdi|retards?|repos|malad\w*|pointe\w*|present\w*|salaire|numero|anciennete|essai|qui est|est la|commence\w*|finit)(?= |$)/;
/** « Planning de Kevin », « congés d'Alexandre » : le mot après « de » ne peut être qu'une personne. */
const NOM_ATTENDU =
  /(?<= |^)(?:plannings?|horaires?|shifts?|conges?|absences?|retards?|repos|essai)(?: (?:payes?|restants?|qui restent))* (?:de |d |pour )(?!affilee(?: |$))([a-z]{3,})(?= |$)|(?<= |^)(?:conges?|vacances)(?: \w+){0,4} (?:reste|restent)(?: t il)? a ([a-z]{3,})$/;
/** « Les heures sup pour Camille » : son compte, même sans période écrite. */
export const supDe = (texte: string): boolean => {
  const nom = /heures? sup\w* (?:pour |de |d )?([a-z]{3,})$/.exec(texte)?.[1];
  return !!nom && motsPropres(nom).length > 0;
};
/** « Est-ce que Kevin travaille lundi ? », « quand Kevin est en repos ? » : le mot avant le verbe, sans article, est un nom. */
const NOM_SUJET =
  /^(?:est ce que |est ce qu |quand (?:est ce que |est ce qu )?|a quelle heure |quels? jours? )?([a-z]{3,}) (?:travaille|bosse|commence|finit|pointe|a pointe|a (?:pris|pose|eu) (?:deja )?(?:combien|des|ses|son)|(?:arrive|vient) (?:toujours |souvent |encore |tout le temps )?en retard|est (?:bien |toujours |souvent |encore )?(?:en (?:repos|retard|conges?|vacances|arret)|absente?|malade|presente?|de repos|au planning))(?= |$)/;
/** « Les heures de Lou Martin », « combien Lou Martin a travaillé ? » : un prénom suivi d'un nom. */
const NOM_COMPLET =
  /(?<= |^)(?:heures?|plannings?|horaires?|conges?|absences?|retards?) (?:a fait|de|d|pour) ([a-z]{3,}) ([a-z]{3,})(?= |$)|^(?:combien )?(?:de temps |d heures )?([a-z]{3,}) ([a-z]{3,}) (?:a|ont) (?:travaille|bosse|fait)(?= |$)/;
export interface Personnes {
  texte: string;
  lus: NomLu[];
  cites: Fiche[];
  inconnu: string | null;
  absents: string[];
}
/** Les personnes nommées dans la question, une faute de frappe comprise. `null` si la question n'en vise aucune. */
export async function personnesDites(
  d: { ctx: AccessContext; ids: string[]; today: string },
  texte: string,
  suite: boolean,
) {
  const mots = motsPropres(texte);
  if (!mots.length || !hasPermission(d.ctx, "team.view")) return null;
  if (!SUR_QUELQU_UN.test(texte) && mots.length > 2) return null;
  const equipe = (await listEmployees(d.ctx, d.ids)).map((x) => x.employee);
  const noms = equipe.map((e) => `${nomDe(e)} ${e.birthName ?? ""}`);
  const lus =
    suite || SUR_QUELQU_UN.test(texte) || nommees(equipe, texte).length ? nomsProches(mots.join(" "), noms) : [];
  const relu = remplacer(texte, lus);
  const cites = nommees(equipe, relu);
  // « Planning de Yanis », puis « et Kevin ? » : le mot seul est aussi un nom.
  const attendu =
    NOM_ATTENDU.exec(relu)?.slice(1).find(Boolean) ??
    NOM_SUJET.exec(relu)?.[1] ??
    (suite ? /^et (?:de |d |pour )?([a-z]{3,})$/.exec(relu)?.[1] : undefined);
  const inconnu =
    !cites.length && attendu && motsPropres(attendu).length && !lirePeriode(attendu, d.today) ? attendu : null;
  // « Planning d'Alex et Kevin » : le nom qui n'est pas trouvé est dit, et non passé sous silence.
  const absents = !cites.length
    ? []
    : [
        ...[...relu.matchAll(/(?<= )et (?:de |d )?([a-z]{3,})(?= |$)/g)].map((m) => m[1]!),
        // « Les heures de Lou Martin », et aucune Lou Martin dans l'équipe : le nom qui ne correspond pas est dit aussi.
        ...(NOM_COMPLET.exec(relu)?.slice(1).filter(Boolean) ?? []),
      ].filter((w) => motsPropres(w).length && !nommees(equipe, w).length && !lirePeriode(w, d.today));
  return { texte: relu, lus, cites, inconnu, absents } satisfies Personnes;
}
