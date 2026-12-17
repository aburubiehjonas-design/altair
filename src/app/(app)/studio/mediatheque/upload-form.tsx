"use client";
import { startTransition, useActionState, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { IDLE } from "@/components/ui/action-form";
import { uploadMediaAction } from "./actions";

/** Envoi d'une photo : réduite dans le navigateur (photo de téléphone), puis rangée avec un titre et des mots-clés. */
export function MediaUploadForm({ establishments }: { establishments: { id: string; name: string }[] }) {
  const [s, action, pending] = useActionState(uploadMediaAction, IDLE);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_auto] lg:items-end [&>div]:min-w-0"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const file = fd.get("photo");
        if (file instanceof File && file.size) {
          setBusy(true);
          try {
            const small = await shrinkPhoto(file);
            fd.set("photo", new File([small], file.name, { type: small.type || "image/jpeg" }));
          } catch {
            /* envoi tel quel */
          }
          setBusy(false);
        }
        startTransition(() => action(fd));
        form.current?.reset();
      }}
    >
      <div>
        <Label htmlFor="md-photo" required>
          Photo
        </Label>
        <label className="flex h-10 min-w-0 cursor-pointer items-center gap-2 overflow-hidden rounded-btn border border-dashed border-border-strong bg-surface px-3 text-sm text-muted hover:border-accent hover:bg-accent-soft/40">
          <ImagePlus size={16} aria-hidden />
          <input
            id="md-photo"
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            className="min-w-0 flex-1 cursor-pointer text-xs text-muted file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-surface-2 file:px-2 file:py-1 file:text-xs file:font-semibold file:text-fg"
          />
        </label>
      </div>
      <div>
        <Label htmlFor="md-title">Titre</Label>
        <Input id="md-title" name="title" maxLength={120} placeholder="Ex. Terrasse au coucher du soleil" />
      </div>
      <div>
        <Label htmlFor="md-tags">Mots-clés</Label>
        <Input id="md-tags" name="tags" placeholder="salle, terrasse, équipe" />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {establishments.length > 1 && (
          <div>
            <Label htmlFor="md-est">Pour</Label>
            <Select id="md-est" name="establishmentId" defaultValue="" className="w-full sm:w-44">
              <option value="">Tous les établissements</option>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <button
          type="submit"
          disabled={pending || busy}
          className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
        >
          {busy ? "Réduction…" : pending ? "Envoi…" : "Ajouter"}
        </button>
      </div>
      <div aria-live="polite" className="sm:col-span-2 lg:col-span-4 empty:hidden">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
