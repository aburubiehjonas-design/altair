import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { formatEUR, Money, NOT_PROVIDED, UNCLASSIFIED, toDecimal, D, type Figure } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { nomJour, lirePeriode, rangJour, nbJours, JOURS_FR } from "@/lib/ialtair/periode";
import { demandeRecord, demandeParDate, deuxJours, joursPresents, canalDemande } from "@/lib/ialtair/precision";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { type Bloc, evolution, minuscule, valeur } from "@/lib/ialtair/reponse";
import { salesGrouped } from "@/lib/services/finance/sales";
import { moinsVendus } from "@/lib/services/steering/ialtair-produits";
import {
  type Demande,
  periodeDe,
  periodeVecue,
  ventesCoupees,
  blocChiffres,
  lienPeriode,
  pct1,
  type Reponseur,
  nombreFr,
} from "@/lib/services/steering/ialtair-commun";
import { caHabituel, sortesComparees, ventes } from "@/lib/services/steering/ialtair-ventes";
import { nomMois, frDate, metriques } from "@/lib/services/steering/ialtair-finance-commun";
import { joursTypes } from "@/lib/services/steering/ialtair-resultat";

/** « Les ventes de décembre jour par jour » : une ligne par date de vente. */
async function ventesParDate(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "ventes_detail");
  const v = await ventes(d, p.period);
  const jours = [...v.parJour].sort(([a], [b]) => a.localeCompare(b));
  const tri = [...jours].sort(([, a], [, b]) => b.compare(a));
  const dit = ([j, m]: (typeof jours)[number]) => `le ${nomJour(j)} ${frDate(j)} (${formatEUR(m)} HT)`;
  const bouts = tri.length > 1 ? ` Le meilleur : ${dit(tri[0]!)}. Le plus faible : ${dit(tri.at(-1)!)}.` : "";
  return blocChiffres("ventes_detail", d, p, {
    titre: "Ventes jour par jour",
    texte: jours.length
      ? `${jours.length > 1 ? `${jours.length} jours` : "1 jour"} de vente, ${valeur(v.ca)} HT en tout.${bouts}`
      : "Aucune vente sur cette période.",
    chiffres: [],
    certitude: jours.length ? "sure" : "absente",
    sources: v.ca.sources,
    ...(jours.length
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT"],
            nombres: [1],
            lignes: jours
              .slice(0, 62)
              .map(([j, m]) => [`${nomJour(j)} ${j.split("-").reverse().join("/")}`, formatEUR(m)]),
            ...(jours.length > 62 ? { reste: `${jours.length - 62} autres jours.` } : {}),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel est mon meilleur mois ? » : chaque mois de l'année demandée, le mois en cours à part car il n'est pas fini. */
async function ventesParMois(d: Demande): Promise<Bloc> {
  // « Du 1er juin au 30 novembre » : ces mois-là, s'ils sont entiers et qu'il y en a au moins deux.
  const lue = d.periode?.period;
  const plusieurs =
    !!lue &&
    lue.from.endsWith("-01") &&
    lue.from.slice(0, 7) !== lue.to.slice(0, 7) &&
    (addDaysIso(lue.to, 1).endsWith("-01") || lue.to.slice(0, 7) === d.today.slice(0, 7));
  const dite =
    d.periode && (d.periode.nature === "annee" || plusieurs) ? d.periode : lirePeriode("cette annee", d.today)!;
  // En janvier et en février, l'année en cours n'a pas deux mois finis : les douze derniers mois répondent (C19-354).
  const debutAnnee = dite.period.from === `${d.today.slice(0, 4)}-01-01` && d.today.slice(5, 7) < "03";
  const annee = debutAnnee ? lirePeriode("12 derniers mois", d.today)! : dite;
  const v = await ventes(d, annee.period);
  const par = new Map<string, Money[]>();
  for (const [j, m] of v.parJour) par.set(j.slice(0, 7), [...(par.get(j.slice(0, 7)) ?? []), m]);
  const enCours = d.today.slice(0, 7);
  const mois = [...par].map(([m, xs]) => ({ m, total: Money.sum(xs) })).sort((a, b) => a.m.localeCompare(b.m));
  const nom = (m: string) => nomMois(`${m}-01`);
  // Caisse reliée en cours de mois : ce mois-là n'a que quelques jours, il n'est pas « le plus faible » (C19-107).
  const premierJour = [...v.parJour.keys()].sort()[0];
  const debut =
    premierJour && Number(premierJour.slice(8)) > 7
      ? (await ventes(d, { from: addDaysIso(premierJour, -60), to: addDaysIso(premierJour, -1) })).jours
        ? null
        : premierJour
      : null;
  // « Le CA moyen par mois » : la moyenne des mois terminés est la réponse, le classement vient après.
  const complets = mois.filter(
    (x) => x.m !== enCours && x.m !== debut?.slice(0, 7) && !ventesCoupees(d, monthOf(`${x.m}-01`).to),
  );
  const moyenne =
    /moyen|mensuel/.test(d.texte) && complets.length > 1
      ? `${formatEUR(
          Money.sum(complets.map((x) => x.total))
            .div(complets.length)
            .round(),
        )} HT en moyenne par mois, sur ${complets.length} mois terminés. `
      : "";
  const finis = [...complets].sort((a, b) => b.total.compare(a.total));
  const premier = finis[0],
    dernier = finis.at(-1);
  // « Le mois de janvier est mauvais d'habitude ? » : sa place parmi les mois finis, avant le classement.
  const cite =
    /(?<= |^)(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/.exec(
      d.texte,
    )?.[1];
  const place = cite && !plusieurs ? finis.findIndex((x) => normaliser(nom(x.m)).startsWith(cite)) : -1;
  const lePlace =
    place >= 0
      ? `${majuscule(nom(finis[place]!.m))} est votre mois n° ${place + 1} sur ${finis.length}, avec ${formatEUR(finis[place]!.total)} HT. `
      : "";
  const ecart =
    premier && dernier && /(?<= |^)(?:ecart|difference)(?= |$)/.test(d.texte)
      ? `${formatEUR(premier.total.sub(dernier.total))} HT d'écart entre les deux. `
      : "";
  // « Quel mois sera le plus dur l'an prochain ? » : une habitude, dite comme telle.
  const futur = /(?<= |^)(?:sera|seront|prochaine?|marchera|fera|va etre)(?= |$)/.test(d.texte);
  const sur = debutAnnee ? "Cette année n'a pas encore deux mois terminés, voici les douze derniers mois. " : "";
  const aPrevoir = futur
    ? "Je ne prévois pas toute une année mois par mois. Voici ce qu'ont donné vos derniers mois. "
    : "";
  return blocChiffres("ventes_detail", d, annee, {
    titre: "Ventes par mois",
    texte:
      premier && dernier && finis.length > 1
        ? `${aPrevoir}${sur}${lePlace}${moyenne}${ecart}Votre meilleur mois est ${nom(premier.m)} (${formatEUR(premier.total)} HT), le plus faible ${nom(dernier.m)} (${formatEUR(dernier.total)} HT).`
        : "Il n'y a pas assez de mois terminés pour les comparer.",
    chiffres: [],
    certitude: finis.length > 1 ? (futur ? "partielle" : "sure") : "absente",
    sources: v.ca.sources,
    ...(mois.length
      ? {
          tableau: {
            colonnes: ["Mois", "CA HT"],
            nombres: [1],
            lignes: mois.map((x) => [`${nom(x.m)}${x.m === enCours ? " (en cours)" : ""}`, formatEUR(x.total)]),
          },
        }
      : {}),
    aSavoir: [
      ...(par.has(enCours) ? ["Le mois en cours n'est pas fini : il n'est pas classé."] : []),
      ...(debut && debut.slice(0, 7) !== enCours
        ? [`Vos ventes commencent le ${frDate(debut)} : ce premier mois incomplet n'est pas classé.`]
        : []),
    ],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", annee)],
  });
}

/** « Ma meilleure journée de l'année » : les dates de vente classées. */
async function record(d: Demande): Promise<Bloc> {
  const lue = d.periode ?? lirePeriode("cette annee", d.today)!;
  const vecue = periodeVecue(d, lue);
  const p = vecue?.periode ?? lue;
  const v = await ventes(d, p.period);
  const pire = /(?<= |^)(?:pire|faible|basse?|mauvaise?|moins bonne?)(?= |$)/.test(d.texte);
  const jours = [...v.parJour].sort(
    (a, b) => (pire ? a[1].compare(b[1]) : b[1].compare(a[1])) || a[0].localeCompare(b[0]),
  );
  const jour = (j: string) => `${nomJour(j)} ${frDate(j)}`;
  return blocChiffres("ventes_detail", d, p, {
    titre: pire ? "Journées les plus faibles" : "Meilleures journées",
    ...(vecue ? { repond: vecue.repond } : {}),
    texte: jours[0]
      ? `${vecue ? `${vecue.phrase} ` : ""}Votre ${pire ? "journée la plus faible" : "meilleure journée"} : ${jour(jours[0][0])}, ${formatEUR(jours[0][1])} HT.`
      : "Aucune vente sur cette période.",
    chiffres: [],
    certitude: jours.length ? "sure" : "absente",
    sources: v.ca.sources,
    ...(jours.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "CA HT"],
            nombres: [1],
            lignes: jours.slice(0, 5).map(([j, m]) => [jour(j), formatEUR(m)]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel est le meilleur créneau du samedi ? » : les 8 derniers samedis, et non le dernier seul. */
async function servicesDuJour(d: Demande, { dit, rang }: { dit: string; rang: number }): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) >= 28 ? d.periode : lirePeriode("8 dernieres semaines", d.today)!;
  const nom = /heure|pointe/.test(d.texte) ? "heure" : "service";
  const v = await ventes(d, p.period);
  const dates = [...v.parJour.keys()].filter((j) => rangJour(j) === rang);
  const lus = await Promise.all(dates.map((j) => metriques(d, { from: j, to: j })));
  const par = new Map<string, Money>();
  for (const m of lus)
    for (const r of (nom === "heure" ? m.byHour : m.byService).rows)
      if (r.ht.value !== null) par.set(r.label, (par.get(r.label) ?? Money.zero()).add(Money.of(r.ht.value)));
  const total = Money.sum([...par.values()]);
  const connus = [...par].filter(([l]) => l !== NOT_PROVIDED && l !== UNCLASSIFIED);
  const creux = /(?<= |^)(?:creu(?:x|se)s?|calmes?|faibles?|pires?|moins)(?= |$)/.test(d.texte);
  const rangees = connus
    .filter(([, m]) => m.amount.gt(0))
    .sort((a, b) => (creux ? a[1].compare(b[1]) : b[1].compare(a[1])));
  const tete = rangees[0];
  const complet =
    !total.isZero() &&
    Money.sum(connus.map(([, m]) => m))
      .amount.div(total.amount)
      .gte("0.9");
  const moyenne = (m: Money) => formatEUR(m.div(dates.length).round());
  // « Le samedi soir, je fais combien ? » : le soir d'abord.
  const nomme = /(?<= |^)(midi|soir)s?$/.exec(d.texte)?.[1];
  const ceService = nomme && connus.find(([l]) => normaliser(l) === nomme);
  const enTete = ceService
    ? `${majuscule(dit)} ${nomme} : ${complet ? "" : "au moins "}${moyenne(ceService[1])} HT en moyenne. `
    : "";
  return blocChiffres("ventes_detail", d, p, {
    titre: `Ventes par ${nom} ${dit}`,
    texte: tete
      ? `${enTete}${complet ? "Le" : "Parmi les ventes dont ce détail est connu, le"} plus ${creux ? "faible" : "fort"} ${dit} est « ${tete[0]} » : ${moyenne(tete[1])} HT en moyenne, sur ${pluriel(dates.length, "jour")}.`
      : `Vos ventes importées ne donnent pas le détail par ${nom} ${dit}.`,
    chiffres: [],
    certitude: tete ? (complet ? "sure" : "partielle") : "absente",
    sources: v.ca.sources,
    ...(rangees.length
      ? {
          tableau: {
            colonnes: [nom === "heure" ? "Heure" : "Service", "CA HT moyen", "Part"],
            nombres: [1, 2],
            lignes: [...par]
              .sort((a, b) => b[1].compare(a[1]))
              .slice(0, 12)
              .map(([l, m]) => [l, moyenne(m), pct1(m.amount.div(total.amount).times(100))]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Combien de jours ouverts ? », « combien de lundis fermés ? » : les jours avec ou sans ventes. */
async function joursDeVente(d: Demande) {
  const p = periodeDe(d, "ca");
  const v = await ventes(d, p.period);
  // « Combien de lundis fermés ? » : les jours finis sans aucune vente, ce jour-là seulement s'il est dit (C15-990).
  if (/(?<= |^)fermee?s?(?= |$)/.test(d.texte) && v.parJour.size) {
    const jour = /(?<= |^)combien de (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/.exec(d.ecrit)?.[1];
    const jours = Array.from({ length: nbJours(p.period) }, (_, i) => addDaysIso(p.period.from, i)).filter(
      (j) => j < d.today && (!jour || nomJour(j) === jour),
    );
    const vides = jours.filter((j) => !v.parJour.has(j));
    const nom = jour ?? "jour";
    return blocChiffres("ventes_detail", d, p, {
      titre: `${majuscule(nom)}s sans vente`,
      texte: vides.length
        ? `${pluriel(vides.length, nom)} sans aucune vente, sur ${pluriel(jours.length, nom)}.`
        : `Aucun ${nom} sans vente, sur ${pluriel(jours.length, nom)}.`,
      chiffres: [],
      certitude: "partielle",
      sources: v.ca.sources,
      ...(vides.length
        ? { points: [`Dates : ${vides.slice(0, 12).map(frDate).join(", ")}${vides.length > 12 ? "…" : ""}.`] }
        : {}),
      aSavoir: ["Un jour sans vente est compté comme fermé. Une caisse qui n'a rien transmis ce jour-là compte aussi."],
      liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
    });
  }
  return blocChiffres("ventes_detail", d, p, {
    titre: "Jours avec des ventes",
    texte: v.parJour.size
      ? `${pluriel(v.parJour.size, "jour")} avec des ventes, sur ${pluriel(nbJours(p.period), "jour")}.`
      : "Aucune vente n'est connue sur cette période.",
    chiffres: [],
    certitude: v.parJour.size ? "sure" : "absente",
    sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"],
    aSavoir: ["Un jour ouvert sans vente importée n'est pas compté."],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

type JourType = { nom: string; moyenne: Money | null };
type Types = Awaited<ReturnType<typeof joursTypes>>;

/** « Le lundi vaut-il le coup d'ouvrir ? » : ses ventes, puis ce qui reste après les marchandises et l'équipe. */
function leJour(texte: string, nomme: string, connus: JourType[], types: Types | null) {
  const dit = connus.findIndex((s) => s.nom === nomme);
  if (dit < 0) return `Aucune vente le ${nomme} sur ces semaines : je ne peux pas juger ce jour.`;
  const jour = types?.jours.find((x) => x.nom === nomme) ?? null;
  return `${/ pris en exemple$/.test(texte) ? "Je prends un jour proche, pour comparer. " : ""}Le ${nomme}, vous faites ${formatEUR(connus[dit]!.moyenne!)} HT en moyenne : c'est votre jour n° ${dit + 1} sur ${connus.length}.${
    !jour
      ? ""
      : /(?<= |^)avant le cout de l equipe(?= |$)/.test(texte)
        ? ` Sans compter l'équipe (${formatEUR(jour.equipe)}), il reste ${formatEUR(jour.reste.add(jour.equipe))} après les marchandises (${formatEUR(jour.marchandises)}).${types!.incomplet ? " Attention : des achats manquent sans doute, le vrai reste est plus bas." : ""}`
        : jour.reste.isNegative()
          ? ` Les marchandises (${formatEUR(jour.marchandises)}) et l'équipe (${formatEUR(jour.equipe)}) coûtent ${formatEUR(jour.reste.negate())} de plus que les ventes : ce jour vous fait perdre de l'argent.`
          : ` Une fois payées les marchandises (${formatEUR(jour.marchandises)}) et l'équipe (${formatEUR(jour.equipe)}), il reste ${formatEUR(jour.reste)} pour le loyer et les autres charges, que vous payez même fermé.${types!.incomplet ? " Attention : des achats manquent sans doute, le vrai reste est plus bas." : ""}`
  }`;
}

/** « Quel est mon meilleur jour ? » : la moyenne de chaque jour de la semaine, sur huit semaines entières. */
async function jourParJour(d: Demande) {
  const texte = d.texte.replace(/(?:jours?|par jour) (?:de |dans )?(?:la )?semaine(?= |$)/g, "jour");
  // « Le lundi vaut-il le coup d'ouvrir ? » : tous les lundis, et non celui de cette semaine.
  const ouvrir = /(?<= |^)(?:ouvr\w+|ferm\w+)(?= |$)/.test(d.texte);
  const nomme = ouvrir ? JOURS_FR.find((j) => new RegExp(`(?<= |^)${j}s?(?= |$)`).test(d.texte)) : undefined;
  const p =
    (nomme || deuxJours(d.texte) ? null : lirePeriode(texte, d.today)) ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const sommes = JOURS_FR.map((nom, i) => {
    const xs = [...v.parJour].filter(([j]) => rangJour(j) === i).map(([, m]) => m);
    return { nom, n: xs.length, moyenne: xs.length ? Money.sum(xs).div(xs.length).round() : null };
  });
  const connus = sommes.filter((s) => s.moyenne).sort((a, b) => b.moyenne!.compare(a.moyenne!));
  const dit = nomme ? connus.findIndex((s) => s.nom === nomme) : -1;
  const types = nomme && dit >= 0 ? await joursTypes(d, p) : null;
  const jour = types?.jours.find((x) => x.nom === nomme) ?? null;
  const premier = connus[0],
    dernier = connus.at(-1);
  // « Le samedi mieux que le vendredi ? » : ces deux jours-là, le plus fort d'abord.
  const cites = deuxJours(d.texte)
    ? connus.filter((s) => new RegExp(`(?<= |^)${s.nom}s?(?= |$)`).test(d.texte)).slice(0, 2)
    : [];
  return blocChiffres("ventes_detail", d, p, {
    titre: "Ventes par jour de la semaine",
    texte:
      cites.length === 2
        ? `Le ${cites[0]!.nom} fait mieux : ${formatEUR(cites[0]!.moyenne!)} HT en moyenne, contre ${formatEUR(cites[1]!.moyenne!)} HT le ${cites[1]!.nom}.`
        : nomme
          ? leJour(d.texte, nomme, connus, types)
          : premier && dernier && connus.length > 1
            ? `Votre meilleur jour est le ${premier.nom} (${formatEUR(premier.moyenne!)} HT en moyenne), le plus calme le ${dernier.nom} (${formatEUR(dernier.moyenne!)} HT).`
            : "Il n'y a pas assez de jours de vente pour comparer les jours de la semaine.",
    chiffres: [],
    certitude: nomme && dit < 0 ? "absente" : connus.length > 1 ? (ouvrir ? "partielle" : "sure") : "absente",
    sources: jour ? types!.sources : v.ca.sources,
    ...(ouvrir
      ? {
          aSavoir: [
            ...(jour ? types!.ecartes : []),
            jour
              ? "Un salarié payé au mois reste payé si vous fermez : son coût ne disparaît que si ses heures sont déplacées."
              : "Ce sont les ventes, pas le bénéfice. Fermer un jour enlève ses achats et ses heures, mais pas le loyer ni les charges fixes.",
          ],
        }
      : {}),
    tableau: {
      colonnes: ["Jour", "CA HT moyen", "Jours comptés"],
      nombres: [1, 2],
      lignes: sommes.map((s) => [majuscule(s.nom), s.moyenne ? formatEUR(s.moyenne) : "Aucune vente", String(s.n)]),
    },
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** Le détail demandé : par heure, canal, catégorie, famille, sinon par service. */
function detailDemande(texte: string, m: Awaited<ReturnType<typeof metriques>>) {
  return /heure|pointe/.test(texte)
    ? { b: m.byHour, nom: "heure" }
    : /canal|canaux|emporter|sur place|livraison|uber|deliveroo/.test(texte)
      ? { b: m.byChannel, nom: "canal" }
      : /categorie/.test(texte)
        ? { b: m.byCategory, nom: "catégorie" }
        : /famille/.test(texte)
          ? { b: m.byFamily, nom: "famille" }
          : { b: m.byService, nom: "service" };
}

type Ligne = { label: string; ht: Figure };

/** « Le midi rapporte plus que le soir ? » : lequel, de combien, et lequel progresse. */
async function midiFaceAuSoir(d: Demande, deux: { midi: Ligne; soir: Ligne }) {
  const plusDuMidi = Money.of(deux.midi.ht.value!).sub(Money.of(deux.soir.ht.value!)).round();
  const ecartDesDeux = plusDuMidi.isZero()
    ? ""
    : plusDuMidi.isNegative()
      ? ` Le soir fait ${formatEUR(plusDuMidi.negate())} de plus.`
      : ` Le midi fait ${formatEUR(plusDuMidi)} de plus.`;
  // « Lequel progresse ? » : chaque service face à la période comparée, si elle est aussi bien connue.
  const autre = d.contre ? (await metriques(d, d.contre.period)).byService : null;
  const avant = autre?.rows.filter((r) => r.ht.value !== null) ?? [];
  const face = (nom: "midi" | "soir") => {
    const x = avant.find((r) => normaliser(r.label) === nom);
    return x && !Money.of(x.ht.value!).isZero() ? evolution(deux[nom].ht, x.ht, minuscule(d.contre!.dit)) : null;
  };
  const evolutions = autre ? (["midi", "soir"] as const).flatMap((n) => (face(n) ? [`le ${n}, ${face(n)}`] : [])) : [];
  const evolue = evolutions.length
    ? ` Évolution : ${evolutions.join(" ; ")}.`
    : autre
      ? ` Je ne connais pas ces services pour ${minuscule(d.contre!.dit)}.`
      : "";
  return `${ecartDesDeux}${evolue}`;
}

/** « Mes heures creuses » : la plus faible, et non la plus forte. */
function extremeDuDetail<T extends { ht: Figure }>(texte: string, nom: string, connues: T[]) {
  const creux =
    (nom === "heure" || nom === "service") &&
    /(?<= |^)(?:creu(?:x|se)s?|calmes?|faibles?|mortes?|vides?|pires?|moins)(?= |$)/.test(texte);
  const classees = [...connues].sort((a, b) => toDecimal(b.ht.value!).comparedTo(toDecimal(a.ht.value!)));
  const tete = creux ? classees.findLast((r) => toDecimal(r.ht.value!).gt(0)) : classees[0];
  const rang = creux ? "faible" : "fort";
  return { tete, rang };
}

export const ventesDetail: Reponseur = async (d) => {
  if (demandeRecord(d.texte)) return record(d);
  if (demandeParDate(d.texte)) return ventesParDate(d);
  const sortes = /(?<= |^)(?:ouvr\w+|ferm\w+)(?= |$)/.test(d.texte) ? null : deuxSortesDeJours(d.texte);
  if (sortes)
    return sortesComparees(
      d,
      sortes,
      /(?<= |^)(?:monde|clients?|clientes?|gens|couverts?)(?= |$)/.test(d.texte) ? "couverts" : "ca",
    );
  if (/(?<= |^)combien de jours (?:\w+ ){0,4}(?:ouverte?s?|fermee?s?|travaille|vendu)(?= |$)/.test(d.texte))
    return joursDeVente(d);
  // « Le meilleur jour de la semaine » parle d'un jour type, pas de la semaine en cours : 8 semaines entières.
  const parJour =
    /(?<!tou)jours?|(?<= |^)(?:ouvr\w+|ferm\w+)(?= |$)/.test(d.texte) && !/(?:hier|aujourd|heure)/.test(d.texte);
  if (parJour || deuxJours(d.texte)) return jourParJour(d);
  if (
    /(?<= |^)(?:(?:quel|meilleur|pire|par|chaque) mois|mensuel(?:le)?|(?:toujours|souvent|d habitude|un mois) (?:\w+ )?(?:calme|creux|faible|mort|bon|fort|charge))(?= |$)/.test(
      d.texte,
    )
  )
    return ventesParMois(d);
  // « On a le plus de monde » est un présent : « a » n'y dit pas le passé.
  const habituels = /heure|pointe|service|midi .*soir|soir .*midi/.test(d.texte)
    ? joursPresents(d.texte.replace(/(?<= |^)(?:on a|y a|j ai|a quelles?)(?= |$)/g, ""))
    : null;
  if (habituels?.rangs.length === 1) return servicesDuJour(d, { dit: habituels.dit, rang: habituels.rangs[0]! });
  // « Combien rapporte un samedi ? », « et le jeudi ? » : ce que fait ce jour, et non le détail par service du dernier.
  const type = joursPresents(
    d.texte.replace(/(?<= |^)une? (?=(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$))/, "le "),
  );
  if (
    type &&
    !/heure|pointe|service|midi|soir|quand|moment|canal|canaux|emporter|sur place|livraison|uber|deliveroo|categorie|famille/.test(
      d.texte,
    )
  )
    return caHabituel(d, type);
  const p = periodeDe(d, "ventes_detail");
  const m = await metriques(d, p.period);
  const choix = detailDemande(d.texte, m);
  const rows = choix.b.rows.filter((r) => r.ht.value !== null);
  // « Non renseigné » n'est pas un service : il ne peut pas être « le plus fort ».
  const connues = rows.filter((r) => r.label !== NOT_PROVIDED && r.label !== UNCLASSIFIED);
  const { tete, rang } = extremeDuDetail(d.texte, choix.nom, connues);
  // Un canal nommé (« à emporter ») reçoit son montant, pas celui du canal le plus fort.
  const canal = choix.nom === "canal" ? canalDemande(d.texte) : null;
  const duCanal = canal ? connues.find((r) => canal.libelle.test(normaliser(r.label))) : undefined;
  // « Le soir par rapport au midi » : les deux montants, et non le plus fort.
  const [midi, soir] = ["midi", "soir"].map((n) => connues.find((r) => normaliser(r.label) === n));
  const deux =
    choix.nom === "service" && /midi/.test(d.texte) && /soir/.test(d.texte) && midi && soir ? { midi, soir } : null;
  const face = deux ? await midiFaceAuSoir(d, deux) : "";
  const couvre = choix.b.coverage.value === null ? new D(0) : toDecimal(choix.b.coverage.value);
  return blocChiffres("ventes_detail", d, p, {
    titre: `Ventes par ${choix.nom}`,
    texte: canal
      ? duCanal
        ? `${duCanal.label} : ${valeur(duCanal.ht)} HT, soit ${valeur(duCanal.sharePct)} du CA.`
        : `Aucune vente « ${canal.dit} » n'est connue sur cette période.`
      : deux
        ? `Midi : ${valeur(deux.midi.ht)} HT. Soir : ${valeur(deux.soir.ht)} HT.${face}${couvre.gte(90) ? "" : " Une partie des ventes n'a pas cette information."}`
        : tete
          ? couvre.gte(90)
            ? `Le plus ${rang} : ${tete.label}, ${valeur(tete.ht)} HT, soit ${valeur(tete.sharePct)} du CA.`
            : `Parmi les ventes dont ce détail est connu, le plus ${rang} est « ${tete.label} » : ${valeur(tete.ht)} HT. Les autres ventes n'ont pas cette information.`
          : `Vos ventes importées ne donnent pas le détail par ${choix.nom}.`,
    chiffres: [],
    certitude: canal && !duCanal ? "absente" : tete ? (couvre.gte(90) ? "sure" : "partielle") : "absente",
    sources: tete ? tete.ht.sources : [],
    ...(rows.length
      ? {
          tableau: {
            colonnes: [choix.nom.charAt(0).toUpperCase() + choix.nom.slice(1), "CA HT", "Part"],
            nombres: [1, 2],
            lignes: rows.slice(0, 12).map((r) => [r.label, valeur(r.ht), valeur(r.sharePct)]),
          },
        }
      : {}),
    aSavoir: choix.b.coverage.warnings.slice(0, 2),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
};

export const meilleuresVentes: Reponseur = async (d) => {
  const p = periodeDe(d, "meilleures_ventes");
  const m = await metriques(d, p.period);
  const moins =
    /le moins|moins vendu|(?:vend|march|part|sort|plai|plais)(?:e|t|ent)? (?:pas|plus(?= |$)(?! vendu)|mal|peu)|flop|pires?/.test(
      d.texte,
    );
  const n = Math.min(20, Math.max(3, Number(/(?:top|flop) (\d+)/.exec(d.texte)?.[1] ?? 5)));
  const enQuantite = !moins && /(?<= |^)(?:quantites?|nombre|unites?|volume)(?= |$)/.test(d.texte);
  // Des ventes sans nom de produit manquent au classement : la part et le restaurant sont dits (CA15-31).
  const nomme = m.topProducts.coverage.value;
  const incomplet = nomme !== null && toDecimal(nomme).lt(90);
  const sansNom = incomplet
    ? (
        await Promise.all(
          d.sites.map(async (s) => {
            const xs = await salesGrouped(d.ctx, [s.id], p.period, "article");
            return xs.length && xs.every((x) => !x.nom) ? [s.name] : [];
          }),
        )
      ).flat()
    : [];
  // La fin de la liste se lit sur tous les produits : la page Ventes n'en garde que les vingt premiers.
  const liste = moins
    ? (await moinsVendus(d, p.period, n)).map((x) => [x.nom, x.quantite, x.ht, x.part])
    : m.topProducts.rows
        // Un café offert n'est pas une meilleure vente, sauf si l'on compte les quantités.
        .filter((r) => r.ht.value !== null && (enQuantite || toDecimal(r.ht.value).gt(0)))
        .sort((a, b) =>
          enQuantite ? toDecimal(b.quantity?.value ?? "0").comparedTo(toDecimal(a.quantity?.value ?? "0")) : 0,
        )
        .slice(0, n)
        .map((r) => [r.label, r.quantity ? valeur(r.quantity) : "—", valeur(r.ht), valeur(r.sharePct)]);
  return blocChiffres("meilleures_ventes", d, p, {
    titre: moins ? "Produits les moins vendus" : "Produits les plus vendus",
    texte: liste.length
      ? `${moins ? "En bas de la liste" : "En tête"} : ${liste[0]![0]}, ${enQuantite ? `${liste[0]![1]} vendus` : `${liste[0]![2]} HT`}.${incomplet ? ` Attention : ${nombreFr(toDecimal("100").minus(nomme))} % des ventes n'ont pas de nom de produit${sansNom.length ? ` (${sansNom.join(", ")})` : ""}.` : ""}`
      : "Aucun produit vendu n'est connu sur cette période.",
    chiffres: [],
    certitude: !liste.length ? "absente" : incomplet ? "partielle" : "sure",
    sources: m.topProducts.rows[0]?.ht.sources ?? [],
    ...(liste.length
      ? { tableau: { colonnes: ["Produit", "Quantité", "CA HT", "Part"], nombres: [1, 2, 3], lignes: liste } }
      : {}),
    aSavoir: [enQuantite ? "Classement par quantité vendue." : "Classement par chiffre d'affaires HT."],
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
};
