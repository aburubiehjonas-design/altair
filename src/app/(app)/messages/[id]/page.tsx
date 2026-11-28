import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { MessagingError, getConversation } from "@/lib/services/messaging";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { AutoRefresh } from "../auto-refresh";
import { Composer } from "../composer";
import { leaveConversationAction } from "../actions";

export const metadata: Metadata = { title: "Conversation" };
const fmt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("messages.use");
  const { id } = await params;
  let c;
  try { c = await getConversation(s.ctx, id); } catch (e) { if (e instanceof MessagingError) notFound(); throw e; }
  return (
    <div className="mx-auto max-w-3xl">
      <AutoRefresh seconds={8} />
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <Link href="/messages" className="text-xs text-muted hover:text-fg">← Messages</Link>
          <h1 className="mt-1 text-lg font-semibold">{c.title}</h1>
          {c.isGroup && <p className="text-xs text-muted">{c.members.map((m) => m.name).join(", ")}</p>}
        </div>
        {c.isGroup && <ActionForm action={leaveConversationAction} hidden={{ conversationId: c.id }} submit="Quitter le groupe" confirm="Quitter ce groupe ? Vous ne verrez plus ses messages." className="space-y-0" buttonClass="rounded-md border border-border px-2.5 py-1 text-xs text-muted hover:text-fg" />}
      </div>
      {!c.messages.length && <p className="py-10 text-center text-sm text-muted">Aucun message. Écrivez le premier.</p>}
      <ol className="space-y-2" aria-label="Messages">
        {c.messages.map((m, i) => {
          const prev = c.messages[i - 1];
          const showAuthor = !m.mine && c.isGroup && prev?.userId !== m.userId;
          return (
            <li key={m.id} className={cn("flex flex-col", m.mine ? "items-end" : "items-start")}>
              {showAuthor && <span className="mb-0.5 px-1 text-[11px] text-muted">{m.author}</span>}
              <div className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm", m.mine ? "rounded-br-sm bg-accent text-white" : "rounded-bl-sm border border-border bg-surface")}>{m.body}</div>
              <time dateTime={m.createdAt.toISOString()} className="mt-0.5 px-1 text-[10px] text-muted">{fmt(m.createdAt)}</time>
            </li>
          );
        })}
      </ol>
      <Composer conversationId={c.id} />
    </div>
  );
}
