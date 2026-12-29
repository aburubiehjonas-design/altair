/** Registre de sécurité et registre des accidents bénins en PDF. */
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { WORKS_TOPIC } from "@/lib/admin/registers";
import { resultLabel, resultText, deviceLabel, ACCIDENT_NOTE } from "@/lib/admin/safety";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import type { Lieu } from "@/lib/compliance/demenagement";
import { adresseEnLigne } from "@/lib/format/adresse";
import { pluriel } from "@/lib/format/pluriel";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { fireInstructions } from "@/lib/services/compliance/compliance-postings";
import { trainingsDigest } from "./administratif-formations";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { PDF_ROWS, fr, NOTE } from "@/lib/services/administratif/administratif-registre-commun";
import { listAccidents, lastRecordNo } from "@/lib/services/administratif/administratif-registre-accidents";

/** « Nom, adresse » : l'adresse seulement si elle est remplie. */
const titleOf = (est: { name: string } & Lieu) => [est.name, adresseEnLigne(est)].filter(Boolean).join(", ");

/** Registre de sécurité à montrer à la commission : sans les accidents. */
export async function safetyRegisterPdf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const r = await safetyRegister(ctx, establishmentId, today, dbx, PDF_ROWS);
  const trained = await trainingsDigest(ctx.organizationId, establishmentId, today, dbx);
  const fire = await fireInstructions(ctx, establishmentId, dbx);
  const active = r.entries.filter((e) => !e.cancelledAt);
  const works = active.filter((e) => e.topic === WORKS_TOPIC);
  const table = (kind: "controle" | "exercice_incendie"): Block => {
    const rows = active.filter((e) => e.kind === kind && e.topic !== WORKS_TOPIC);
    if (!rows.length) return { kind: "para", text: "Aucune ligne." };
    return {
      kind: "table",
      size: 8,
      columns: [
        { label: "Date", width: 0.8 },
        { label: kind === "controle" ? "Contrôle ou visite" : "Exercice", width: 2 },
        { label: kind === "controle" ? "Organisme" : "Participants", width: 1.3 },
        { label: "Résultat et observations", width: 2.2 },
        { label: "Prochain", width: 0.8 },
      ],
      rows: rows.map((e) => [
        fr(e.performedOn),
        e.title,
        kind === "controle"
          ? (e.organism ?? "Donnée manquante")
          : `${e.participants ?? "Donnée manquante"}${e.durationMinutes ? `, ${e.durationMinutes} min` : ""}`,
        kind === "controle" ? resultText(e) : (e.observations ?? "Aucune observation"),
        e.nextDueOn ? fr(e.nextDueOn) : "Non prévu",
      ]),
    };
  };
  return renderPdf(
    [
      { kind: "title", text: "Registre de sécurité" },
      // Le registre décrit des locaux : leur adresse manquait, et rien ne disait qu'ils avaient changé (C06-394).
      { kind: "subtitle", text: `${titleOf(est)} · édité le ${fr(today)}` },
      ...(r.moved
        ? [
            {
              kind: "para",
              bold: true,
              text: `Adresse changée le ${fr(r.moved.on)}. Les lignes d'avant concernent en principe les anciens locaux.`,
            } as const,
          ]
        : []),
      // Contenu demandé au registre : personnes chargées de la sécurité, consignes, contrôles, travaux (C06-281, C06-282).
      { kind: "heading", text: "Consignes et personnes chargées de la sécurité" },
      ...(fire.proposed
        ? [{ kind: "para", size: 8, text: "Consignes types proposées par ALTAIR, à adapter aux locaux." } as const]
        : []),
      ...fire.rules.split("\n").flatMap((t) => (t.trim() ? [{ kind: "para", text: t.trim() } as const] : [])),
      {
        kind: "table",
        size: 8,
        columns: [
          { label: "Pendant une évacuation", width: 1.4 },
          { label: "Qui, où, comment", width: 3 },
        ],
        rows: fire.lines.map((l) => [l.label, l.value ?? "Donnée manquante"]),
      },
      { kind: "heading", text: "Moyens de secours" },
      r.devices.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Type", width: 1.4 },
              { label: "Emplacement", width: 2 },
              { label: "Précision", width: 1.7 },
              { label: "Installé le", width: 1.2 },
            ],
            rows: r.devices.map((d) => [
              deviceLabel(d.kind),
              d.location,
              d.detail ?? "",
              d.installedOn ? fr(d.installedOn) : "Donnée manquante",
            ]),
          }
        : { kind: "para", text: "Aucun moyen de secours enregistré." },
      { kind: "heading", text: "Contrôles et visites" },
      table("controle"),
      { kind: "heading", text: "Exercices d'évacuation et consignes" },
      table("exercice_incendie"),
      { kind: "heading", text: "Travaux d'aménagement et de transformation" },
      works.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Date", width: 0.8 },
              { label: "Nature des travaux", width: 2 },
              { label: "Entreprise", width: 1.5 },
              { label: "Architecte ou technicien, observations", width: 2.4 },
            ],
            rows: works.map((e) => [
              fr(e.performedOn),
              e.title,
              e.organism ?? "Donnée manquante",
              [resultLabel(e.result), e.observations].filter(Boolean).join(". ") || "Aucune observation",
            ]),
          }
        : { kind: "para", text: "Aucuns travaux notés." },
      // Des nombres seulement : ce registre se montre, la liste des personnes reste dans ALTAIR (C06-153).
      { kind: "heading", text: "Personnes formées à la sécurité" },
      trained.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Formation", width: 3 },
              { label: "Personnes formées", width: 1.2, align: "right" },
              { label: "Dernière formation", width: 1.2 },
            ],
            rows: trained.map((t) => [t.label, String(t.people), fr(t.last)]),
          }
        : { kind: "para", text: "Aucune formation notée." },
      { kind: "space" },
      { kind: "para", size: 8, text: NOTE },
    ],
    {
      title: "Registre de sécurité",
      author: "ALTAIR",
      subject: est.name,
      footer: `${est.name} · Registre de sécurité`,
    },
  );
}

/** Registre des accidents bénins, avec la place des signatures. Chaque édition est tracée. */
export async function accidentsPdf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = (await listAccidents(ctx, establishmentId, dbx, PDF_ROWS)).reverse();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "accident.export",
    entityType: "establishment",
    entityId: est.id,
    after: { rows: rows.length },
  });
  const blocks: Block[] = [
    { kind: "title", text: "Registre des accidents du travail bénins" },
    { kind: "subtitle", text: `${titleOf(est)} · édité le ${fr(today)}` },
    { kind: "para", size: 8, text: ACCIDENT_NOTE },
  ];
  if (!rows.length) blocks.push({ kind: "para", text: "Aucun accident à montrer." });
  // La suite des numéros n'a pas de trou : ceux qui manquent ont été effacés après leur conservation, parfois tous (C06-361).
  const gone = (await lastRecordNo(establishmentId, dbx)) - rows.length;
  if (gone > 0)
    blocks.push({ kind: "para", size: 8, text: `Effacés après 5 ans de conservation : ${pluriel(gone, "accident")}.` });
  for (const a of rows) {
    const items = [
      `Personne blessée : ${a.personName}`,
      `Lieu : ${a.place}`,
      `Circonstances : ${a.circumstances}`,
      `Nature et siège des blessures : ${a.injury}`,
      `Soins donnés : ${a.care ?? "Donnée manquante"}`,
      `Soins donnés par : ${a.caregiver ?? "Donnée manquante"}`,
      `Témoin : ${a.witness ?? "aucun indiqué"}`,
      ...(a.cancelledAt ? [`Annulé le ${fr(todayParis(a.cancelledAt))} : ${a.cancelReason}`] : []),
    ];
    // Un accident et ses signatures restent sur la même page : une signature seule ne prouve rien.
    const lines = items.reduce((n, x) => n + x.split("\n").length - 1 + Math.ceil(x.length / 80), 0);
    blocks.push(
      {
        kind: "heading",
        text: `N° ${a.recordNo} · ${fr(a.occurredOn)} à ${a.occurredTime}${a.cancelledAt ? " · ANNULÉ" : ""}`,
        keep: 30 + lines * 14 + 115,
      },
      { kind: "list", items },
      {
        kind: "signatures",
        left: ["Signature de la personne qui a soigné"],
        right: ["Signature de la personne blessée"],
      },
    );
  }
  return renderPdf(blocks, {
    title: "Registre des accidents du travail bénins",
    author: "ALTAIR",
    subject: est.name,
    footer: `${est.name} · Confidentiel`,
  });
}
