import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isCategory, paginate } from "@/lib/seo/directories";
import { getSeo } from "@/lib/services/marketing/seo";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../scope-data";
import { publicRestaurantPage } from "@/lib/services/marketing/visibility";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { publicOrigin } from "@/lib/http/public-origin";
import { getGoogleAttributes, getGoogleFicheEdit } from "@/lib/services/marketing/google-fiche-edit";
import { STATUS_FILTERS, one } from "./referencement-commun";

/** Page Référencement : tout ce qu'elle affiche, lu une seule fois. */
export async function seoPageData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est) return null;
  const h = await headers();
  const origin = publicOrigin(h);
  const g = await getSeo(s.ctx, est.id, todayParis(), origin);
  const manage = hasPermission(s.ctx, "marketing.manage");
  // Audit total v0.700 AX-08 (v0.702) : la fiche établissement (Administration) est refusée au gérant et à la lecture.
  const canStructure = hasPermission(s.ctx, "structure.manage");
  const p = g.profile,
    i = g.input;
  // Société de test ou de démonstration : la page est notée en ligne mais personne ne la voit.
  const pageSeen = p?.publicEnabled && p.publicSlug ? !!(await publicRestaurantPage(p.publicSlug)) : false;
  const keywords = p?.keywords.length ? p.keywords : g.suggestions.keywords;
  const todo = g.checks.filter((c) => !c.ok);
  const cat = isCategory(one(sp.cat)) ? one(sp.cat) : "";
  const statut = STATUS_FILTERS.some((f) => f.code === one(sp.statut)) ? one(sp.statut) : "";
  const filtered = g.directories.filter(
    (x) =>
      (!cat || x.def.category === cat) &&
      (!statut || (statut === "inscrit" ? x.state === "inscrit" || x.state === "a_jour_detecte" : x.state === statut)),
  );
  const pg = paginate(filtered, Number(one(sp.p) || 1));
  const href = (o: { cat?: string; statut?: string; p?: number }) => {
    const q = new URLSearchParams({ e: est.id });
    const c = o.cat ?? cat,
      st = o.statut ?? statut;
    if (c) q.set("cat", c);
    if (st) q.set("statut", st);
    if (o.p && o.p > 1) q.set("p", String(o.p));
    return `/referencement?${q.toString()}#sites`;
  };
  const count = (k: string) =>
    g.directories.filter((x) =>
      k === "inscrit" ? x.state === "inscrit" || x.state === "a_jour_detecte" : x.state === k,
    ).length;
  return {
    canStructure,
    cat,
    count,
    est,
    g,
    href,
    i,
    keywords,
    manage,
    p,
    pageSeen,
    pg,
    scope,
    statut,
    todo,
  } as const;
}

/** Fiche Google reliée (v0.304) : valeurs lues chez Google en direct, l'enregistrement les modifie chez Google. */
export async function ficheGoogle(ctx: AccessContext, establishmentId: string) {
  const gg = await getGoogleFicheEdit(ctx, establishmentId);
  const gf = gg.linked ? gg.fiche : null;
  const ga = gf && hasPermission(ctx, "marketing.manage") ? await getGoogleAttributes(ctx, establishmentId) : null;
  // Horaires saisis une fois (v0.635, MKX-12) : la page Facebook reliée reçoit les mêmes horaires que Google.
  const meta = gf ? await getMetaStatus(ctx, establishmentId) : null;
  const fbLinked = meta?.state === "connected" && !!meta.pageId;
  return { gg, gf, ga, meta, fbLinked };
}
export type FicheGoogle = Awaited<ReturnType<typeof ficheGoogle>>;
export type SeoPageData = NonNullable<Awaited<ReturnType<typeof seoPageData>>>;
