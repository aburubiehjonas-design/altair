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
          <h1 className="mt-1 text-[22px] font-bold leading-tight tracking-[-0.02em] text-fg">{c.title}</h1>
          {c.isGroup && <p className="text-xs text-muted">{c.members.map((m) => m.name).join(", ")}</p>}
        </div>
        {c.isGroup && <ActionForm action={leaveConversationAction} hidden={{ conversationId: c.id }} submit="Quitter le groupe" confirm="Quitter ce groupe ? Vous ne verrez plus ses messages." className="space-y-0" buttonClass="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-50" />}
      </div>
      {!c.messages.length && <p className="rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface/60 px-6 py-10 text-center text-sm text-muted">Aucun message. Écrivez le premier.</p>}
      <ol className="space-y-2" aria-label="Messages">
        {c.messages.map((m, i) => {
          const prev = c.messages[i - 1];
          const showAuthor = !m.mine && c.isGroup && prev?.userId !== m.userId;
          return (
            <li key={m.id} className={cn("flex flex-col", m.mine ? "items-end" : "items-start")}>
              {showAuthor && <span className="mb-0.5 px-1 text-[11px] font-medium text-muted">{m.author}</span>}
              <div className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm", m.mine ? "rounded-br-sm bg-accent text-white shadow-xs" : "rounded-bl-sm border border-border bg-surface text-fg shadow-xs")}>{m.body}</div>
              <time dateTime={m.createdAt.toISOString()} className="mt-1 px-1 text-[11px] text-muted">{fmt(m.createdAt)}</time>
            </li>
          );
        })}
      </ol>
      <Composer conversationId={c.id} />
    </div>
  );
}
