import { Paperclip } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listInbox, listMailAccounts } from "@/lib/services/core/mailbox";
import { MAIL_CATEGORIES, mailCategoryLabel } from "@/lib/mail/classify";
import { Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Boîte mail" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const TONE: Record<string, "success" | "warning" | "neutral" | "danger"> = {
  facture: "warning",
  devis: "neutral",
  attestation: "success",
  reservation: "success",
  commande: "neutral",
  autre: "neutral",
};

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("mail.view");
  const sp = await searchParams;
  const accounts = await listMailAccounts(s.ctx);
  const accountId = accounts.some((a) => a.id === one(sp.boite)) ? one(sp.boite) : null;
  const category = MAIL_CATEGORIES.some((c) => c.code === one(sp.c)) ? one(sp.c) : null;
  const inbox = await listInbox(s.ctx, { accountId, category, page: Number(one(sp.p) ?? 1) || 1 });
  const qs = (p: number) =>
    `/boite-mail?${new URLSearchParams({ ...(accountId ? { boite: accountId } : {}), ...(category ? { c: category } : {}), p: String(p) })}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Mail"
        title="Boîte de réception"
        description="Les e-mails de toutes vos boîtes Gmail reliées, au même endroit, triés automatiquement (factures, devis, attestations, réservations, commandes). Lecture seule : rien n'est modifié ni supprimé dans Gmail."
        actions={
          hasPermission(s.ctx, "mail.manage") ? (
            <Link href="/boite-mail/boites" className={buttonClass("secondary")}>
              Relier une boîte
            </Link>
          ) : undefined
        }
      />
      {!accounts.length ? (
        <EmptyState
          title="Aucune boîte reliée"
          action={
            hasPermission(s.ctx, "mail.manage") ? (
              <Link href="/boite-mail/boites" className={buttonClass()}>
                Relier une boîte Gmail
              </Link>
            ) : undefined
          }
        >
          Reliez votre boîte Gmail en un clic : ALTAIR lit les e-mails reçus, repère les factures et les attestations et
          vous les propose à vérifier.
        </EmptyState>
      ) : (
        <Card>
          <form method="get" action="/boite-mail" className="mb-4 flex flex-wrap items-end gap-2">
            {accounts.length > 1 && (
              <label className="text-xs text-muted">
                Boîte
                <select
                  name="boite"
                  defaultValue={accountId ?? ""}
                  className="mt-1 block h-10 rounded-btn border border-border px-3 text-sm text-fg shadow-xs"
                >
                  <option value="">Toutes</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.email}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-xs text-muted">
              Type
              <select
                name="c"
                defaultValue={category ?? ""}
                className="mt-1 block h-10 rounded-btn border border-border px-3 text-sm text-fg shadow-xs"
              >
                <option value="">Tous</option>
                {MAIL_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Filtrer
            </button>
            <span className="ml-auto text-xs text-muted">
              {pluriel(inbox.total, "e-mail")} · {inbox.unread} non lu(s) dans ALTAIR
            </span>
          </form>
          {!inbox.rows.length ? (
            <p className="text-sm text-muted">
              Aucun e-mail pour ce filtre. La première lecture couvre les 30 derniers jours, puis toutes les 30 minutes.
            </p>
          ) : (
            <ul className="divide-y divide-border/60" data-inbox>
              {inbox.rows.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/boite-mail/${m.id}`}
                    className="flex min-w-0 flex-col gap-1 py-3 hover:bg-surface-2 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <span className={`min-w-0 truncate text-sm sm:w-56 ${m.readAt ? "text-muted" : "font-semibold"}`}>
                      {m.fromName ?? m.fromEmail ?? "Expéditeur inconnu"}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <span className={m.readAt ? "" : "font-semibold"}>{m.subject ?? "(sans objet)"}</span>{" "}
                      <span className="text-muted">— {m.snippet}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
                      {m.category !== "autre" && <Badge tone={TONE[m.category]}>{mailCategoryLabel(m.category)}</Badge>}
                      {m.attachmentCount > 0 && (
                        <span title="Pièces jointes">
                          <Paperclip aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {m.attachmentCount}
                        </span>
                      )}
                      {accounts.length > 1 && <span className="hidden lg:inline">{m.mailbox}</span>}
                      <span className="num">{when(m.receivedAt)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {inbox.pages > 1 && (
            <nav aria-label="Pages" className="mt-4 flex flex-wrap gap-1">
              {Array.from({ length: inbox.pages }, (_, i) => i + 1).map((p) => (
                <Link
                  key={p}
                  href={qs(p)}
                  aria-current={p === inbox.page ? "page" : undefined}
                  className={`rounded-btn border px-3 py-1 text-sm ${p === inbox.page ? "border-accent bg-accent-soft font-semibold text-accent" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}
                >
                  {p}
                </Link>
              ))}
            </nav>
          )}
        </Card>
      )}
    </>
  );
}
