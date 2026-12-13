import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getKit, kitPublicUrl } from "@/lib/services/influencers";
import { MAX_KIT_PHOTOS } from "@/lib/influence/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { kitPitchAction, removeKitPhotoAction, shareKitAction } from "../actions";
import { CopyField } from "../copy-field";
import { PhotoUpload } from "./photo-upload";

export const metadata: Metadata = { title: "Kit presse" };

const btn = "inline-flex h-11 items-center rounded-[10px] bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";

/** Kit presse (v0.383) : tout est repris des autres modules ; un bouton pour partager le lien. */
export default async function KitPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const kit = await getKit(s.ctx, est.id);
  const i = kit.info;
  const rows: { label: string; value: string | null; fix: string }[] = [
    { label: "Adresse", value: i.address || null, fix: "/administration" },
    { label: "Téléphone", value: i.phone || null, fix: "/referencement" },
    { label: "Site", value: i.website || null, fix: "/referencement" },
    { label: "Instagram", value: i.instagram ? `@${i.instagram}` : null, fix: "/referencement" },
    { label: "Carte", value: i.menuUrl ? "En ligne" : null, fix: "/ma-carte" },
    { label: "Logo", value: i.hasLogo ? "Oui" : null, fix: "/reputation/lien" },
  ];
  return (
    <>
      <PageHeader eyebrow={`Influenceurs · ${est.name}`} title="Kit presse"
        actions={kit.shared ? <a href={`/kit/${kit.token}`} target="_blank" rel="noopener" className="text-sm font-semibold text-accent hover:underline">Voir</a> : undefined} />
      <Card className="mb-5" data-kit-share>
        {kit.shared && kit.token ? (
          <div className="space-y-3">
            <CopyField value={kitPublicUrl(kit.token)} label="Lien du kit presse" />
            {manage && <ActionForm action={shareKitAction} hidden={{ establishmentId: est.id, on: "0" }} submit="Arrêter le partage" confirm="Le lien actuel ne marchera plus." className="space-y-0"
              buttonClass="inline-flex h-10 items-center rounded-[10px] px-3 text-sm text-muted hover:text-fg" />}
          </div>
        ) : manage ? (
          <ActionForm action={shareKitAction} hidden={{ establishmentId: est.id, on: "1" }} submit="Partager le kit" pending="…" className="space-y-0" buttonClass={btn} />
        ) : <p className="text-sm text-muted">Kit non partagé.</p>}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle>Infos</CardTitle>
          <dl className="divide-y divide-border text-sm" data-kit-info>
            {rows.map((r) => (
              <div key={r.label} className="flex items-center justify-between gap-3 py-2">
                <dt className="text-muted">{r.label}</dt>
                <dd className="min-w-0 truncate text-right">{r.value ?? <Link href={r.fix} className="text-warning hover:underline">À compléter</Link>}</dd>
              </div>
            ))}
          </dl>
          {manage ? (
            <ActionForm action={kitPitchAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="mt-4">
              <label htmlFor="kit-pitch" className="text-sm font-medium">Présentation</label>
              <textarea id="kit-pitch" name="pitch" defaultValue={kit.pitch} maxLength={400} rows={3} placeholder="Bistrot de quartier, cuisine du marché."
                className="w-full rounded-[10px] border border-border bg-surface px-3 py-2 text-sm" />
            </ActionForm>
          ) : kit.pitch && <p className="mt-4 text-sm">{kit.pitch}</p>}
        </Card>
        <Card>
          <CardTitle hint={kit.chosen ? undefined : "Choisies automatiquement"}>Photos ({kit.photoIds.length}/{MAX_KIT_PHOTOS})</CardTitle>
          {kit.photoIds.length === 0 && <p className="mb-3 text-sm text-muted">Aucune photo.</p>}
          <ul className="grid grid-cols-3 gap-2" data-kit-photos>
            {kit.photoIds.map((id) => (
              <li key={id} className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-surface-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/influenceurs/kit/photo?establishmentId=${est.id}&id=${id}`} alt="" className="h-full w-full object-cover" loading="lazy" />
                {manage && kit.chosen && (
                  <ActionForm action={removeKitPhotoAction} hidden={{ establishmentId: est.id, photoId: id }} submit="✕" pending="…" className="absolute right-1 top-1 space-y-0"
                    buttonClass="grid h-7 w-7 place-items-center rounded-full bg-white/90 text-xs font-bold text-fg shadow" />
                )}
              </li>
            ))}
          </ul>
          {manage && kit.photoIds.length < MAX_KIT_PHOTOS && <div className="mt-3"><PhotoUpload establishmentId={est.id} /></div>}
        </Card>
      </div>
    </>
  );
}
