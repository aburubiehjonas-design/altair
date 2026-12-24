import { trouveMots } from "@/lib/format/sans-accent";

/** Recherche d'un groupe d'établissements par son nom, un client, un restaurant ou un gérant (nom ou e-mail). */
export const groupMatches = (
  g: {
    name: string;
    establishments: readonly { name: string; organizationName: string }[];
    managers: readonly { displayName: string; email: string }[];
  },
  q: string,
): boolean =>
  trouveMots(
    [
      g.name,
      ...g.establishments.flatMap((e) => [e.organizationName, e.name]),
      ...g.managers.flatMap((m) => [m.displayName, m.email]),
    ].join(" "),
    q,
  );
