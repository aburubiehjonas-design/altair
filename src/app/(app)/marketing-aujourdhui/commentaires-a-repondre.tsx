import Link from "next/link";
import type { AccessContext } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { requestNow } from "@/lib/request-now";
import { logged } from "@/lib/fallback";
import { commentsWaiting } from "@/lib/services/marketing/social-engagement";

const LABEL = { instagram: "Instagram", facebook: "Facebook" } as const;

/** Commentaires Instagram et Facebook sans réponse : lus chez Meta après l'affichage de la page, rien si tout est réglé. */
export async function CommentairesARepondre({ ctx, establishmentId }: { ctx: AccessContext; establishmentId: string }) {
  const list = await commentsWaiting(ctx, establishmentId, requestNow()).catch(logged("commentaires-aujourdhui", []));
  return list
    .filter((x) => x.n)
    .map(({ network, n }) => (
      <Link
        key={network}
        href={`/${network}/commentaires?e=${establishmentId}`}
        className="mb-4 flex min-h-11 items-center rounded-card border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2"
        data-today-comments={network}
      >
        {LABEL[network]} : {pluriel(n!, "commentaire")} sans réponse
      </Link>
    ));
}
