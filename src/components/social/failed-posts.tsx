import Link from "next/link";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { frLongDay } from "@/lib/social/rules";
import type { FailedPost } from "@/lib/services/marketing/social-suivi";

type Row = Pick<FailedPost, "id" | "status" | "caption" | "day" | "time" | "lastError">;
/** Une ligne par publication, avec sa raison : un toucher l'ouvre. */
function Rows({ posts, today, tone, sinon }: { posts: readonly Row[]; today: string; tone: string; sinon?: string }) {
  return (
    <ul className="divide-y divide-border">
      {posts.map((p) => (
        <li key={p.id}>
          <Link href={`/reseaux-sociaux/${p.id}`} className="block min-h-11 py-2.5 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold first-letter:uppercase">
                {frLongDay(p.day, today)} {p.time}
              </span>
              {p.status === "partiel" && <Badge tone="warning">Publiée en partie</Badge>}
            </span>
            {p.caption && <span className="block truncate text-muted">{p.caption}</span>}
            {(p.lastError ?? sinon) && (
              <span className={`mt-0.5 block wrap-anywhere ${tone}`}>{p.lastError ?? sinon}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Publications en échec, avec leur raison : un toucher ouvre la publication pour la corriger ou la relancer. */
export function FailedPosts({ posts, today }: { posts: readonly FailedPost[]; today: string }) {
  if (!posts.length) return null;
  return (
    <Card className="mb-4 scroll-mt-20" id="en-echec" data-failed-posts={posts.length}>
      <CardTitle hint="7 derniers jours.">En échec ({posts.length})</CardTitle>
      <Rows posts={posts} today={today} tone="text-danger" />
    </Card>
  );
}

/**
 * Programmées dont l'heure est passée (tour 88) : nouvel essai pendant une panne, accès Meta attendu, image à préparer. Ni
 * « à venir » ni « en échec », elles n'étaient montrées nulle part jusqu'à leur départ.
 */
export function WaitingPosts({ posts, today }: { posts: readonly Row[]; today: string }) {
  if (!posts.length) return null;
  return (
    <Card className="mb-4" data-waiting-posts={posts.length}>
      <CardTitle hint="ALTAIR réessaie tout seul, puis vous prévient si l'envoi échoue.">
        En attente d&apos;envoi ({posts.length})
      </CardTitle>
      <Rows posts={posts} today={today} tone="text-warning" sinon="Elle part au prochain passage d'ALTAIR." />
    </Card>
  );
}

/** À venir, avec un point à relire (tour 93) : ces remarques étaient calculées, mais plus aucun écran ne les montrait. */
export function PostsToCheck({ posts, today }: { posts: readonly (Row & { warnings: string[] })[]; today: string }) {
  const flagged = posts.filter((p) => p.warnings.length);
  if (!flagged.length) return null;
  return (
    <Card className="mb-4" data-posts-to-check={flagged.length}>
      <CardTitle hint="Rien n'est bloqué : elles partiront à l'heure prévue.">
        À relire avant parution ({flagged.length})
      </CardTitle>
      <Rows posts={flagged.map((p) => ({ ...p, lastError: p.warnings.join(" ") }))} today={today} tone="text-warning" />
    </Card>
  );
}

/** Parues puis introuvables sur le réseau (tour 92) : retirées là-bas, par quelqu'un ou par Meta. */
export function RemovedPosts({
  posts,
  today,
  reseau,
}: {
  posts: readonly Omit<Row, "lastError">[];
  today: string;
  reseau: string;
}) {
  if (!posts.length) return null;
  return (
    <Card className="mb-4" data-removed-posts={posts.length}>
      <CardTitle hint={`Retirées sur ${reseau}, ou compte relié changé depuis leur parution.`}>
        Plus visibles sur {reseau} ({posts.length})
      </CardTitle>
      <Rows posts={posts.map((p) => ({ ...p, lastError: null }))} today={today} tone="text-muted" />
    </Card>
  );
}
