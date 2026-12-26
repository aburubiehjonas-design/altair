import { restorePostAction } from "@/app/(app)/reseaux-sociaux/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import type { CancelledPost } from "@/lib/services/marketing/social-remettre";
import { frLongDay } from "@/lib/social/rules";

/** Publications annulées depuis moins de deux jours : une erreur se rattrape sans tout refaire. */
export function CancelledPosts({ posts, today }: { posts: readonly CancelledPost[]; today: string }) {
  if (!posts.length) return null;
  return (
    <Card className="mt-4" data-cancelled-posts={posts.length}>
      <CardTitle hint="Remise, une publication attend votre accord avant de partir.">
        Annulées depuis moins de deux jours
      </CardTitle>
      <ul className="divide-y divide-border">
        {posts.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
            <div className="min-w-44 flex-1">
              <p className="font-semibold first-letter:uppercase">
                {frLongDay(p.day, today)} {p.time}
              </p>
              {p.caption && <p className="line-clamp-2 text-muted wrap-anywhere">{p.caption}</p>}
            </div>
            <ActionForm
              action={restorePostAction}
              hidden={{ id: p.id }}
              submit="Remettre"
              pending="…"
              className="space-y-0 max-sm:w-full"
              buttonClass={`${buttonClass("secondary")} pointer-coarse:h-11`}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
