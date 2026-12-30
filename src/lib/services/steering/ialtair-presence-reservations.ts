import { and, eq, inArray, isNull, between } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { hasPermission, assertPermission } from "@/lib/auth/permissions";
import { toDecimal, D } from "@/lib/finance";
import { pluriel, accord } from "@/lib/format/pluriel";
import { nomReserve, serviceDemande, momentDemande } from "@/lib/ialtair/precision";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { nomJour, lirePeriode, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { COUNTED_STATUSES, sourceLabel, statusLabel } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedGroups } from "@/lib/services/reservations/reservations-groupes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { addDaysIso } from "@/lib/reports/period";
import {
  type Demande,
  blocChiffres,
  periodeDe,
  type Reponseur,
  LIGNES_MAX,
  lienSite,
} from "@/lib/services/steering/ialtair-commun";
import { lus, frDate, nonLus } from "@/lib/services/steering/ialtair-presence-commun";

const GRANDE_TABLE = 8;
/** « Combien de couverts prévoir samedi ? » : ce que la caisse a compté les quatre mêmes jours d'avant. */
async function couvertsHabituels(d: Demande, jour: string): Promise<string> {
  if (!hasPermission(d.ctx, "sales.view")) return "";
  let dernier = jour;
  while (dernier >= d.today) dernier = addDaysIso(dernier, -7);
  const jours = [0, 7, 14, 21].map((n) => addDaysIso(dernier, -n));
  const lus = (await Promise.all(jours.map((x) => ventes(d, { from: x, to: x }))))
    .map((v) => (v.couverts.reliability === "high" ? v.couverts.value : null))
    .filter((v) => v !== null)
    .map((v) => toDecimal(v))
    .filter((v) => v.gt(0));
  if (lus.length < 2) return "";
  const moyenne = D.sum(...lus)
    .div(lus.length)
    .toDecimalPlaces(0, D.ROUND_HALF_UP);
  return ` Pour vous repérer : ${moyenne.toString()} couverts en moyenne les ${lus.length} derniers ${nomJour(jour)}s, de ${D.min(...lus).toString()} à ${D.max(...lus).toString()}. Un jour de fête peut changer beaucoup.`;
}
/** « Quel jour j'ai le plus de réservations ? » : chaque jour de la semaine, sur huit semaines finies (C15-524). */
const JOUR_DES_RESERVATIONS =
  /(?<= |^)(?:quels? jours?(?= ).*(?<= )(?:plus|moins|meilleur\w*|pire)|jours? (?:le|les) (?:plus|moins) (?:de )?reserv\w*|par jour de (?:la )?semaine)(?= |$)/;
async function reservationsParJour(d: Demande) {
  const longue = d.periode && d.periode.entiere.from <= addDaysIso(d.periode.entiere.to, -13);
  const p = longue ? d.periode! : lirePeriode("8 dernieres semaines completes", d.today)!;
  const R = schema.reservations;
  const lues = await db
    .select({ day: R.day, covers: R.covers })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, [...COUNTED_STATUSES]),
      ),
    );
  const jours = Array.from({ length: 7 }, (_, i) => {
    const xs = lues.filter((r) => rangJour(r.day) === i);
    return { nom: nomJour(addDaysIso("2024-01-01", i)), n: xs.length, couverts: xs.reduce((t, r) => t + r.covers, 0) };
  });
  const moins = /(?<= )(?:moins|pire)(?= |$)/.test(d.texte);
  const tries = [...jours].sort((a, b) => (moins ? a.n - b.n : b.n - a.n));
  const tete = tries.filter((j) => j.n === tries[0]!.n).map((j) => j.nom);
  return blocChiffres("reservations", d, p, {
    titre: "Réservations par jour de la semaine",
    texte: lues.length
      ? `Le jour avec le ${moins ? "moins" : "plus"} de réservations : ${tete.join(", ")} (${pluriel(tries[0]!.n, "réservation")}), sur ${pluriel(lues.length, "réservation")} ${accord(lues.length, "notée")} dans ALTAIR.${moins && !tries[0]!.n ? " Un jour à zéro peut être un jour de fermeture." : ""}`
      : "Aucune réservation enregistrée dans ALTAIR sur cette période : je ne peux pas classer les jours.",
    chiffres: [],
    certitude: lues.length ? "partielle" : "absente",
    sources: ["Réservations enregistrées dans ALTAIR"],
    ...(lues.length
      ? {
          tableau: {
            colonnes: ["Jour", "Réservations", "Couverts"],
            nombres: [1, 2],
            lignes: jours.map((j) => [majuscule(j.nom), String(j.n), String(j.couverts)]),
          },
        }
      : {}),
  });
}
/** Les mots qui nomment l'origine notée sur une réservation. */
const ORIGINES: readonly (readonly [RegExp, string])[] = [
  [/(?<= |^)(?:the ?fork|la ?fourchette)(?= |$)/, "thefork"],
  [/(?<= |^)open ?table(?= |$)/, "opentable"],
  [/(?<= |^)digichef(?= |$)/, "digichef"],
  [/(?<= |^)(?:par|via|sur|depuis|avec|de) google(?= |$)/, "google"],
  [/(?<= |^)(?:par|au) telephone(?= |$)/, "telephone"],
  [/(?<= |^)(?:par|via|sur|depuis) (?:le |mon |notre )?site(?: internet| web)?(?= |$)/, "site"],
];
const origineDite = (texte: string) => ORIGINES.find(([mot]) => mot.test(texte))?.[1] ?? null;

/** « D'où viennent mes réservations ? », « combien par TheFork ? » : l'origine notée sur chacune. */
async function reservationsParOrigine(d: Demande, origine: string | null) {
  const lue = d.periode ?? { ...lirePeriode("ce mois ci", d.today)!, parDefaut: true };
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  const R = schema.reservations;
  const lues = await db
    .select({ source: R.source, covers: R.covers })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, [...COUNTED_STATUSES]),
      ),
    );
  const groupes = [...new Set(lues.map((r) => r.source))]
    .map((s) => {
      const xs = lues.filter((r) => r.source === s);
      return { code: s, nom: sourceLabel(s), n: xs.length, couverts: xs.reduce((t, r) => t + r.covers, 0) };
    })
    .sort((a, b) => b.n - a.n);
  const voulu = groupes.find((g) => g.code === origine);
  const total = pluriel(lues.length, "réservation");
  return blocChiffres("reservations", d, p, {
    titre: "Origine des réservations",
    texte: !lues.length
      ? "Aucune réservation enregistrée dans ALTAIR sur cette période."
      : origine
        ? `${sourceLabel(origine)} : ${pluriel(voulu?.n ?? 0, "réservation")}${voulu ? ` pour ${pluriel(voulu.couverts, "couvert")}` : ""}, sur ${total}.`
        : `${groupes[0]!.nom} vient en tête : ${pluriel(groupes[0]!.n, "réservation")} sur ${lues.length}.`,
    chiffres: [],
    certitude: "partielle",
    sources: ["Réservations enregistrées dans ALTAIR"],
    ...(lues.length
      ? {
          tableau: {
            colonnes: ["Origine", "Réservations", "Couverts"],
            nombres: [1, 2],
            lignes: groupes.map((g) => [g.nom, String(g.n), String(g.couverts)]),
          },
        }
      : {}),
    aSavoir: [
      "C'est l'origine notée sur la réservation. Sans choix à la saisie, ALTAIR note « Téléphone ».",
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/reservations-google", "Voir les réservations")],
  });
}

/** Ce que la question cherche : un nom, les annulations, les tables non venues ou les groupes, et sur quels jours. */
function reservationsVisees(d: Demande) {
  // « La réservation de Dupont » : son nom est cherché, sur les 90 jours à venir si aucun jour n'est dit.
  const cherche = nomReserve(d.texte);
  // « Combien de personnes ont annulé ? » : les réservations annulées, que le compte habituel laisse de côté.
  const annulees = /(?<= |^)annul\w*(?= |$)/.test(d.texte);
  // « Combien de no-shows » : les tables réservées qui ne sont pas venues, depuis le début du mois.
  const absents = /(?<= |^)(?:no shows?|pas (?:venue?s?|presentee?s?|honoree?s?))(?= |$)/.test(d.texte);
  // « Des groupes cette semaine ? » : les grandes tables seulement.
  const grande = /(?<= |^)(?:groupes?|(?<!plus )grandes? tables?)(?= |$)/.test(d.texte);
  const dePlus = (
    grande
      ? /(?<= |^)(?:plus de|a partir de|au moins) (\d{1,3})(?= |$)/
      : /(?<= |^)(?:plus de|a partir de|au moins) (\d{1,3}) (?:personnes?|couverts?|clients?)(?= |$)/
  ).exec(d.texte);
  const groupes = grande || !!dePlus;
  const mini = dePlus ? parseInt(dePlus[1]!, 10) + (dePlus[0].startsWith("plus") ? 1 : 0) : GRANDE_TABLE;
  const lue = d.periode
    ? d.periode
    : cherche || groupes
      ? lirePeriode("90 prochains jours", d.today, true)!
      : annulees || absents
        ? { ...lirePeriode("ce mois ci", d.today)!, parDefaut: true }
        : periodeDe(d, "reservations");
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  return { cherche, annulees, absents, groupes, mini, lue, p };
}

type Visees = ReturnType<typeof reservationsVisees>;

const reservationsComptees = ({ absents, annulees }: Visees, n: number) =>
  pluriel(
    n,
    absents ? "table réservée non venue" : annulees ? "réservation annulée" : "réservation",
    absents ? "tables réservées non venues" : annulees ? "réservations annulées" : "réservations",
  );

/** La phrase quand aucune réservation ne correspond. */
function aucuneReservation(
  { cherche, absents, annulees, groupes, mini, lue }: Visees,
  x: { exact?: string | null; service: string | null; sur: number; enPlus: string; repere: string },
) {
  return cherche
    ? `Aucune réservation au nom de « ${majuscule(cherche)} » ${lue.dit === "les 90 prochains jours" ? "dans les 90 jours à venir" : "sur cette période"}.`
    : absents
      ? "Aucune table notée « non venue » sur cette période."
      : annulees
        ? "Aucune réservation notée annulée sur cette période."
        : x.exact
          ? `Aucune réservation pour ${x.exact} sur cette période, sur ${pluriel(x.sur, "réservation")}.`
          : groupes
            ? `Aucune table de ${mini} couverts ou plus réservée sur cette période, sur ${pluriel(x.sur, "réservation")}.${x.enPlus}`
            : `Aucune réservation enregistrée dans ALTAIR${x.service ? ` le ${x.service}` : ""} sur cette période.${x.enPlus}${x.repere}`;
}

/** Les groupes du Club, dits à part. */
function groupesDuClub(club: { people: number; day: string; time: string }[], enPlus: boolean) {
  return club.length
    ? ` ${enPlus ? "En plus, " : "Mais "}${pluriel(club.length, "groupe")} du Club : ${pluriel(
        club.reduce((n, g) => n + g.people, 0),
        "personne",
      )}${club.length === 1 ? `, le ${frDate(club[0]!.day)} à ${club[0]!.time}` : ""}.`
    : "";
}

/** Les groupes du Club attendus sur ces jours. */
async function clubAttendu(d: Demande, { groupes, mini, p }: Visees, service: string | null) {
  if (p.entiere.to < d.today) return [];
  return (
    await expectedGroups(
      d.ctx,
      lus(d).map((s) => s.id),
      p.entiere.from,
      p.entiere.to,
    )
  ).filter((g) => (!service || g.time < "17:00" === (service === "midi")) && (!groupes || g.people >= mini));
}

/** Midi ou soir, quand la question le dit. */
const serviceVoulu = (texte: string) => serviceDemande(texte) ?? (momentDemande(texte) === "soir" ? "soir" : null);

const LA_PLUS_GROSSE = /(?<= |^)(?:plus (?:gros(?:se)?s?|grande?s?)|combien .* au plus)(?= |$)/;
/** « La première arrive à quelle heure ? », « la plus grosse table » : cette réservation d'abord. */
type Arrivee = { day: string; time: string; covers: number };
const enTete = (texte: string, xs: readonly Arrivee[]) => {
  const r = xs[0]!,
    derniere = xs.at(-1)!;
  const dite = `${frDate(r.day)} à ${r.time.slice(0, 5)}`;
  if (/(?<= |^)premiere reservation(?= |$)/.test(texte))
    return `La première arrive le ${dite}, pour ${pluriel(r.covers, "couvert")}. `;
  if (derniere.day === r.day && /(?<= |^)derniere reservation(?= |$)/.test(texte))
    return `La dernière arrive le ${frDate(derniere.day)} à ${derniere.time.slice(0, 5)}, pour ${pluriel(derniere.covers, "couvert")}. `;
  return LA_PLUS_GROSSE.test(texte) ? `La plus grosse : ${pluriel(r.covers, "couvert")}, le ${dite}. ` : "";
};

/** « Il reste des tables ce soir ? », « on est complet ? » : la question porte sur les places, et non sur les réservations. */
const PLACES_LIBRES =
  /(?<= |^)(?:libres?|disponibles?|complets?|de la place|reste (?:\w+ ){0,3}(?:places?|tables?))(?= |$)/;
/** Les places dessinées dans le plan de salle, face aux couverts réservés. */
async function placesDites(d: Demande, couverts: number, service: string | null) {
  const F = schema.floorItems;
  const tables = await db
    .select({ seats: F.seats })
    .from(F)
    .where(
      and(
        eq(F.organizationId, d.ctx.organizationId),
        inArray(
          F.establishmentId,
          lus(d).map((s) => s.id),
        ),
        eq(F.kind, "table"),
        isNull(F.archivedAt),
      ),
    );
  const places = tables.reduce((n, t) => n + (t.seats ?? 0), 0);
  if (!places)
    return "Je ne sais pas combien de places il reste : ALTAIR ne connaît pas le nombre de vos tables. Comparez vous-même avec ce qui est réservé. ";
  const quand = service ? `le ${service}` : "dans la journée";
  return couverts >= places
    ? `Vos tables ont ${pluriel(places, "place")} et ${pluriel(couverts, "couvert")} sont réservés ${quand} : il n'en reste que si des tables servent deux fois. `
    : `Environ ${pluriel(places - couverts, "place")} libres sur ${places}, si chaque table sert une seule fois et sans les clients qui viennent sans réserver. `;
}

/** Une phrase sur les places d'un jour à venir, quand la question la demande. */
async function placesLibres(
  d: Demande,
  { cherche, absents, annulees, groupes, p }: Visees,
  exact: boolean,
  couverts: number,
  service: string | null,
) {
  if (cherche || absents || annulees || groupes || exact) return "";
  if (p.entiere.from !== p.entiere.to || p.entiere.to < d.today) return "";
  return PLACES_LIBRES.test(`${d.texte} ${d.ecrit}`) ? placesDites(d, couverts, service) : "";
}

export const reservations: Reponseur = async (d) => {
  // `reservations` est lue ici directement : le droit et l'établissement sont contrôlés avant.
  assertPermission(d.ctx, "reservations.view");
  await Promise.all(lus(d).map((s) => requireEstablishment(d.ctx, s.id)));
  if (JOUR_DES_RESERVATIONS.test(d.texte)) return reservationsParJour(d);
  const origine = origineDite(d.texte);
  if (origine || /(?<= |^)provenance(?= |$)/.test(d.texte)) return reservationsParOrigine(d, origine);
  const vise = reservationsVisees(d);
  const { cherche, annulees, absents, groupes, mini, p } = vise;
  // « La plus grosse réservation » : les plus grandes tables d'abord.
  const grosse = LA_PLUS_GROSSE.test(d.texte);
  const R = schema.reservations;
  const lues = await db
    .select({ est: R.establishmentId, day: R.day, time: R.time, covers: R.covers, name: R.name, status: R.status })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, absents ? ["no_show"] : annulees ? ["annulee"] : [...COUNTED_STATUSES]),
      ),
    )
    .orderBy(R.day, R.time);
  const duNom = (r: { name: string }) => cherche!.split(" ").every((w) => normaliser(r.name).includes(w));
  // « Qui a réservé pour 6 ? » : les tables de ce nombre exact.
  const exact =
    groupes || cherche
      ? null
      : /(?<= |^)(?:pour|de|a) (\d{1,2})(?: (?:personnes?|couverts?|clients?))?$/.exec(d.texte)?.[1];
  const duGroupe = groupes
    ? lues.filter((r) => r.covers >= mini)
    : exact
      ? lues.filter((r) => r.covers === parseInt(exact, 10))
      : lues;
  const toutes = cherche ? duGroupe.filter(duNom) : duGroupe;
  const service = serviceVoulu(d.texte);
  const xs = (service ? toutes.filter((r) => r.time.slice(0, 5) < "17:00" === (service === "midi")) : [...toutes]).sort(
    (a, b) => (grosse ? b.covers - a.covers : 0),
  );
  const couverts = xs.reduce((n, r) => n + r.covers, 0),
    attente = xs.filter((r) => r.status === "en_attente").length;
  const nom = new Map(d.sites.map((s) => [s.id, s.name]));
  const unJourAVenir = p.entiere.from === p.entiere.to && p.entiere.to >= d.today;
  const simple = !cherche && !absents && !annulees && !groupes && !service;
  const repere =
    unJourAVenir && simple && /^(?!.*reserv).*(?<= |^)(?:couverts?|clients?)(?= |$)/.test(d.texte)
      ? await couvertsHabituels(d, p.entiere.to)
      : "";
  // Les groupes du Club ne sont pas des réservations : dits à part, avec leur heure s'il n'y en a qu'un (C04-322).
  const club = cherche || absents || annulees || exact ? [] : await clubAttendu(d, vise, service);
  const enPlus = groupesDuClub(club, xs.length > 0);
  const libres = await placesLibres(d, vise, !!exact, couverts, service);
  return blocChiffres("reservations", d, p, {
    ...(annulees && !absents ? { titre: "Réservations annulées" } : {}),
    ...(groupes ? { titre: `Tables de ${mini} couverts et plus` } : {}),
    ...(exact ? { titre: `Tables de ${pluriel(parseInt(exact, 10), "couvert")}` } : {}),
    ...(cherche ? { titre: `Réservation au nom de « ${majuscule(cherche)} »` } : {}),
    texte: xs.length
      ? `${libres}${enTete(d.texte, xs)}${reservationsComptees(vise, xs.length)}${service ? ` le ${service}` : ""} pour ${pluriel(couverts, "couvert")}${attente ? `, dont ${attente} à confirmer` : ""}.${enPlus}${repere}`
      : libres + aucuneReservation(vise, { exact, service, sur: lues.length, enPlus, repere }),
    chiffres: [],
    certitude: xs.length && !(repere + libres) ? "sure" : "partielle",
    sources: [
      "Réservations enregistrées dans ALTAIR",
      ...(club.length ? ["Groupes du Club"] : []),
      ...(repere ? ["Couverts lus dans vos ventes"] : []),
    ],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Jour", "Heure", "Couverts", "Nom", "État"],
            nombres: [2],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((r) => [
                lus(d).length > 1 ? `${frDate(r.day)}, ${nom.get(r.est)}` : frDate(r.day),
                r.time.slice(0, 5),
                String(r.covers),
                r.name,
                statusLabel(r.status),
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres réservations.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Une réservation prise par téléphone ou sur un autre site n'est comptée que si elle est notée dans ALTAIR.",
      ...(service ? ["Midi : avant 17 h. Soir : à partir de 17 h."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/reservations-google", "Voir les réservations")],
  });
};
