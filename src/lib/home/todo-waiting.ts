/**
 * Accueil « À faire », suite (audit 360°, chantier 08, tour 23) : ce que la cloche ou la page d'un module annonçait déjà et
 * que l'accueil taisait. Thermomètres à vérifier, publications en échec ou à valider, groupes à valider, réponses publiées
 * à corriger. Règles pures, une ligne par sorte et par restaurant.
 */
import { tallyTitle, type TodoTask } from "@/lib/home/todo";

type Place = { id: string; name: string | null };
type Words = { one: string; many: string; end: string };

const line = (
  key: string,
  n: number,
  words: Words,
  place: Place,
  rest: Pick<TodoTask, "module" | "level" | "href" | "action" | "minutes"> & { detail: string },
): TodoTask => {
  const tally = { key, n, ...words };
  return {
    ...rest,
    key: `${key}-${place.id}`,
    title: tallyTitle(tally),
    tally,
    detail: [rest.detail, place.name].filter(Boolean).join(" · "),
    date: null,
    amount: null,
    ...(place.name ? { place: place.name } : {}),
  };
};
const names = (list: readonly string[]) => list.slice(0, 3).join(", ") + (list.length > 3 ? "…" : "");

/**
 * Thermomètres à vérifier (un mois passé, ou jamais) et thermomètres qui mesurent faux. Un thermomètre ajouté depuis moins
 * d'un jour n'est pas encore rappelé, comme pour la notification.
 */
export function fromThermometers(
  rows: readonly { name: string; status: string; createdAt: Date }[],
  now: Date,
  place: Place,
): TodoTask[] {
  const known = rows.filter((r) => r.createdAt.getTime() < now.getTime() - 86_400_000);
  const wrong = known.filter((r) => r.status === "non_fiable"),
    due = known.filter((r) => r.status === "a_verifier");
  const base = { module: "haccp" as const, href: `/haccp/thermometres?e=${place.id}`, action: "Vérifier" };
  return [
    ...(wrong.length
      ? [
          line(
            "haccp-thermometre-faux",
            wrong.length,
            { one: "Thermomètre", many: "Thermomètres", end: " à recaler ou à remplacer" },
            place,
            {
              ...base,
              level: "urgent",
              minutes: 5 * wrong.length,
              detail: `${names(wrong.map((r) => r.name))} · les relevés faits avec ne sont pas fiables`,
            },
          ),
        ]
      : []),
    ...(due.length
      ? [
          line(
            "haccp-thermometre",
            due.length,
            { one: "Thermomètre", many: "Thermomètres", end: " à vérifier" },
            place,
            {
              ...base,
              level: "semaine",
              minutes: 5 * due.length,
              detail: `${names(due.map((r) => r.name))} · eau glacée, 3 minutes`,
            },
          ),
        ]
      : []),
  ];
}

/** Marketing : ce qui attend une personne dans un restaurant. */
export function fromMarketingWaiting(
  w: {
    /** Publications en échec, avec la page où les corriger. */
    failed: { count: number; href: string } | null;
    /** Publications qui attendent un accord, la plus proche d'abord : le lien l'ouvre. */
    toApprove: readonly { id: string }[];
    groups: number;
    broken: number;
  },
  place: Place,
): TodoTask[] {
  const out: TodoTask[] = [];
  const own = { module: "marketing" as const };
  if (w.groups)
    out.push(
      line("marketing-groupes", w.groups, { one: "Groupe", many: "Groupes", end: " à valider sous 48 h" }, place, {
        ...own,
        level: "urgent",
        minutes: 5 * w.groups,
        detail: "à confirmer sur le site du Club",
        href: `/groupes?e=${place.id}`,
        action: "Voir",
      }),
    );
  if (w.broken)
    out.push(
      line(
        "marketing-reponses",
        w.broken,
        { one: "Réponse publiée", many: "Réponses publiées", end: " à corriger" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * w.broken,
          detail: "un prénom n'a pas été rempli, les clients le voient",
          href: `/reputation/reponses?e=${place.id}`,
          action: "Corriger",
        },
      ),
    );
  if (w.failed)
    out.push(
      line("marketing-echecs", w.failed.count, { one: "Publication", many: "Publications", end: " en échec" }, place, {
        ...own,
        level: "semaine",
        minutes: 5 * w.failed.count,
        detail: "à corriger ou à relancer",
        href: w.failed.href,
        action: "Corriger",
      }),
    );
  if (w.toApprove.length)
    out.push(
      line(
        "marketing-a-valider",
        w.toApprove.length,
        { one: "Publication", many: "Publications", end: " à valider" },
        place,
        {
          ...own,
          level: "semaine",
          minutes: 2 * w.toApprove.length,
          detail: "rien ne part sans votre accord",
          href: `/reseaux-sociaux/${w.toApprove[0]!.id}`,
          action: "Valider",
        },
      ),
    );
  return out;
}
