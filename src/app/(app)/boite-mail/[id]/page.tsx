import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { MailboxError, getMailMessage } from "@/lib/services/core/mailbox";
import { DOC_STATUSES, docKindLabel, mailCategoryLabel } from "@/lib/mail/classify";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "E-mail" };
const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "full", timeStyle: "short" }).format(d);

export default async function MailMessagePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("mail.view");
  const m = await getMailMessage(s.ctx, (await params).id).catch((e) => {
    if (e instanceof MailboxError) notFound();
    throw e;
  });
  return (
    <>
      <PageHeader
        eyebrow={`ALTAIR Mail · ${m.mailbox}`}
        title={m.subject ?? "(sans objet)"}
        description={`De ${m.fromName ? `${m.fromName} <${m.fromEmail ?? ""}>` : (m.fromEmail ?? "expéditeur inconnu")} · ${when(m.receivedAt)}`}
        actions={
          <Link href="/boite-mail" className="text-sm text-accent hover:underline">
            ← Boîte de réception
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardTitle hint="Texte de l'e-mail (les images et la mise en forme ne sont pas affichées)">Message</CardTitle>
          <div className="mb-3 flex flex-wrap gap-2 text-xs text-muted">
            <Badge>{mailCategoryLabel(m.category)}</Badge>
            {m.toText && <span>À : {m.toText}</span>}
          </div>
          <pre
            className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed"
            data-body
          >
            {m.bodyText ?? m.snippet ?? "Message sans texte."}
          </pre>
        </Card>
        <Card className="min-w-0">
          <CardTitle hint={`${pluriel(m.attachmentCount, "pièce jointe")} dans l'e-mail`}>
            Pièces gardées dans ALTAIR
          </CardTitle>
          {!m.documents.length ? (
            <p className="text-sm text-muted">Aucune facture, devis ou attestation en PDF ou photo dans cet e-mail.</p>
          ) : (
            <ul className="space-y-3">
              {m.documents.map((d) => (
                <li key={d.id} className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm">
                  <p className="font-medium">
                    {docKindLabel(d.kind)} · {d.supplierName ?? "expéditeur"}
                  </p>
                  <p className="text-xs text-muted">
                    {d.fileName} · {d.amountTtc ? `${formatEUR(Money.of(d.amountTtc))} TTC` : "montant non lu"} ·{" "}
                    {DOC_STATUSES[d.status]}
                  </p>
                  <div className="mt-2 flex gap-3 text-xs">
                    <a
                      href={`/boite-mail/piece/${d.id}`}
                      target="_blank"
                      rel="noopener"
                      className="text-accent hover:underline"
                    >
                      Ouvrir
                    </a>
                    <Link href={`/boite-mail/factures?d=${d.id}`} className="text-accent hover:underline">
                      Vérifier et classer
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
