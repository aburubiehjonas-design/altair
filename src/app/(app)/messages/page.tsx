import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { getMessageEmails, listConversations } from "@/lib/services/messaging";
import { ActionForm } from "@/components/ui/action-form";
import { messageEmailsAction } from "./actions";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { AutoRefresh } from "./auto-refresh";

export const metadata: Metadata = { title: "Messages" };
const when = (d: Date) => {
  const paris = (x: Date) => x.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  return paris(d) === paris(new Date()) ? d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" });
};

export default async function Messages() {
  const s = await requirePage("messages.use");
  const [list, emails] = await Promise.all([listConversations(s.ctx), getMessageEmails(s.ctx)]);
  return (
    <>
      <AutoRefresh seconds={15} />
      <PageHeader eyebrow="Équipe" title="Messages" description="Échangez avec vos collègues, à deux ou en groupe." actions={<Link href="/messages/nouveau" className={buttonClass()}>Nouveau message</Link>} />
      {!list.length ? <EmptyState title="Aucune conversation" action={<Link href="/messages/nouveau" className={buttonClass()}>Écrire à un collègue</Link>}>Démarrez une conversation avec un collègue ou créez un groupe (par exemple toute la cuisine).</EmptyState> : (
        <Card className="max-w-3xl p-0!">
          <ul className="divide-y divide-border [&>li:first-child>a]:rounded-t-[15px] [&>li:last-child>a]:rounded-b-[15px]">
            {list.map((c) => (
              <li key={c.id}>
                <Link href={`/messages/${c.id}`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-surface-2/50">
                  <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{c.isGroup ? <Users className="h-4 w-4" /> : c.title.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2"><span className={cn("truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{c.title}</span>{c.last && <span className="shrink-0 text-[11px] text-muted">{when(c.last.at)}</span>}</span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-xs", c.unread ? "text-fg" : "text-muted")}>{c.last ? `${c.last.mine ? "Vous" : c.isGroup ? c.last.author.split(" ")[0] : ""}${c.last.mine || c.isGroup ? " : " : ""}${c.last.body}` : "Aucun message"}</span>
                      {c.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[10px] font-semibold text-white" aria-label={`${c.unread} non lu(s)`}>{c.unread}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="mt-4 max-w-3xl text-xs text-muted" data-message-emails={emails ? "on" : "off"}>
        <ActionForm action={messageEmailsAction} hidden={{ on: emails ? "0" : "1" }} className="flex flex-wrap items-center gap-3 space-y-0"
          submit={emails ? "Ne plus me prévenir par e-mail" : "Me prévenir par e-mail"} buttonClass="inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">
          <span>{emails ? "Un message non lu depuis 30 minutes vous est signalé par e-mail (de 7 h à 22 h, sans son contenu)." : "Vous n'êtes pas prévenu(e) par e-mail des messages non lus."}</span>
        </ActionForm>
      </div>
    </>
  );
}
