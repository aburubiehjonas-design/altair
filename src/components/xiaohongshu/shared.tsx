/** Xiaohongshu (v0.791) : établissement affiché, bandeau « compte à relier », vignette et dates communes aux écrans. */
import { LienIci } from "@/components/ui/lien-ici";
import type { requirePage } from "@/lib/auth/session";
import { frLongDay, parisDay, parisTime } from "@/lib/social/rules";
import { loadScope } from "@/app/(app)/scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Alert } from "@/components/ui/primitives";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";

export type Session = Awaited<ReturnType<typeof requirePage>>;
export type SP = Record<string, string | string[] | undefined>;

export async function xhsScope(s: Session, sp: SP, action: string) {
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0] ?? null;
  return {
    est,
    picker: est ? (
      <EstablishmentPicker action={action} establishments={scope.establishments} selected={est.id} />
    ) : undefined,
  };
}

/** `manage` faux : compte en lecture seule, qui ne peut ni préparer ni relier. */
export function XhsNotLinked({ linked, name, manage = true }: { linked: boolean; name: string; manage?: boolean }) {
  if (linked) return null;
  return (
    <div className="mb-4" data-xhs-not-linked>
      <Alert tone="warning" title={`${name} n'a pas encore son compte relié.`}>
        {manage ? (
          <>
            Vous pouvez préparer, mais pas publier.{" "}
            <LienIci href="/administration/connexions#cx-xiaohongshu" className="underline">
              Relier le compte
            </LienIci>
          </>
        ) : (
          "Rien n'est publié pour l'instant."
        )}
      </Alert>
    </div>
  );
}

export function XhsThumb({ mediaId }: { mediaId: string | undefined }) {
  return mediaId ? (
    <PhotoOuMot
      src={`/media/${mediaId}?vignette=1`}
      alt=""
      className="h-18 w-13.5 shrink-0 rounded-lg bg-surface-3 object-cover"
      loading="lazy"
    />
  ) : (
    <span className="h-18 w-13.5 shrink-0 rounded-lg bg-surface-3" aria-hidden />
  );
}

/** « Mardi 22 décembre à 18 h 30 » : l'année seulement quand ce n'est pas la nôtre. */
export const xhsWhen = (at: Date, now = new Date()) => {
  const year = parisDay(now).slice(0, 4);
  const d = frLongDay(parisDay(at)).replace(new RegExp(` ${year}$`), "");
  return `${d.charAt(0).toUpperCase()}${d.slice(1)} à ${parisTime(at).replace(":", "\u00a0h\u00a0")}`;
};
