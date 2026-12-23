/**
 * Brouillon d'une réception (appli HACCP, tour 4 du 23/12) : le bouton retour d'Android, l'appareil photo qui vide la
 * mémoire du téléphone ou une page rechargée faisaient recommencer toute la livraison. La saisie est gardée sur l'appareil,
 * par établissement, 3 heures au plus ; elle s'efface quand la réception est enregistrée. La photo du bon n'est pas gardée.
 */
export type DraftTemp = { neg: boolean; digits: string };
export type DraftExtra = {
  key: number;
  label: string;
  category: string;
  t: DraftTemp;
  dlc: string | null;
  lotNumber: string | null;
  packagingOk: boolean;
  labelOk: boolean;
  itemId: string | null;
};
export type DraftGoods = "frais" | "surgele" | "sec" | "autres";
export type ReceptionDraft = {
  supplier: string;
  newSupplier: string;
  deliveryNote: string;
  goods: DraftGoods[];
  declared: boolean | null;
  problem: string;
  correctiveAction: string;
  decision: string;
  comment: string;
  temps: Record<"frais" | "surgele" | "autres", DraftTemp>;
  extras: DraftExtra[];
  photo: boolean;
};

export const DRAFT_MAX_AGE_MS = 3 * 3_600_000;
const VERSION = 1;

export const RECEPTION_DRAFT_PREFIX = "altair-haccp-reception:";
export const receptionDraftKey = (establishmentId: string) => `${RECEPTION_DRAFT_PREFIX}${establishmentId}`;

/** Rien de saisi : pas de brouillon à garder ni à proposer. */
export function isEmptyDraft(d: ReceptionDraft): boolean {
  return (
    !d.supplier &&
    !d.newSupplier.trim() &&
    !d.deliveryNote.trim() &&
    !d.goods.length &&
    d.declared === null &&
    !d.problem.trim() &&
    !d.correctiveAction.trim() &&
    !d.comment.trim() &&
    !d.extras.length &&
    !d.photo
  );
}

export const writeReceptionDraft = (d: ReceptionDraft, now: number): string | null =>
  isEmptyDraft(d) ? null : JSON.stringify({ v: VERSION, at: now, d });

const isTemp = (t: unknown): t is DraftTemp =>
  !!t && typeof (t as DraftTemp).neg === "boolean" && typeof (t as DraftTemp).digits === "string";
const text = (v: unknown) => typeof v === "string";

/** Brouillon lu sur l'appareil ; null s'il est trop vieux, abîmé, ou d'une ancienne version de l'écran. */
export function readReceptionDraft(raw: string | null, now: number): { at: number; draft: ReceptionDraft } | null {
  if (!raw) return null;
  try {
    const x = JSON.parse(raw) as { v?: number; at?: number; d?: ReceptionDraft };
    if (x.v !== VERSION || typeof x.at !== "number" || !x.d) return null;
    if (now - x.at > DRAFT_MAX_AGE_MS || x.at - now > 60_000) return null;
    const d = x.d;
    const ok =
      [d.supplier, d.newSupplier, d.deliveryNote, d.problem, d.correctiveAction, d.decision, d.comment].every(text) &&
      (d.declared === null || typeof d.declared === "boolean") &&
      Array.isArray(d.goods) &&
      d.goods.every((g) => ["frais", "surgele", "sec", "autres"].includes(g)) &&
      isTemp(d.temps?.frais) &&
      isTemp(d.temps?.surgele) &&
      isTemp(d.temps?.autres) &&
      Array.isArray(d.extras) &&
      d.extras.every((e) => isTemp(e?.t) && text(e.label) && text(e.category) && typeof e.key === "number");
    return ok && !isEmptyDraft(d) ? { at: x.at, draft: d } : null;
  } catch {
    return null;
  }
}
