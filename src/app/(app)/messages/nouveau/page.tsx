import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { contacts } from "@/lib/services/messaging";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { startConversationAction } from "../actions";

export const metadata: Metadata = { title: "Nouveau message" };

export default async function NewConversation({ searchParams }: { searchParams: Promise<{ a?: string }> }) {
  const s = await requirePage("messages.use");
  const { a } = await searchParams;
  const people = await contacts(s.ctx);
  const teams = [...new Set(people.map((p) => p.team ?? "Direction et autres"))];
  return (
    <>
      <PageHeader eyebrow="Messages" title="Nouveau message" actions={<Link href="/messages" className="inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Annuler</Link>} />
      {!people.length ? <EmptyState title="Personne à qui écrire">Vos collègues apparaîtront ici dès que leur accès salarié sera ouvert (Équipe › fiche › Accès salarié).</EmptyState> : (
        <Card className="max-w-2xl">
          <ActionForm action={startConversationAction} submit="Envoyer" pending="Envoi…">
            <fieldset>
              <legend className="mb-2 text-[13px] font-medium text-fg/90">Destinataires (plusieurs = groupe)</legend>
              <div className="space-y-3">
                {teams.map((t) => (
                  <div key={t}>
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{t}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {people.filter((p) => (p.team ?? "Direction et autres") === t).map((p) => (
                        <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 text-sm text-fg hover:border-border-strong has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                          <input type="checkbox" name="userIds" value={p.id} defaultChecked={p.id === a} className="accent-[var(--color-accent)]" />
                          <span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-[11px] text-muted">{p.team ? "" : ROLE_LABEL[p.role]}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
            <div><Label htmlFor="title">Nom du groupe</Label><Input id="title" name="title" maxLength={80} placeholder="Facultatif, ex. Cuisine du soir" /></div>
            <div><Label htmlFor="first">Message</Label><textarea id="first" name="body" rows={3} maxLength={2000} className="w-full rounded-[10px] border border-border px-3 py-2 text-sm text-fg shadow-xs" /></div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
