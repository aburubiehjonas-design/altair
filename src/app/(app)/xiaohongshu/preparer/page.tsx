import { versionXhs } from "@/lib/marketing/version-vue";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { notFound } from "next/navigation";
import { requestNow } from "@/lib/request-now";
import { addDaysIso, parisDay, parisTime } from "@/lib/social/rules";
import { XiaohongshuError } from "@/lib/services/marketing/xiaohongshu-commun";
import { getXhsPost, xhsComposer } from "@/lib/services/marketing/xiaohongshu";
import { XhsNotLinked, xhsScope, type SP } from "@/components/xiaohongshu/shared";
import { XhsComposer } from "@/components/xiaohongshu/composer";
import { EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Préparer · Xiaohongshu" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.manage");
  const sp = await searchParams;
  const { est, picker } = await xhsScope(s, sp, "/xiaohongshu/preparer");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const now = requestNow(),
    today = parisDay(now);
  const editing =
    typeof sp.p === "string"
      ? await getXhsPost(s.ctx, sp.p).catch((e: unknown) => {
          if (e instanceof XiaohongshuError || e instanceof PermissionDeniedError) notFound();
          throw e;
        })
      : null;
  if (editing && (editing.establishmentId !== est.id || !["a_valider", "prete"].includes(editing.status))) notFound();
  const data = await xhsComposer(s.ctx, est.id, now);
  const past = editing && editing.scheduledAt < now;
  return (
    <>
      <PageHeader
        title={editing ? "Modifier la publication" : "Préparer une publication"}
        description="Choisissez le sujet : le texte chinois et les hashtags se remplissent seuls."
        actions={editing ? undefined : picker}
      />
      <XhsNotLinked linked={data.profile.linked} name={est.name} />
      <XhsComposer
        key={`${est.id}:${editing?.id ?? "new"}`}
        establishmentId={est.id}
        facts={data.facts}
        dishes={data.dishes}
        menus={data.menus}
        photos={data.photos}
        photosTotal={data.photosTotal}
        nowIso={now.toISOString()}
        today={today}
        initial={
          editing
            ? {
                id: editing.id,
                vue: versionXhs(editing),
                kind: editing.kind,
                label: editing.label,
                title: editing.title,
                body: editing.body,
                french: editing.french,
                tags: editing.hashtags,
                media: editing.mediaIds,
                day: past ? addDaysIso(today, 1) : parisDay(editing.scheduledAt),
                time: parisTime(editing.scheduledAt),
              }
            : null
        }
      />
    </>
  );
}
