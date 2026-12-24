import Link from "next/link";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { frLongDay } from "@/lib/social/rules";
import type { FailedPost } from "@/lib/services/marketing/social-suivi";

/** Publications en échec, avec leur raison : un toucher ouvre la publication pour la corriger ou la relancer. */
export function FailedPosts({ posts, today }: { posts: readonly FailedPost[]; today: string }) {
  if (!posts.length) return null;
  return (
    <Card className="mb-4 scroll-mt-20" id="en-echec" data-failed-posts={posts.length}>
      <CardTitle hint="7 derniers jours.">En échec ({posts.length})</CardTitle>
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
              {p.lastError && <span className="mt-0.5 block text-danger wrap-anywhere">{p.lastError}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
