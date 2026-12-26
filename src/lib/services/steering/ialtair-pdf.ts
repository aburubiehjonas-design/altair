import { type DB, db as defaultDb } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import { frDate } from "@/lib/format/date-heure";
import { type Bloc, valeur } from "@/lib/ialtair/reponse";
import { HONNETE, majuscule } from "@/lib/ialtair/texte";
import type { ModuleView } from "@/lib/modules/packs";
import { lireConversation } from "@/lib/services/steering/ialtair-conversations";

const CERTITUDE = { sure: null, partielle: "Données partielles", absente: "Donnée manquante" } as const;

function blocs(b: Bloc): Block[] {
  const chiffree = !!b.chiffres?.length || !!b.sources?.length;
  const portee = [b.portee, chiffree ? CERTITUDE[b.certitude] : null].filter(Boolean).join(" · ");
  const comparaisons = (b.chiffres ?? []).some((c) => c.avant || c.an);
  const t = b.tableau;
  return [
    { kind: "heading", text: b.titre, keep: 60 },
    ...(portee ? [{ kind: "para" as const, size: 8.5, text: portee }] : []),
    { kind: "para", text: b.texte },
    ...(b.points?.length ? [{ kind: "list" as const, items: [...b.points] }] : []),
    ...(b.chiffres?.length
      ? [
          {
            kind: "table" as const,
            size: 9,
            columns: [
              { label: "Chiffre", width: 40 },
              { label: "Valeur", width: 22, align: "right" as const },
              ...(comparaisons ? [{ label: "Comparaison", width: 38 }] : []),
            ],
            rows: b.chiffres.map((c) => [
              c.figure.label,
              majuscule(valeur(c.figure)),
              ...(comparaisons
                ? [
                    [
                      c.avant && `${c.avantDit ?? "Avant"} : ${valeur(c.avant)}`,
                      c.an && `${c.anDit ?? "Un an avant"} : ${valeur(c.an)}`,
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  ]
                : []),
            ]),
          },
        ]
      : []),
    ...(b.constats?.length
      ? [
          {
            kind: "list" as const,
            items: b.constats.map(
              (c) =>
                `${c.titre} : ${c.texte}${c.impact && c.impact.value !== null ? ` ${c.impact.label} : ${valeur(c.impact)}.` : ""}`,
            ),
          },
        ]
      : []),
    ...(t?.lignes.length
      ? [
          ...(t.titre ? [{ kind: "para" as const, bold: true, text: t.titre }] : []),
          {
            kind: "table" as const,
            size: 8.5,
            columns: t.colonnes.map((label, i) => ({
              label,
              width: i === 0 ? 30 : 20,
              ...(t.nombres?.includes(i) ? { align: "right" as const } : {}),
            })),
            rows: t.lignes,
          },
          ...(t.reste ? [{ kind: "para" as const, size: 8.5, text: t.reste }] : []),
        ]
      : []),
    ...(b.aSavoir?.length ? [{ kind: "para" as const, size: 9, text: `À savoir : ${b.aSavoir.join(" ")}` }] : []),
    ...(b.sources?.length
      ? [{ kind: "para" as const, size: 8.5, text: `Sources dans ALTAIR : ${b.sources.join(" ; ")}` }]
      : []),
  ];
}

/**
 * Une réponse d'IA.LTAIR en PDF, pour les applications des stores où la page ne s'imprime pas. Relue comme à l'écran :
 * seulement les conversations de la personne, avec ses accès d'aujourd'hui.
 */
export async function reponsePdf(
  ctx: AccessContext,
  ids: { conversation: string; reponse: string },
  view: ModuleView,
  org: string,
  dbx: DB = defaultDb,
): Promise<{ bytes: Uint8Array; fileName: string } | null> {
  const { messages } = await lireConversation(ctx, ids.conversation, view, dbx);
  const i = messages.findIndex((m) => m.id === ids.reponse);
  const m = messages[i];
  if (!m?.reponse) return null;
  const question = majuscule(messages[i - 1]?.texte || "Réponse d'IA.LTAIR");
  const bytes = await renderPdf(
    [
      { kind: "title", text: question },
      { kind: "subtitle", text: `IA.LTAIR · ${org} · ${frDate(m.le)}` },
      ...m.reponse.blocs.flatMap(blocs),
      { kind: "space", size: 8 },
      { kind: "para", size: 8.5, text: HONNETE },
    ],
    { title: question, author: org, footer: `${org} · IA.LTAIR` },
  );
  return { bytes, fileName: `IA.LTAIR ${frDate(m.le).replaceAll("/", "-")}.pdf` };
}
