/** Suite des réponses d'IA.LTAIR sur les registres HACCP : personnel formé à l'hygiène et sondes connectées. */
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { hygieneTrainingState } from "@/lib/haccp/personnel";
import type { Bloc } from "@/lib/ialtair/reponse";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { listSensors } from "@/lib/services/haccp/haccp-sensors";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";
import { todayParis } from "@/lib/web/scope";

const jour = (iso: string) => iso.split("-").reverse().join("/");

/** « Qui est formé à l'hygiène ? » : le tableau de la page Personnel, sans dire que tout le monde doit l'être. */
export async function personnel(d: Demande): Promise<Bloc> {
  const today = todayParis(d.now);
  const vus = await Promise.all(lus(d).map(async (s) => ({ s, b: await personnelBoard(d.ctx, s.id, today) })));
  const effectif = vus.reduce((n, { b }) => n + b.status.staff, 0);
  const formes = vus.flatMap(({ s, b }) =>
    b.rows.flatMap((r) => (r.training && !r.arrivesOn ? [{ s, r, t: r.training }] : [])),
  );
  const rappels = vus.reduce((n, { b }) => n + b.status.renewals.length, 0);
  const aSigner = vus.reduce((n, { b }) => n + b.status.toSign.length, 0);
  // « Qui n'a pas signé les règles ? » : les noms de ceux qui restent, pas la liste des formations.
  if (/(?<= |^)sign\w+(?= |$)/.test(d.texte) && effectif)
    return blocChiffres("haccp", d, null, {
      titre: "Règles d'hygiène signées",
      texte: aSigner
        ? `${pluriel(aSigner, "personne n'a", "personnes n'ont")} pas signé la version actuelle des règles d'hygiène, sur ${effectif}.`
        : `Tout le monde a signé les règles d'hygiène (${effectif}).`,
      chiffres: [],
      certitude: "sure",
      sources: ["HACCP › personnel"],
      ...lignesDe(
        vus.flatMap(({ s, b }) =>
          b.status.toSign.map((r) => [
            avecSite(d, s.name, r.name),
            r.resign ? "Ancienne version signée" : "Jamais signé",
          ]),
        ),
        ["Personne", "Signature"],
        "personnes",
      ),
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/haccp/personnel", "Faire signer")],
    });
  const manque = vus.filter(({ b }) => b.status.staff > 0 && b.status.missingTraining).map(({ s }) => s.name);
  return blocChiffres("haccp", d, null, {
    titre: "Formation à l'hygiène",
    texte: !effectif
      ? "Aucun salarié n'est enregistré dans ALTAIR : je ne peux pas dire qui est formé."
      : `${formes.length ? pluriel(formes.length, "personne formée", "personnes formées") : "Personne n'est noté comme formé"} à l'hygiène sur ${effectif}.${rappels ? ` ${pluriel(rappels, "rappel")} de formation à regarder.` : ""}${aSigner ? ` ${pluriel(aSigner, "personne n'a", "personnes n'ont")} pas signé les règles d'hygiène.` : ""}`,
    chiffres: [],
    certitude: effectif ? "sure" : "absente",
    ...(manque.length && effectif
      ? { points: [`Il faut au moins une personne formée par restaurant. À vérifier : ${manque.join(", ")}.`] }
      : {}),
    sources: ["HACCP › personnel"],
    ...lignesDe(
      formes.map(({ s, r, t }) => [
        avecSite(d, s.name, r.name),
        t.doneOn ? jour(t.doneOn) : "Donnée manquante",
        t.hasFile ? "Attestation gardée" : "Attestation manquante",
        hygieneTrainingState(t.validUntil, today) === "a_jour" || !t.validUntil
          ? "À jour"
          : `Rappel le ${jour(t.validUntil)}`,
      ]),
      ["Personne", "Formée le", "Preuve", "État"],
      "personnes",
    ),
    aSavoir: [
      "Je lis les formations notées dans ALTAIR. Une formation faite sans être notée n'y est pas.",
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/personnel", "Voir le personnel")],
  });
}

/** « Les sondes marchent ? » : dernière mesure reçue de chaque sonde, et celles qui se taisent. */
export async function sondes(d: Demande): Promise<Bloc> {
  const xs = (
    await Promise.all(lus(d).map(async (s) => (await listSensors(d.ctx, s.id, d.now)).map((x) => ({ s, x }))))
  )
    .flat()
    .filter(({ x }) => !x.sensor.archivedAt);
  const muettes = xs.filter(({ x }) => x.silent).length;
  const refusees = xs.filter(({ x }) => x.refused).length;
  const jamais = xs.filter(({ x }) => !x.sensor.lastSeenAt && !x.silent && !x.refused).length;
  const soucis = [
    ...(muettes ? [`${pluriel(muettes, "sonde n'envoie", "sondes n'envoient")} plus de mesure`] : []),
    ...(refusees ? [`${pluriel(refusees, "sonde liée", "sondes liées")} à un appareil retiré ou non suivi`] : []),
    ...(jamais ? [`${pluriel(jamais, "sonde n'a", "sondes n'ont")} encore rien envoyé`] : []),
  ];
  return blocChiffres("haccp", d, null, {
    titre: "Sondes connectées",
    texte: !xs.length
      ? "Aucune sonde n'est reliée à ALTAIR : les températures sont relevées à la main."
      : soucis.length
        ? `${soucis.join(" ; ")}, sur ${xs.length}.`
        : xs.length > 1
          ? `Oui, vos ${xs.length} sondes envoient bien leurs mesures.`
          : "Oui, votre sonde envoie bien ses mesures.",
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › sondes"],
    ...lignesDe(
      xs.map(({ s, x }) => [
        avecSite(d, s.name, x.sensor.name),
        x.equipmentName,
        x.sensor.lastSeenAt ? `${frDate(x.sensor.lastSeenAt)} ${fmtTime(x.sensor.lastSeenAt)}` : "Jamais",
        x.refused ? "Appareil retiré" : x.silent ? "Muette" : x.sensor.lastSeenAt ? "En marche" : "Rien reçu",
      ]),
      ["Sonde", "Appareil", "Dernière mesure", "État"],
      "sondes",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/sondes", "Voir les sondes")],
  });
}
