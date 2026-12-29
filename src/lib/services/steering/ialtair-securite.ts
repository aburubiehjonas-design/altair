/** Réponses d'IA.LTAIR sur les contrôles de sécurité (audit 360°, chantier 06, tour 29). Lecture seule, sans les accidents. */
import { resultLabel } from "@/lib/admin/safety";
import { TOPICS } from "@/lib/admin/registers";
import { pluriel } from "@/lib/format/pluriel";
import { controlesDemandes } from "@/lib/ialtair/controles";
import { minuscule, type Bloc } from "@/lib/ialtair/reponse";
import { stoppedEquipment } from "@/lib/services/administratif/administratif-entretien";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { duerpReminders } from "@/lib/services/compliance/compliance-duerp";
import { db } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { safetyRegister, type SafetyRegister } from "@/lib/services/administratif/administratif-registre";
import {
  LIGNES_MAX,
  SITES_MAX,
  avecSite,
  blocChiffres,
  lienSite,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
type Ligne = SafetyRegister["due"][number];

const aTraiter = (l: Ligne) => !!l.rework || l.state === "expired" || l.state === "never";
const etat = (l: Ligne) =>
  l.rework
    ? resultLabel(l.rework)!
    : l.state === "never"
      ? "Jamais noté"
      : l.state === "expired"
        ? "En retard"
        : l.state === "soon"
          ? "Bientôt"
          : l.last?.nextDueOn
            ? "À jour"
            : "Sans date prévue";
/** « Lesquels sont en retard ? » : ce qui a dépassé sa date se dit à part de ce qui n'a jamais été noté (C06-325). */
function detailler(xs: readonly Ligne[]): string {
  const retard = xs.filter((l) => l.state === "expired").length,
    jamais = xs.filter((l) => l.state === "never").length,
    reprendre = xs.length - retard - jamais;
  return [
    retard ? `${retard} en retard` : "aucun en retard",
    ...(reprendre ? [`${reprendre} à reprendre`] : []),
    ...(jamais ? [pluriel(jamais, "jamais noté", "jamais notés")] : []),
  ].join(", ");
}
const RESULTAT = /(?<= |^)(?:resultats?|(?:non )?conformes?|reserves?)(?= |$)/;
const phrase = (l: Ligne, question: string) => {
  const suite = l.last?.nextDueOn;
  // « Qui a fait le dernier contrôle des extincteurs ? », « combien de personnes à l'exercice ? » (C06-265).
  const qui = l.last?.organism
    ? ` par ${l.last.organism}`
    : l.last?.participants
      ? ` avec ${pluriel(l.last.participants, "personne")}`
      : "";
  // Rapport rangé sans son résultat : « conforme ? » n'a pas de réponse, et la date seule laissait croire que oui (C06-430).
  const inconnu =
    l.kind === "controle" && l.last?.source === "document" && !l.last.result && !l.rework
      ? " Le résultat du rapport n'est pas noté."
      : // « Les extincteurs sont-ils conformes ? » n'avait que des dates.
        l.last?.result && !l.rework && RESULTAT.test(question)
        ? ` Résultat noté : ${minuscule(resultLabel(l.last.result)!)}.`
        : "";
  return `Dernière fois le ${frDate(l.last!.performedOn)}${qui}${
    l.rework ? `, ${minuscule(resultLabel(l.rework)!)}, à reprendre` : ""
  }. ${suite ? (l.state === "expired" ? `À refaire depuis le ${frDate(suite)}.` : `Prochaine date : ${frDate(suite)}.`) : "Aucune prochaine date n'est notée."}${inconnu}`;
};

/**
 * « Quand est le prochain contrôle des extincteurs ? » : le registre de sécurité, qui réunit les lignes écrites et les
 * rapports déposés. `null` si la question porte sur autre chose.
 */
export async function controlesSecurite(d: Demande): Promise<Bloc | null> {
  const cles = controlesDemandes(d.texte);
  if (!cles) return null;
  const sites = d.sites.slice(0, SITES_MAX);
  const lus = await Promise.all(sites.map(async (s) => ({ s, r: await safetyRegister(d.ctx, s.id, d.today) })));
  const xs = lus.flatMap(({ s, r }) =>
    r.due.filter((l) => !cles.length || cles.includes(`${l.kind}:${l.topic}`)).map((l) => ({ s, l })),
  );
  const notes = xs.filter(({ l }) => l.last);
  const dits = cles.map((c) => {
    const [genre, code] = c.split(":") as ["controle" | "exercice_incendie", string];
    return TOPICS[genre].find((t) => t.code === code)!.label;
  });
  const reste = xs.filter(({ l }) => aTraiter(l));
  // Le plus pressé d'abord : à reprendre ou en retard, puis par date.
  const tries = [...xs].sort(
    (a, b) =>
      Number(aTraiter(b.l)) - Number(aTraiter(a.l)) ||
      (a.l.last?.nextDueOn ?? "9").localeCompare(b.l.last?.nextDueOn ?? "9"),
  );
  // « Qui a fait… ? » dans plusieurs restaurants : la phrase ne nomme personne, le tableau le dit (C06-265).
  const qui = /^qui /.test(d.texte);
  return blocChiffres("documents", d, null, {
    titre: cles.length === 1 ? dits[0]! : "Contrôles de sécurité",
    texte: !notes.length
      ? cles.length
        ? `Rien n'est noté dans le registre de sécurité pour ${cles.length > 1 ? "ces contrôles" : "ce contrôle"} : je ne connais pas la date.`
        : "Rien n'est encore noté dans le registre de sécurité."
      : xs.length === 1
        ? phrase(xs[0]!.l, d.texte)
        : reste.length
          ? `${pluriel(reste.length, "contrôle")} à faire ou à reprendre sur ${xs.length} : ${detailler(reste.map(({ l }) => l))}.`
          : `${xs.length} contrôles suivis, aucun en retard.`,
    chiffres: [],
    certitude: notes.length ? "sure" : "absente",
    sources: ["Administratif › Registre de sécurité"],
    ...(notes.length && xs.length > 1
      ? {
          tableau: {
            colonnes: ["Contrôle", "Fait le", ...(qui ? ["Fait par"] : []), "Prochain", "État"],
            lignes: tries
              .slice(0, LIGNES_MAX)
              .map(({ s, l }) => [
                avecSite(d, s.name, l.label),
                l.last ? frDate(l.last.performedOn) : "—",
                ...(qui ? [l.last?.organism ?? "—"] : []),
                l.last?.nextDueOn ? frDate(l.last.nextDueOn) : "—",
                etat(l),
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres contrôles.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      // « Rien n'est noté » ne doit pas faire croire que l'hygiène du jour est à jour (C01-532).
      ...(!cles.length && !/securite/.test(d.texte)
        ? ["Ce sont les contrôles du bâtiment et du matériel. Pour l'hygiène, demandez « HACCP aujourd'hui »."]
        : []),
      ...(d.sites.length > SITES_MAX
        ? [`Je lis ${SITES_MAX} établissements à la fois : précisez le nom d'un établissement pour les autres.`]
        : []),
    ],
    liens: [lienSite(d, "/administratif/securite", "Ouvrir le registre de sécurité")],
  });
}

export interface PointSecurite {
  dit: string;
  /** En retard, non conforme, à l'arrêt ou à déclarer dans un délai court. */
  urgent: boolean;
}

/**
 * Tout ce qui reste à faire pour la sécurité d'un établissement. La carte « À faire » du registre ne suffit pas : elle laisse à
 * d'autres cartes l'accident à déclarer, le matériel à l'arrêt et ce qui n'a jamais été noté. « Rien à faire » était faux pour
 * un restaurant qui n'avait encore rien rempli (C06-368). L'appelant a vérifié `compliance.view`.
 */
export async function pointsDeSecurite(
  ctx: AccessContext,
  establishmentId: string,
  o: { rh: boolean; today: string },
): Promise<PointSecurite[]> {
  const suit = hasPermission(ctx, "compliance.manage");
  const [rappels, registre, duerp, materiel] = await Promise.all([
    safetyPoints(ctx, establishmentId, { ...o, declare: true }),
    safetyRegister(ctx, establishmentId, o.today),
    o.rh ? duerpReminders(ctx.organizationId, establishmentId, o.today, db) : null,
    hasPermission(ctx, "maintenance.view") ? stoppedEquipment(ctx, establishmentId, o.today) : [],
  ]);
  const points: PointSecurite[] = [
    ...rappels.map((p) => ({ dit: `${p.label}, ${p.detail}`, urgent: p.late })),
    ...materiel.map((p) => ({ dit: `${p.title}, ${p.detail}`, urgent: p.late || p.key === "entretiens" })),
  ];
  // Les rappels du registre vont à qui le tient ; qui peut seulement le lire en a l'état ici.
  if (!suit)
    for (const l of registre.due.filter((l) => l.rework || l.state === "expired"))
      points.push({
        dit: `${l.label}, ${l.rework ? minuscule(resultLabel(l.rework)!) : `prévu le ${frDate(l.last!.nextDueOn!)}`}`,
        urgent: !l.rework || l.rework === "non_conforme",
      });
  const jamais = registre.due.filter((l) => l.state === "never" && !rappels.some((p) => p.key === `jamais-${l.topic}`));
  if (jamais.length)
    points.push({
      dit: `${pluriel(jamais.length, "contrôle jamais noté", "contrôles jamais notés")} au registre : ${jamais
        .slice(0, 3)
        .map((l) => minuscule(l.label))
        .join(", ")}${jamais.length > 3 ? ` et ${jamais.length - 3} de plus` : ""}`,
      urgent: false,
    });
  if (duerp && !duerp.publishedOn && !duerp.draft)
    points.push({ dit: "Document unique (DUERP) : aucune version publiée", urgent: false });
  return points.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}
