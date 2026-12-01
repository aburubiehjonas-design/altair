"use client";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { createTopicAction, replyAction } from "./actions";

const area = "w-full rounded-[10px] border border-border px-3 py-2 text-base text-fg shadow-xs sm:text-sm";

export function TopicForm({ categories, modules, defaultCategory }: { categories: readonly { code: string; label: string; hint: string }[]; modules: { slug: string; label: string }[]; defaultCategory: string }) {
  return (
    <ActionForm action={createTopicAction} submit="Publier le sujet" pending="Publication…" className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-medium text-fg/90">Catégorie</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {categories.map((c) => (
            <label key={c.code} className="relative flex min-h-14 cursor-pointer items-start rounded-xl border border-border bg-surface px-3 py-2 text-sm hover:border-border-strong hover:bg-surface-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/50">
              <input type="radio" name="category" value={c.code} defaultChecked={c.code === defaultCategory} className="sr-only" />
              <span><span className="font-semibold text-fg">{c.label}</span><span className="block text-xs text-muted">{c.hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div><Label htmlFor="ft-title" required>Titre</Label><Input id="ft-title" name="title" required minLength={5} maxLength={140} placeholder="Ex. : Comment corriger un relevé de température ?" /></div>
      <div><Label htmlFor="ft-body" required>Votre message</Label><textarea id="ft-body" name="body" required minLength={10} maxLength={5000} rows={6} className={area} placeholder="Ce que vous voulez faire, ce que vous avez essayé, ou votre astuce pas à pas." /></div>
      <div><Label htmlFor="ft-module">Partie d&apos;ALTAIR (facultatif)</Label>
        <Select id="ft-module" name="module" defaultValue=""><option value="">Général</option>{modules.map((m) => <option key={m.slug} value={m.slug}>{m.label}</option>)}</Select>
      </div>
    </ActionForm>
  );
}

export function ReplyForm({ id }: { id: string }) {
  return (
    <ActionForm action={replyAction} hidden={{ id }} submit="Répondre" pending="Envoi…" reset>
      <Label htmlFor="ft-reply">Votre réponse</Label>
      <textarea id="ft-reply" name="body" required minLength={2} maxLength={4000} rows={4} className={area} placeholder="Expliquez pas à pas, citez l'écran concerné." />
    </ActionForm>
  );
}
