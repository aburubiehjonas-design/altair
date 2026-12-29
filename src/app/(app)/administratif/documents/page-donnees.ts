/** Recherche et choix de dépôt de la page Administratif › Documents, sans affichage (découpée au tour 124 de l'audit 360°, chantier 12). */
import { isSafetyReport } from "@/lib/admin/safety";
import { motsDe } from "@/lib/administratif/mots-cherches";
import { FAMILIES, pieceByCode } from "@/lib/administratif/catalogue";
import { type AdminDoc, type PieceView } from "@/lib/services/administratif/administratif-board";
import { type DocumentExtra } from "@/lib/services/administratif/administratif-documents";
import { listDocuments } from "@/lib/services/finance/business-docs-lecture";
import { plain } from "@/lib/administratif/read-document";

type Archived = Awaited<ReturnType<typeof listDocuments>>["rows"][number];
type Named = { id: string; title: string; fileName: string | null; party: string | null; reference: string | null };

/** Pièces et archives qui répondent à la recherche, par leur fiche ou par le texte de leur fichier. */
export function searchDocuments({
  all,
  archives,
  words,
  inside,
  extras,
}: {
  all: readonly PieceView[];
  archives: readonly Archived[];
  words: readonly string[];
  /** Mots trouvés dans le fichier de chaque document. */ inside: ReadonlyMap<string, Set<string>>;
  extras: ReadonlyMap<string, DocumentExtra>;
}) {
  // Sans recherche, tout répond : 1 500 fiches étaient mises en minuscules sans accent pour rien à chaque ouverture (C10-143).
  if (!words.length) return { found: [...all], foundArchives: [...archives], byContent: [] };
  const matches = (...texts: (string | null | undefined)[]) => {
    const t = plain(texts.filter(Boolean).join(" "));
    return words.every((w) => t.includes(w));
  };
  const named = (d: Named) => [d.title, d.fileName, d.party, d.reference, extras.get(d.id)?.notes];
  /** « Assurance Dupont » : un mot peut être dans la fiche, l'autre dans le fichier. */
  const reads = (d: Named, ...more: string[]) => {
    const has = inside.get(d.id),
      t = plain([...named(d), ...more].filter(Boolean).join(" "));
    return !!has && words.every((w) => has.has(w) || t.includes(w));
  };
  const pieceNamed = (x: PieceView) => matches(x.label, x.hint, motsDe(x.code), ...x.docs.flatMap(named));
  const found = all.filter((x) => pieceNamed(x) || x.docs.some((d) => reads(d, x.label, x.hint)));
  const foundArchives = archives.filter((d) => matches(...named(d)) || reads(d));
  // Pourquoi un document sort alors que son nom ne dit rien du mot cherché.
  const byContent = [
    ...found.flatMap((x) => (pieceNamed(x) ? [] : x.docs.filter((d) => reads(d, x.label, x.hint)))),
    ...foundArchives.filter((d) => !matches(...named(d))),
  ];
  return { found, foundArchives, byContent };
}

const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Choix du formulaire de dépôt : le document libre à renouveler d'abord, puis les pièces à déposer de chaque famille. */
export const familiesToDeposit = (
  pieces: readonly PieceView[],
  free: PieceView | undefined,
  due: AdminDoc | undefined,
  today: string,
) => [
  ...(free
    ? [
        {
          label: "À renouveler",
          pieces: [
            {
              code: free.code,
              label: free.label,
              many: false,
              // Contrôle rangé en document libre (monte-charge…) : son résultat va aussi au registre (C06-431).
              control: free.docs.some((d) => d.category === "controle"),
              docs: free.docs.filter((d) => d.fileName).map((d) => ({ id: d.id, label: d.title })),
            },
          ],
        },
      ]
    : []),
  ...FAMILIES.map((f) => ({
    label: f.label,
    pieces: pieces
      .filter((x) => x.family === f.code && (x.source === "document" || x.source === "registre"))
      .map((x) => ({
        code: x.code,
        label: x.label,
        many: !!pieceByCode(x.code)?.many,
        notedOn: x.notedOn,
        ages: !!pieceByCode(x.code)?.maxAgeDays,
        control: isSafetyReport(pieceByCode(x.code)?.slots ?? []),
        replace: x.docs.some((d) => d.id === due?.id) ? due?.id : undefined,
        docs: x.docs.map((d) => ({
          id: d.id,
          issued: d.issuedOn ?? undefined,
          expires: d.expiresOn ?? undefined,
          until: d.fileName && d.expiresOn && d.expiresOn >= today ? d.expiresOn : undefined,
          label: `${d.fileName ?? d.title}, ${d.expiresOn ? `échéance ${fr(d.expiresOn)}` : d.issuedOn ? `du ${fr(d.issuedOn)}` : `déposé le ${fr(d.createdOn)}`}`,
        })),
      })),
  })).filter((f) => f.pieces.length),
];
