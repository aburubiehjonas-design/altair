/** Réponses d'IA.LTAIR sur le matériel en panne et les clients fidèles. Lecture seule. */
import { pluriel } from "@/lib/format/pluriel";
import { normaliser } from "@/lib/ialtair/texte";
import { minuscule, valeur } from "@/lib/ialtair/reponse";
import { lirePeriode, type PeriodeLue } from "@/lib/ialtair/periode";
import { dayWords } from "@/lib/maintenance/passage";
import { issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { equipmentRegister, listIssues } from "@/lib/services/compliance/maintenance";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { listCustomers } from "@/lib/services/reservations/customers";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { LIGNES_MAX, SITES_MAX, blocChiffres, lienSite, type Reponseur } from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
/** Jour de Paris d'un instant, écrit JJ/MM/AAAA. */
const jourDe = (x: Date) => x.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

/** Le même jour, écrit AAAA-MM-JJ. */
const jourIso = (x: Date) => x.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** « Quels équipements sont en panne ? », « quels entretiens à prévoir ? » : le module Maintenance, et non l'hygiène. */
export const pannes: Reponseur = async (d) => {
  const sites = d.sites.slice(0, SITES_MAX);
  const avecSite = (site: string, nom: string) => (sites.length > 1 ? `${site} : ${nom}` : nom);
  const liens = [lienSite(d, "/administratif/pannes", "Pannes et entretien")];
  const aSavoir = d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];
  // « Quand passe le dépanneur ? » : les passages prévus d'abord, pannes et entretiens confondus (C06-214).
  if (
    /(?<= |^)(?:plombier|electricien|frigoriste|technicien|reparateur|depanneur|chauffagiste)s?(?= |$)/.test(d.texte) &&
    /(?<= |^)(?:vien\w*|venir|pass\w*|arriv\w*|quand)(?= |$)/.test(d.texte) &&
    // « Quand est passé le plombier la dernière fois ? » parle d'une visite déjà faite.
    !/(?<= |^)(?:est|etait) (?:\w+ )?(?:passee?|venue?|arrivee?)(?= |$)|(?<= |^)dernier(?:e|s|es)?(?= |$)/.test(d.texte)
  ) {
    const lus = await Promise.all(
      sites.map(async (s) => {
        const [ouvertes, parc] = await Promise.all([
          listIssues(d.ctx, s.id, { openOnly: true }),
          equipmentRegister(d.ctx, s.id, d.now),
        ]);
        const [reparations, entretiens] = await Promise.all([
          plannedVisits(
            d.ctx.organizationId,
            "maintenance_issue",
            ouvertes.map((x) => x.id),
          ),
          plannedVisits(
            d.ctx.organizationId,
            "equipment",
            parc.map((e) => e.equipment.id),
          ),
        ]);
        return [
          ...ouvertes.map((x) => ({ nom: x.equipmentName, pour: `Panne : ${x.title}`, le: reparations.get(x.id) })),
          ...parc.map((e) => ({ nom: e.equipment.name, pour: "Entretien", le: entretiens.get(e.equipment.id) })),
        ].flatMap(({ nom, pour, le }) => (le ? [{ nom: avecSite(s.name, nom), pour, le }] : []));
      }),
    );
    const passages = lus.flat().sort((a, b) => a.le.localeCompare(b.le));
    // Un jour dépassé sans intervention notée n'est pas un passage à venir : il se dit à part.
    const suivant = passages.find((p) => p.le >= d.today);
    const depasses = passages.filter((p) => p.le < d.today).length;
    if (passages.length)
      return blocChiffres("pannes", d, null, {
        titre: "Passages prévus",
        texte: [
          suivant
            ? `Prochain passage ${dayWords(suivant.le)}, pour « ${suivant.nom} ».`
            : "Aucun passage à venir n'est noté.",
          depasses
            ? `${pluriel(depasses, "passage prévu", "passages prévus")} à une date dépassée, sans intervention notée.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        chiffres: [],
        certitude: "sure",
        sources: ["Administratif › pannes et entretien"],
        tableau: {
          colonnes: ["Équipement", "Pour", "Prévu le"],
          lignes: passages.slice(0, LIGNES_MAX).map((p) => [p.nom, p.pour, frDate(p.le)]),
          ...(passages.length > LIGNES_MAX ? { reste: `${passages.length - LIGNES_MAX} autres passages.` } : {}),
        },
        aSavoir,
        liens,
      });
    aSavoir.push("Aucune date de passage n'est notée. Elle s'écrit sur la fiche de la panne ou de l'équipement.");
  }
  if (
    /(?<= |^)(?:entretiens?|revisions?|maintenances?|revisee?s?|entretenue?s?|reviser|entretenir)(?= |$)/.test(d.texte)
  ) {
    const lus = await Promise.all(sites.map(async (s) => ({ s, r: await equipmentRegister(d.ctx, s.id, d.now) })));
    const connus = lus.reduce((n, x) => n + x.r.filter((e) => e.nextDue).length, 0);
    const xs = lus
      .flatMap(({ s, r }) => r.filter((e) => e.due === "overdue" || e.due === "soon").map((e) => ({ s, e })))
      .sort((a, b) => a.e.nextDue!.localeCompare(b.e.nextDue!));
    const retard = xs.filter(({ e }) => e.due === "overdue").length;
    return blocChiffres("pannes", d, null, {
      titre: "Entretiens à prévoir",
      texte: xs.length
        ? `${pluriel(xs.length, "entretien")} à prévoir dans les 30 jours${retard ? `, dont ${retard} en retard` : ""}.`
        : connus
          ? "Aucun entretien à prévoir dans les 30 jours."
          : "Aucune date d'entretien n'est notée : je ne peux pas dire ce qui est à prévoir.",
      chiffres: [],
      certitude: connus ? "sure" : "absente",
      sources: ["Administratif › équipements"],
      ...(xs.length
        ? {
            tableau: {
              colonnes: ["Équipement", "Prévu le", "État"],
              lignes: xs
                .slice(0, LIGNES_MAX)
                .map(({ s, e }) => [
                  avecSite(s.name, e.equipment.name),
                  frDate(e.nextDue!),
                  e.due === "overdue" ? "En retard" : "Bientôt",
                ]),
              ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres équipements.` } : {}),
            },
          }
        : {}),
      aSavoir,
      liens,
    });
  }
  // « Combien de fois le frigo est tombé en panne cette année ? » : les pannes réparées comptent aussi (C15-997).
  const compte = /(?<= |^)(?:combien de (?:fois|pannes?)|historique|deja (?:tombee?|eu))(?= |$)/.test(d.ecrit);
  const annee = lirePeriode("cette annee", d.today)!;
  const p: PeriodeLue | null = compte ? (d.periode ?? { ...annee, parDefaut: true }) : null;
  const toutes = (
    await Promise.all(
      sites.map(async (s) => (await listIssues(d.ctx, s.id, { openOnly: !compte })).map((x) => ({ s, x }))),
    )
  )
    .flat()
    .filter(({ x }) => !p || (jourIso(x.reportedAt) >= p.entiere.from && jourIso(x.reportedAt) <= p.entiere.to));
  // « Le frigo est en panne » : les pannes de ce matériel d'abord, s'il est reconnu.
  const mots = new Set(
    d.texte.split(" ").filter((m) => m.length > 3 && !/^(?:panne|pannes|marche|plus|equipements?)$/.test(m)),
  );
  const visees = toutes.filter(({ x }) =>
    normaliser(x.equipmentName)
      .split(" ")
      .some((m) => mots.has(m)),
  );
  if (compte) {
    const nomme = [...mots].find((m) =>
      /^(?:frigos?|refrigerateurs?|congelateurs?|fours?|lave|hotte|friteuses?|chambres?|vitrines?|machines?|grille|plaques?)$/.test(
        m,
      ),
    );
    // « Frigo » et « réfrigérateur » nomment le même appareil.
    const famille = nomme && (/^(?:frigo|refrig)/.test(nomme) ? /frigo|refrig/ : new RegExp(nomme.replace(/s$/, "")));
    const comptees = famille ? toutes.filter(({ x }) => famille.test(normaliser(x.equipmentName))) : toutes;
    return blocChiffres("pannes", d, p, {
      titre: "Pannes signalées",
      texte: comptees.length
        ? `${pluriel(comptees.length, "panne signalée", "pannes signalées")}${nomme ? " pour cet appareil" : ""} (${minuscule(p!.dit)}), réparées ou non.`
        : `Aucune panne signalée${nomme ? " pour cet appareil" : ""} dans ALTAIR (${minuscule(p!.dit)}).`,
      chiffres: [],
      certitude: "partielle",
      sources: ["Administratif › pannes signalées"],
      ...(comptees.length
        ? {
            tableau: {
              colonnes: ["Équipement", "Problème", "Signalée le", "État"],
              lignes: comptees
                .slice(0, LIGNES_MAX)
                .map(({ s, x }) => [
                  avecSite(s.name, x.equipmentName),
                  x.title,
                  jourDe(x.reportedAt),
                  issueStatusLabel(x.status),
                ]),
              ...(comptees.length > LIGNES_MAX ? { reste: `${comptees.length - LIGNES_MAX} autres pannes.` } : {}),
            },
          }
        : {}),
      aSavoir: ["Je compte seulement les pannes signalées dans ALTAIR."],
      liens,
    });
  }
  const lus = visees.length ? visees : toutes;
  // « Depuis quand le four est en panne ? » : sa date, ou l'aveu qu'aucune panne n'est notée pour lui.
  const depuis = /^quels equipements sont en panne (.+)$/.exec(d.texte)?.[1];
  if (depuis) {
    const frigo = /^(?:frigo|refrig)/;
    const cherches = depuis.split(" ").filter((m) => m.length > 2);
    const siens = toutes.filter(({ x }) =>
      normaliser(x.equipmentName)
        .split(" ")
        .some((m) =>
          cherches.some((c) => m.replace(/s$/, "") === c.replace(/s$/, "") || (frigo.test(c) && frigo.test(m))),
        ),
    );
    return blocChiffres("pannes", d, null, {
      titre: "Date d'une panne",
      texte: siens.length
        ? siens
            .slice(0, LIGNES_MAX)
            .map(({ s, x }) => `${avecSite(s.name, x.equipmentName)} : panne signalée le ${jourDe(x.reportedAt)}.`)
            .join(" ")
        : `Aucune panne en cours n'est signalée pour « ${depuis} » : je ne connais pas sa date. Signalez-la dans « Pannes et entretien » pour garder l'historique.`,
      chiffres: [],
      certitude: siens.length ? "sure" : "absente",
      sources: ["Administratif › pannes signalées"],
      aSavoir: ["La date est celle du signalement dans ALTAIR, pas toujours celle de la panne."],
      liens,
    });
  }
  const arret = lus.filter(({ x }) => x.severity === "bloquant").length;
  return blocChiffres("pannes", d, null, {
    titre: "Matériel en panne",
    texte: lus.length
      ? `${pluriel(lus.length, "panne signalée", "pannes signalées")} et pas encore ${lus.length > 1 ? "réparées" : "réparée"}${arret ? `, dont ${arret} à l'arrêt` : ""}.`
      : "Aucune panne signalée n'est en cours. Si un appareil vient de s'arrêter, signalez-le dans « Pannes et entretien ».",
    chiffres: [],
    certitude: "sure",
    sources: ["Administratif › pannes signalées"],
    ...(lus.length
      ? {
          tableau: {
            colonnes: ["Équipement", "Problème", "Gravité", "Depuis", "État"],
            lignes: lus
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                avecSite(s.name, x.equipmentName),
                x.title,
                issueSeverityLabel(x.severity),
                jourDe(x.reportedAt),
                issueStatusLabel(x.status),
              ]),
            ...(lus.length > LIGNES_MAX ? { reste: `${lus.length - LIGNES_MAX} autres pannes.` } : {}),
          },
        }
      : {}),
    aSavoir,
    liens,
  });
};

/** « Combien de clients fidèles ? » : les comptes seulement. Aucun nom de client n'est écrit dans une conversation gardée. */
export const clients: Reponseur = async (d) => {
  // « Combien de fiches clients j'ai ? » : le fichier entier, et non les couverts servis.
  if (/(?<= |^)(?:fiches?|fichier|base)(?= |$)/.test(d.texte)) {
    const { total } = await listCustomers(d.ctx, { today: d.today });
    return blocChiffres("clients", d, null, {
      titre: "Fichier clients",
      texte: total
        ? `${pluriel(total, "fiche client", "fiches clients")} dans votre fichier.`
        : "Votre fichier clients est vide.",
      chiffres: [],
      certitude: "sure",
      sources: ["Clients › fiches"],
      aSavoir: ["Un client sans fiche n'est pas compté. Une fiche anonymisée non plus."],
      liens: [{ href: "/clients", label: "Voir les clients" }],
    });
  }
  const un = d.sites.length === 1 && d.total > 1 ? d.sites[0]!.id : "all";
  const { figures: f, atRisk } = await customerAnalysis(d.ctx, un, d.today);
  const connus = f.active!.value !== null && f.active!.value !== "0";
  const nouveaux = /nouveaux/.test(d.texte);
  return blocChiffres("clients", d, null, {
    texte: !connus
      ? "Aucun client venu ces 12 derniers mois n'est relié à une fiche : je ne peux pas compter les habitués."
      : nouveaux
        ? `${pluriel(Number(f.new!.value), "nouveau client", "nouveaux clients")} sur 12 mois, parmi ${pluriel(Number(f.active!.value), "client connu", "clients connus")}.`
        : `${pluriel(Number(f.active!.value), "client connu", "clients connus")} ces 12 derniers mois. Part venue au moins deux fois : ${valeur(f.returning!)}.`,
    points:
      connus && atRisk.length
        ? [
            `${pluriel(atRisk.length, "habitué ne vient plus", "habitués ne viennent plus")} : la liste est dans Clients.`,
          ]
        : [],
    chiffres: connus ? [{ figure: f.returning! }, { figure: f.new! }, { figure: f.frequency! }] : [],
    certitude: connus ? "partielle" : "absente",
    aSavoir: ["Seuls les clients qui ont réservé, avec une fiche, sont comptés. Les autres ne sont pas connus."],
    liens: [{ href: "/clients", label: "Voir les clients" }],
  });
};
