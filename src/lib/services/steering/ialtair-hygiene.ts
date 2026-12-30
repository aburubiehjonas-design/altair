/** Réponses d'IA.LTAIR tirées des registres d'hygiène : dernier nettoyage d'un poste, températures relevées. */
import { hasPermission } from "@/lib/auth/permissions";
import { controlesSecurite } from "@/lib/services/steering/ialtair-securite";
import { nombre } from "@/lib/format/nombre";
import { todayParis } from "@/lib/web/scope";
import { toDecimal } from "@/lib/finance";
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso } from "@/lib/reports/period";
import { OIL_POLAR_MAX, OIL_TEMP_MAX, oilConform } from "@/lib/haccp/rules";
import { serviceDay } from "@/lib/haccp/service-time";
import { huileChangee } from "@/lib/ialtair/huile-changee";
import { correspond, motsPropres } from "@/lib/ialtair/precision";
import { lirePeriode, nomJour, periodeTexte } from "@/lib/ialtair/periode";
import type { Bloc } from "@/lib/ialtair/reponse";
import { readingsByEquipment, todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { openSanitaryAlerts } from "@/lib/services/haccp/haccp-alerts";
import { openRecallAlerts } from "@/lib/services/haccp/product-recalls";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listFryers, listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import {
  LIGNES_MAX,
  SITES_MAX,
  avecSite,
  blocChiffres,
  lienSite,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { importees } from "@/lib/services/steering/ialtair-registres-commun";

const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];
const le = (at: Date) => `le ${nomJour(todayParis(at))} ${frDate(at)} à ${fmtTime(at)}`;
const degres = (t: string) => `${toDecimal(t).toFixed(1).replace(".", ",").replace("-", "−")} °C`;
/** Les mots qui nomment le poste ou l'appareil, sans ceux de la question elle-même. */
const APPAREIL = /^(?:frigo|chambres?|congelateurs?|vitrines?|bacs?|plonge|cuisine|bar)$/;
const EXTREME = /(?<= |^)la plus (haute|elevee|chaude|basse|froide)(?= |$)/;
const objet = (phrase: string) => {
  // « Trop chauds » décrit l'appareil, il ne le nomme pas ; « 4,5 degrés » est la limite et « 2026 » la période.
  const texte = phrase
    .replace(/(?<= |^)(?:moins )?\d+(?:,\d+)? ?(?:degres?|c)(?= |$)|(?<= |^)\d+,\d+(?= |$)|(?<= |^)20\d\d(?= |$)/g, "")
    .replace(/(?<=(?:depasse\w*|au dessus de|plus de) )(?:moins )?\d+(?= |$)/g, "")
    .replace(
      /(?<= |^)(?:(?:trop|assez) (?:chaude?s?|froide?s?)|(?:bien )?(?:bons?|bonnes?|ok|corrects?|dans les normes)|anorma(?:les?|l|ux)|normales?)(?= |$)/g,
      "",
    )
    .trim();
  const propres = new Set(motsPropres(texte));
  return texte
    .split(" ")
    .filter(
      (w) =>
        (propres.has(w) || APPAREIL.test(w)) &&
        !/^(?:nettoy\w*|lave\w*|laver|degraiss\w*|desinfect\w*|menage|quand|temperatures?|releve\w*|monte\w*|fois|degres?|appareils?|equipements?|fait|ete|week|end|derniere?)$/.test(
          w,
        ),
    )
    .join(" ");
};

/** « Quand passe le dératiseur ? » : dernier et prochain passage du contrat, lus dans le registre des nuisibles. */
export async function nuisibles(d: Demande): Promise<Bloc> {
  const vus = await Promise.all(lus(d).map(async (s) => ({ s, r: await pestOverview(d.ctx, s.id, d.now) })));
  const jour = (iso: string) => iso.split("-").reverse().join("/");
  const connus = vus.filter((x) => x.r.contract || x.r.visits.length);
  return blocChiffres("haccp", d, null, {
    titre: "Nuisibles",
    texte: connus.length
      ? connus
          .map(({ s, r }) => {
            const dernier = r.visits.find((v) => !v.cancelledAt);
            const suite = !r.contract
              ? "aucun contrat enregistré"
              : r.nextDue
                ? `prochain passage ${r.late ? "en retard, il était attendu le" : "attendu vers le"} ${jour(r.nextDue)}`
                : "prochain passage inconnu";
            const phrase = avecSite(d, s.name, suite);
            return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}${dernier ? `, dernier passage le ${jour(dernier.visitOn)}` : ", aucun passage noté"}.`;
          })
          .join(" ")
      : "Aucun contrat ni passage contre les nuisibles n'est enregistré dans ALTAIR.",
    chiffres: [],
    certitude: connus.length ? "sure" : "absente",
    sources: ["HACCP › nuisibles"],
    aSavoir: [
      ...(connus.some((x) => x.r.nextDue)
        ? [
            "La date attendue est calculée avec le nombre de passages par an du contrat : votre prestataire fixe le jour exact.",
          ]
        : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/nuisibles", "Voir le registre")],
  });
}

/** « Quand a été nettoyée la hotte ? » : le dernier passage noté, sans le nom de la personne dans la conversation gardée. */
export async function dernierNettoyage(d: Demande): Promise<Bloc> {
  // « Quand on a nettoyé les frigos ? » : le poste, comme au singulier ; tout le plan sortait (C01-577).
  const mot = objet(d.texte.replace(/(?<= |^)frigos(?= |$)/, "frigo"));
  const plans = await Promise.all(
    lus(d).map(async (s) => ({ s, zones: await cleaningPlan(d.ctx, s.id, { now: d.now }) })),
  );
  const tous = plans.flatMap(({ s, zones }) => zones.flatMap((z) => z.tasks.map((t) => ({ s, zone: z.zone.name, t }))));
  const postes = mot ? tous.filter((x) => correspond(x.t.name, mot) || correspond(x.zone, mot)) : tous;
  const faits = postes
    .filter((x) => x.t.lastDoneAt)
    .sort((a, b) => b.t.lastDoneAt!.getTime() - a.t.lastDoneAt!.getTime());
  const dernier = faits[0];
  // La hotte se fait nettoyer par une société : ce passage est au registre de sécurité, pas dans le plan de nettoyage (C06-226).
  if (!dernier && mot && /(?<= |^)hottes?(?= |$)/.test(mot) && hasPermission(d.ctx, "compliance.view")) {
    const registre = await controlesSecurite({ ...d, texte: "ramonage" });
    if (registre?.certitude === "sure") return registre;
  }
  return blocChiffres("haccp", d, null, {
    titre: mot ? `Dernier nettoyage : ${mot}` : "Derniers nettoyages",
    texte: !tous.length
      ? "Aucun plan de nettoyage n'est créé dans ALTAIR."
      : !postes.length
        ? `Aucun poste du plan de nettoyage ne porte le nom « ${mot} ».`
        : dernier
          ? `${avecSite(d, dernier.s.name, dernier.t.name)} : dernier nettoyage noté ${le(dernier.t.lastDoneAt!)}.`
          : `Aucun nettoyage n'est noté pour ${postes.length > 1 ? "ces postes" : `« ${postes[0]!.t.name} »`}.`,
    chiffres: [],
    certitude: dernier ? "sure" : "absente",
    sources: ["HACCP › plan de nettoyage"],
    ...(postes.length > 1
      ? {
          tableau: {
            colonnes: ["Poste", "Dernier nettoyage", "Aujourd'hui"],
            lignes: [...faits, ...postes.filter((x) => !x.t.lastDoneAt)]
              .slice(0, LIGNES_MAX)
              .map(({ s, t }) => [
                avecSite(d, s.name, t.name),
                t.lastDoneAt ? `${frDate(t.lastDoneAt)} ${fmtTime(t.lastDoneAt)}` : "Jamais noté",
                t.due ? (t.late ? "En retard" : "À faire") : "À jour",
              ]),
            ...(postes.length > LIGNES_MAX ? { reste: `${postes.length - LIGNES_MAX} autres postes.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Je lis ce qui a été noté dans HACCP. Un nettoyage fait sans être noté n'y est pas.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/nettoyage", "Voir le nettoyage")],
  });
}

const estChange = (c: { kind: string; correctiveAction: string | null }) =>
  c.kind === "changement" || huileChangee(c.correctiveAction);

/** « Quand changer l'huile de friteuse ? » : le dernier changement et le dernier contrôle de chaque friteuse. */
export async function huiles(d: Demande): Promise<Bloc> {
  // « Combien de fois on a changé l'huile ce mois-ci ? » : le nombre, puis l'état des friteuses (C01-445).
  const compte = /^(?:combien de (?:fois|changements?)|nombre de changements?)(?= )/.test(d.texte);
  const du = d.periode?.entiere ?? { from: addDaysIso(d.today, -180), to: d.today };
  const sites = lus(d);
  const friteuses = (
    await Promise.all(sites.map(async (s) => (await listFryers(d.ctx, s.id)).map((f) => ({ s, f }))))
  ).flat();
  const controles = (
    await listOilChecks(
      d.ctx,
      sites.map((s) => s.id),
      { from: compte && du.from < addDaysIso(d.today, -180) ? du.from : addDaysIso(d.today, -180), to: d.today },
    )
  ).filter((x) => !x.check.cancelledAt);
  const lignes = friteuses.map(({ s, f }) => {
    const siens = controles.filter((x) => x.check.equipmentId === f.id);
    return { s, f, change: siens.find((x) => estChange(x.check)), dernier: siens[0] };
  });
  // Contrôle refusé, puis « huile changée » écrit en action : l'huile est neuve. Refusé pour la température seule : l'huile
  // n'est pas en cause, c'est le thermostat (C01-497).
  const etat = (x: (typeof lignes)[number]) => {
    const c = x.dernier?.check;
    if (!c) return "—";
    if (c.conform) return "Conforme";
    if (estChange(c)) return "Huile changée depuis";
    return oilConform(null, c.polarPct).conform ? "Trop chaude" : "À changer";
  };
  const nommer = (e: string) =>
    lignes
      .filter((x) => etat(x) === e)
      .map((x) => avecSite(d, x.s.name, x.f.name))
      .join(", ");
  const refus = nommer("À changer");
  const chaudes = nommer("Trop chaude");
  const refaites = nommer("Huile changée depuis");
  const connus = lignes.filter((x) => x.dernier);
  const une = lignes.length === 1 ? lignes[0]! : null;
  const changes = compte
    ? controles.filter((x) => {
        const jour = serviceDay(new Date(x.check.checkedAt));
        return estChange(x.check) && jour >= du.from && jour <= du.to;
      }).length
    : 0;
  const passages =
    compte && friteuses.length
      ? `${pluriel(changes, "changement")} d'huile ${changes > 1 ? "notés" : "noté"} : ${periodeTexte(du)}. `
      : "";
  return blocChiffres("haccp", d, null, {
    titre: "Huile de friture",
    texte:
      // « Je dois changer l'huile quand ? » : la règle d'abord, puis ce qui est noté.
      (/^(?!.*(?<= |^)(?:(?:on|j|a|ai|t) (?:a |ai |on )*changee?|derniere?s?|dernierement)(?= |$))(?=.*(?<= |^)quand(?= |$)).*(?<= |^)chang(?:er|e|ez|eons)(?= |$)/.test(
        d.texte,
      )
        ? "Dès que les composés polaires dépassent 25 %, ou avant si elle fonce, mousse, fume ou sent fort. "
        : "") +
      passages +
      (!friteuses.length
        ? "Aucune friteuse n'est créée dans HACCP : je ne peux pas suivre l'huile."
        : !connus.length
          ? "Aucun contrôle d'huile n'est noté depuis 6 mois."
          : refus || chaudes || refaites
            ? [
                refus && `L'huile est à changer : dernier contrôle non conforme pour ${refus}.`,
                chaudes &&
                  `Friture trop chaude au dernier contrôle, plus de ${OIL_TEMP_MAX} °C, pour ${chaudes} : baissez le thermostat et mesurez de nouveau.`,
                refaites &&
                  `Dernier contrôle non conforme pour ${refaites}, mais l'huile a été changée ensuite. Notez aussi un « Changement d'huile » et refaites un contrôle.`,
              ]
                .filter(Boolean)
                .join(" ")
            : une
              ? une.change
                ? `Dernier changement d'huile noté ${le(new Date(une.change.check.checkedAt))}. Dernier contrôle conforme.`
                : "Dernier contrôle conforme. Aucun changement d'huile n'est noté depuis 6 mois."
              : "Les derniers contrôles d'huile notés sont conformes."),
    points: [
      `L'huile se change dès que les composés polaires dépassent ${OIL_POLAR_MAX} %, limite fixée par la réglementation.`,
      "Changez-la aussi sans attendre si elle fonce, mousse, fume ou sent fort.",
    ],
    chiffres: [],
    certitude: connus.length ? (connus.length === lignes.length ? "sure" : "partielle") : "absente",
    sources: ["HACCP › huiles de friture"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Friteuse", "Dernier changement", "Dernier contrôle", "Résultat"],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map((x) => [
                avecSite(d, x.s.name, x.f.name),
                x.change ? frDate(x.change.check.checkedAt) : "Jamais noté",
                x.dernier ? frDate(x.dernier.check.checkedAt) : "Jamais noté",
                etat(x),
              ]),
            ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres friteuses.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Je lis les 6 derniers mois.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/huiles", "Voir les huiles")],
  });
}

/**
 * « Des produits rappelés ? » : les rappels officiels qui ressemblent à vos achats et ne sont pas encore traités, et
 * d'abord ceux qu'un fournisseur a annoncés et que l'équipe a signalés (tour 132) : l'accueil les montre en rouge.
 */
export async function rappels(d: Demande): Promise<Bloc> {
  const xs = (
    await Promise.all(lus(d).map(async (s) => (await openRecallAlerts(d.ctx, s.id)).map((x) => ({ s, ...x }))))
  ).flat();
  const signales = (
    await Promise.all(
      lus(d).map(async (s) =>
        (await openSanitaryAlerts(d.ctx, s.id))
          .filter((x) => x.kind === "rappel_fournisseur")
          .map((x) => ({ s, ...x })),
      ),
    )
  ).flat();
  const FORCE = { certain: "Certain", probable: "Probable", a_verifier: "À vérifier" } as const;
  return blocChiffres("haccp", d, null, {
    titre: "Rappels de produits",
    texte: [
      ...(signales.length
        ? [
            `${pluriel(signales.length, "rappel signalé par votre équipe est encore ouvert", "rappels signalés par votre équipe sont encore ouverts")} : ne servez pas ces produits.`,
          ]
        : []),
      xs.length
        ? `${pluriel(xs.length, "rappel officiel ressemble", "rappels officiels ressemblent")} à vos produits et ${xs.length > 1 ? "attendent" : "attend"} une vérification.`
        : `Aucun ${signales.length ? "autre " : ""}rappel officiel non traité ne correspond à vos produits.`,
    ].join(" "),
    chiffres: [],
    certitude: "sure",
    sources: [...(signales.length ? ["HACCP › actions correctives"] : []), "HACCP › rappels officiels (RappelConso)"],
    ...(signales.length
      ? {
          points: signales
            .slice(0, LIGNES_MAX)
            .map((x) => `${avecSite(d, x.s.name, x.subject)}, signalé le ${frDate(x.detectedAt)}.`),
        }
      : {}),
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Produit rappelé", "Marque", "Publié le", "Lien avec vos achats"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((x) => [avecSite(d, x.s.name, x.label), x.brand ?? "—", frDate(x.publishedAt), FORCE[x.strength]]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres rappels.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Je compare les rappels publiés aux produits connus d'ALTAIR : un achat jamais saisi n'est pas vu.",
      ...nonLus(d),
    ],
    liens: [
      ...(signales.length ? [lienSite(d, "/haccp/actions-correctives", "Traiter le rappel")] : []),
      lienSite(d, "/haccp/rappels", "Voir les rappels"),
    ],
  });
}

type Releves = Awaited<ReturnType<typeof readingsByEquipment>>;

/** « La plus basse du frigo hier » : l'extrême demandé, son appareil et son heure. */
function extremeDit(d: Demande, par: Releves, extreme: string, total: number, hors: number) {
  const froid = /^(?:basse|froide)$/.test(extreme);
  const plusHaut = [...par].sort((a, b) => toDecimal(b.max).comparedTo(toDecimal(a.max)))[0]!;
  const plusBas = [...par].sort((a, b) => toDecimal(a.min).comparedTo(toDecimal(b.min)))[0]!;
  const bout = froid ? plusBas : plusHaut;
  return `${froid ? "Le plus bas" : "Le plus haut"} : ${avecSite(d, bout.establishmentName, bout.equipmentName)}, ${degres(froid ? bout.min : bout.max)}, ${le(new Date(froid ? bout.minAt : bout.maxAt))}. ${pluriel(total, "relevé")} sur cette période, ${hors ? `dont ${hors} hors limites` : "tous dans les limites"}.`;
}

/** Les relevés d'une période passée : combien, combien hors limites, et le dernier ou le plus haut. */
function relevesDits(
  d: Demande,
  par: Releves,
  seuil: string | undefined,
  premier: Releves[number] | null,
  extreme: string | null,
) {
  const au = par.reduce((n, x) => n + x.above, 0);
  const plusHaut = [...par].sort((a, b) => toDecimal(b.max).comparedTo(toDecimal(a.max)))[0];
  const hors = par.reduce((n, x) => n + x.nonConform, 0);
  const total = par.reduce((n, x) => n + x.n, 0);
  if (extreme && !seuil && total > 1) return extremeDit(d, par, extreme, total, hors);
  const pire = par.filter((x) => x.lastBadAt).sort((a, b) => Date.parse(b.lastBadAt!) - Date.parse(a.lastBadAt!))[0];
  return seuil
    ? `${au ? pluriel(au, "relevé") : "Aucun relevé"} au-dessus de ${seuil.replace("-", "−")} °C, sur ${nombre(total)}.${au ? ` Le plus haut : ${degres(plusHaut!.max)}, ${le(new Date(plusHaut!.maxAt))}.` : ""}`
    : total === 1
      ? `${avecSite(d, par.find((x) => x.n)!.establishmentName, par.find((x) => x.n)!.equipmentName)} : ${degres(par.find((x) => x.n)!.max)}, un seul relevé sur cette période. C'est ${hors ? "hors des limites" : "dans les limites"}.`
      : `${pluriel(total, "relevé")}, ${hors ? `dont ${hors} hors limites. Le dernier : ${avecSite(d, pire!.establishmentName, pire!.equipmentName)}, ${degres(pire!.lastBad!)}, ${le(new Date(pire!.lastBadAt!))}` : "tous dans les limites"}.${premier ? ` Le plus souvent hors limites : ${avecSite(d, premier.establishmentName, premier.equipmentName)} (${premier.nonConform} fois).` : ""}`;
}

/** La période passée à relire ; `null` : le dernier relevé répond. */
function periodePassee(d: Demande, extreme: string | null) {
  // À 1 h du matin, « hier » est la journée qui se termine : ses relevés, pas le tout dernier (contre-audit de la PR 3035).
  const lue = d.periode && d.periode.entiere.from < d.today ? d.periode : null;
  const jourMeme = extreme && !/(?<= |^)ce (?:matin|midi|soir)(?= |$)/.test(d.texte) ? d.periode : null;
  // « Cette semaine » va jusqu'à maintenant : un frigo trop chaud ce matin compte (CA15-28).
  return jourMeme
    ? {
        ...jourMeme,
        period: {
          from: jourMeme.entiere.from,
          to: jourMeme.entiere.to < d.today ? jourMeme.entiere.to : d.today,
        },
        enCours: false,
      }
    : lue && lue.nature !== "jour" && lue.period.to === addDaysIso(d.today, -1)
      ? { ...lue, period: { from: lue.period.from, to: d.today }, enCours: false }
      : lue;
}

/** « Le frigo à combien ce matin ? » sans relevé ce matin : le dire avant de donner le dernier, qui date d'un autre jour (C01-585). */
const sansReleveCeJour = (d: Demande, lu: Date | string) =>
  d.periode?.entiere.from === d.today && todayParis(new Date(lu)) < d.today
    ? "Aucun relevé aujourd'hui. Le dernier connu : "
    : "";

/** « Quelle température dans la chambre froide ? » : le dernier relevé de chaque appareil, ou les extrêmes d'une période passée. */
export async function temperatures(d0: Demande): Promise<Bloc> {
  // « Combien de fois la chambre froide a dépassé 4 degrés » : une limite dite, sur une période passée.
  // Le signe compte : « a dépassé −15 degrés » cherchait au-dessus de +15, et ne trouvait rien (C01-586).
  const limite = /(?<= |^)(?:depasse\w*|au dessus|plus de) (?:(?!moins )\w+ ){0,2}(moins )?(\d+(?:,\d+)?)(?= |$)/.exec(
    d0.texte,
  );
  const seuil = limite ? `${limite[1] ? "-" : ""}${limite[2]}` : undefined;
  const compte = seuil || /(?<= |^)depasse\w*(?= |$)/.test(d0.texte);
  // « Quel frigo a le plus de relevés hors limites ? » : un classement se lit sur la durée, pas sur aujourd'hui (C01-436).
  const classe = /(?<= |^)le plus (?:de |souvent )/.test(d0.texte);
  const d = (compte || classe) && !d0.periode ? { ...d0, periode: lirePeriode("30 derniers jours", d0.today) } : d0;
  // « La plus haute du frigo hier » : le vrai extrême de la période, jamais le dernier relevé (CA01-16).
  const extreme = EXTREME.exec(d.texte)?.[1] ?? null;
  const passee = periodePassee(d, extreme);
  const mot = classe ? null : objet(d.texte.replace(EXTREME, ""));
  const vise = (nom: string) => !mot || correspond(nom, mot);
  const base = {
    titre: mot ? `Températures : ${mot}` : "Températures relevées",
    chiffres: [],
    sources: ["HACCP › relevés de température"],
    liens: [lienSite(d, "/haccp/temperatures", "Voir les températures")],
  };
  if (passee) {
    const tous = await readingsByEquipment(
      d.ctx,
      lus(d).map((s) => s.id),
      passee.period,
      { seuil: seuil?.replace(",", ".") },
    );
    const par = tous.filter((x) => vise(x.equipmentName));
    if (classe) par.sort((a, b) => b.nonConform - a.nonConform);
    const premier = classe && par[0]?.nonConform ? par[0] : null;
    const total = par.reduce((n, x) => n + x.n, 0);
    return blocChiffres("haccp", d, passee, {
      ...base,
      texte: total
        ? relevesDits(d, par, seuil, premier, extreme)
        : tous.length && mot
          ? `Aucun relevé ne porte le nom « ${mot} » sur cette période.`
          : "Aucune température n'a été relevée sur cette période.",
      certitude: total ? "sure" : "absente",
      ...(total
        ? {
            tableau: {
              colonnes: ["Appareil", "Relevés", "Plus basse", "Plus haute", "Hors limites"],
              nombres: [1, 2, 3, 4],
              lignes: par
                .slice(0, LIGNES_MAX)
                .map((x) => [
                  avecSite(d, x.establishmentName, x.equipmentName),
                  String(x.n),
                  degres(x.min),
                  degres(x.max),
                  String(x.nonConform),
                ]),
              ...(par.length > LIGNES_MAX ? { reste: `${par.length - LIGNES_MAX} autres appareils.` } : {}),
            },
          }
        : {}),
      aSavoir: [...(await importees(d, "temperatures", passee.period)), ...nonLus(d)],
    });
  }
  const tournees = (
    await Promise.all(lus(d).map(async (s) => (await todayRound(d.ctx, s.id, d.now)).map((x) => ({ s, ...x }))))
  ).flat();
  const appareils = tournees.filter((x) => vise(x.equipment.name));
  const releves = appareils.filter((x) => x.last);
  const jour = serviceDay(d.now);
  const frais = releves.filter((x) => serviceDay(new Date(x.last!.readAt)) === jour);
  const hors = releves.filter((x) => !x.last!.conform);
  const seul = appareils.length === 1 ? appareils[0]! : null;
  return blocChiffres("haccp", d, null, {
    ...base,
    texte: !tournees.length
      ? "Aucun appareil n'est suivi en température dans ALTAIR."
      : !appareils.length
        ? `Aucun appareil suivi ne porte le nom « ${mot} ».`
        : !releves.length
          ? "Aucune température n'a encore été relevée."
          : seul
            ? `${sansReleveCeJour(d, seul.last!.readAt)}${avecSite(d, seul.s.name, seul.equipment.name)} : ${degres(seul.last!.temperature)}, relevé ${le(new Date(seul.last!.readAt))}. ${seul.last!.conform ? "C'est dans les limites." : "C'est hors limites."}`
            : `${frais.length ? `${pluriel(frais.length, "appareil relevé", "appareils relevés")} aujourd'hui sur ${appareils.length}` : "Aucun relevé aujourd'hui"}. Derniers relevés : ${hors.length ? `${hors.length} hors limites` : "tous dans les limites"}.`,
    certitude: releves.length ? "sure" : "absente",
    ...(releves.length && !seul
      ? {
          tableau: {
            colonnes: ["Appareil", "Dernier relevé", "Quand", "État"],
            nombres: [1],
            lignes: [...hors, ...appareils.filter((x) => !hors.includes(x as (typeof hors)[number]))]
              .slice(0, LIGNES_MAX)
              .map((x) => [
                avecSite(d, x.s.name, x.equipment.name),
                x.last ? degres(x.last.temperature) : "Donnée manquante",
                x.last ? `${frDate(new Date(x.last.readAt))} ${fmtTime(x.last.readAt)}` : "—",
                x.last ? (x.last.conform ? "Dans les limites" : "Hors limites") : "Jamais relevé",
              ]),
            ...(appareils.length > LIGNES_MAX ? { reste: `${appareils.length - LIGNES_MAX} autres appareils.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Ce sont les relevés notés ou envoyés par une sonde, pas la température en direct.", ...nonLus(d)],
  });
}
