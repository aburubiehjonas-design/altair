"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { VisibilityError, setPublicPage } from "@/lib/services/marketing/visibility";
import { requirePage } from "@/lib/auth/session";
import { codePostalSerre } from "@/lib/contact";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LINK_KEYS } from "@/lib/seo/rules";
import { SeoError, markListing, saveSeoProfile, saveSeoProfileField } from "@/lib/services/marketing/seo";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { publicOrigin } from "@/lib/http/public-origin";
import { GoogleError } from "@/lib/google/business";
import { NonNoteError } from "@/lib/services/marketing/google-connection";
import {
  MAX_ADDITIONAL_PHONES,
  MAX_ADDRESS_LINES,
  SENSITIVE_PARTS,
  readHoursForm,
  sameAttribute,
  type AttributeDef,
  type AttributeValue,
  type AttributeValues,
  type CategoryRef,
  type FicheChanges,
  type OpenStatus,
} from "@/lib/google/fiche-edit";
import {
  getGoogleAttributes,
  saveGoogleAttributes,
  saveGoogleFiche,
  searchGoogleCategories,
} from "@/lib/services/marketing/google-fiche-edit";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { syncFacebookHours } from "@/lib/services/marketing/social-page";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { asForm, asText } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof SeoError ||
    e instanceof PermissionDeniedError ||
    e instanceof GoogleError ||
    e instanceof SocialError ||
    e instanceof VisibilityError
  )
    return { status: "error", message: e.message };
  console.error("[referencement]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
async function origin() {
  const h = await headers();
  return publicOrigin(h);
}

const GOOGLE_SECTIONS = {
  title: "le nom",
  address: "l'adresse",
  categories: "les catégories",
  description: "la description",
  phone: "les téléphones",
  website: "le site internet",
  hours: "les horaires",
  specialHours: "les horaires exceptionnels",
  openInfo: "le statut d'ouverture",
  labels: "les libellés",
} as const;
const all = (f: FormData, k: string) => f.getAll(k).map((v) => String(v));

/** Formulaire d'une partie → changement à envoyer (seulement cette partie). */
function sectionChanges(section: GoogleSection, f: FormData): FicheChanges {
  switch (section) {
    case "hours":
      return { hours: readHoursForm((k) => str(f, k)) };
    case "phone":
      return {
        phone: str(f, "phone"),
        additionalPhones: Array.from({ length: MAX_ADDITIONAL_PHONES }, (_, i) => str(f, `phone_extra_${i}`)),
      };
    case "address":
      return {
        address: {
          lines: Array.from({ length: MAX_ADDRESS_LINES }, (_, i) => str(f, `addr_line_${i}`)),
          postalCode: codePostalSerre(str(f, "addr_postal")),
          locality: str(f, "addr_city"),
          regionCode: str(f, "addr_region"),
        },
      };
    case "categories":
      return { categories: { primary: str(f, "cat_primary"), additional: all(f, "cat_add") } };
    case "openInfo":
      return { openInfo: { status: str(f, "open_status") as OpenStatus, openingDate: str(f, "open_date") } };
    case "specialHours": {
      const n = Math.min(MAX_SPECIAL_ROWS, Number(str(f, "sh_count")) || 0);
      // Date vidée sur une ligne déjà publiée = retirée ; sur une ligne ajoutée, c'est un oubli.
      for (let i = Number(str(f, "sh_known")) || 0; i < n; i++)
        if (!str(f, `sh_${i}_date`) && (str(f, `sh_${i}_closed`) || str(f, `sh_${i}_o`) || str(f, `sh_${i}_c`)))
          throw new GoogleError("Horaires exceptionnels : une ligne remplie n'a pas de date.");
      return {
        specialHours: Array.from({ length: n }, (_, i) => ({
          date: str(f, `sh_${i}_date`),
          closed: str(f, `sh_${i}_closed`) === "1",
          open: str(f, `sh_${i}_o`),
          close: str(f, `sh_${i}_c`),
        })),
      };
    }
    case "labels":
      return { labels: str(f, "labels").split(/[,\n]/) };
    default:
      return { [section]: str(f, section) };
  }
}
/** Très au-dessus d'une vraie fiche : une ligne au-delà serait effacée chez Google à l'enregistrement. */
const MAX_SPECIAL_ROWS = 1000;
type GoogleSection = keyof typeof GOOGLE_SECTIONS;

/**
 * Fiche Google reliée (v0.629.1, demande de Jonas du 19/12) : chaque partie a son bouton « Enregistrer » et seule cette
 * partie part chez Google (masque de mise à jour limité à ce champ). Les autres parties de la fiche ne sont jamais renvoyées.
 */
export async function saveGoogleSectionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const section = str(f, "section") as GoogleSection;
  if (!Object.hasOwn(GOOGLE_SECTIONS, section))
    return { status: "error", message: "Partie de la fiche non reconnue : rechargez la page." };
  const est = str(f, "establishmentId");
  if ((SENSITIVE_PARTS as readonly string[]).includes(section) && str(f, "confirm") !== "1")
    return {
      status: "error",
      message: `Cochez « J'ai compris » : changer ${GOOGLE_SECTIONS[section]} peut déclencher une nouvelle vérification de votre fiche par Google.`,
    };
  let kept = false;
  try {
    const changes = sectionChanges(section, f);
    if (section === "description" || section === "phone" || section === "website") {
      await saveSeoProfileField(s.ctx, est, section, str(f, section));
      kept = true;
    }
    const seen = f.has("seen") ? { section, value: str(f, "seen") } : undefined;
    const r = await saveGoogleFiche(s.ctx, est, changes, undefined, undefined, undefined, seen);
    revalidatePath("/referencement");
    revalidatePath("/reputation/fiche");
    // Horaires saisis une seule fois (v0.635, MKX-12) : mêmes horaires sur la page Facebook reliée, si la case est cochée.
    const fbNote =
      section === "hours" && changes.hours && str(f, "facebookHours") === "1"
        ? await facebookHours(s.ctx, est, changes.hours)
        : "";
    return {
      status: fbNote.startsWith(" Mais") ? "error" : "success",
      message:
        (r.sent.length
          ? `Envoyé à Google : ${GOOGLE_SECTIONS[section]}, rien d'autre. Google peut mettre quelques minutes à l'afficher, parfois après son propre contrôle.`
          : `Rien n'avait changé pour ${GOOGLE_SECTIONS[section]} : rien n'est envoyé à Google.`) + fbNote,
    };
  } catch (e) {
    const m = fail(e);
    if (!kept) return m;
    revalidatePath("/referencement");
    if (e instanceof NonNoteError) return m;
    return {
      status: "error",
      message: `Enregistré dans ALTAIR, mais pas sur Google : ${e instanceof GoogleError ? e.message : "erreur technique."}`,
    };
  }
}

/** Horaires recopiés sur la page Facebook reliée ; texte ajouté au message (« Mais … » = refus de Facebook). */
async function facebookHours(
  ctx: Parameters<typeof syncFacebookHours>[0],
  est: string,
  hours: Parameters<typeof syncFacebookHours>[2],
): Promise<string> {
  try {
    const fb = await syncFacebookHours(ctx, est, hours);
    revalidatePath("/facebook/page");
    return fb.sent ? " Horaires mis aussi sur la page Facebook." : ` Facebook non mis à jour : ${fb.reason}.`;
  } catch (e) {
    return ` Mais Facebook a refusé les horaires : ${fail(e).message ?? "erreur"}`;
  }
}

/** Attributs de la fiche Google (Wi-Fi, terrasse, paiements, liens…) : seuls les attributs modifiés partent chez Google. */
export async function saveGoogleAttributesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const est = str(f, "establishmentId");
  try {
    const got = await getGoogleAttributes(s.ctx, est);
    if (!got || "error" in got) return { status: "error", message: got?.error ?? "Aucune fiche Google reliée." };
    const values = readAttributesForm(got.defs, f);
    const r = await saveGoogleAttributes(s.ctx, est, values);
    revalidatePath("/referencement");
    return {
      status: "success",
      message: r.sent.length
        ? `${r.sent.length} attribut${r.sent.length > 1 ? "s" : ""} envoyé${r.sent.length > 1 ? "s" : ""} à Google, rien d'autre.`
        : "Rien n'avait changé dans les attributs : rien n'est envoyé à Google.",
    };
  } catch (e) {
    return fail(e);
  }
}

/** Valeur affichée à l'ouverture de la page (champ caché du formulaire). */
function shownAttribute(json: string): AttributeValue {
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === "boolean" || typeof v === "string" ? v : Array.isArray(v) ? v.map(String) : null;
  } catch {
    return null;
  }
}

/** Champs « attr:<nom> » du formulaire → valeurs ; seuls les attributs présents dans le formulaire (marqueur « attrp:<nom> »). */
function readAttributesForm(defs: AttributeDef[], f: FormData): AttributeValues {
  const out: AttributeValues = {};
  for (const d of defs) {
    if (!f.has(`attrp:${d.name}`)) continue;
    const k = `attr:${d.name}`;
    let v: AttributeValue;
    if (d.type === "BOOL") v = str(f, k) === "true" ? true : str(f, k) === "false" ? false : null;
    else if (d.type === "ENUM") v = str(f, k) || null;
    else if (d.type === "URL")
      v = all(f, k)
        .map((u) => u.trim())
        .filter(Boolean);
    else v = all(f, k);
    // Laissé tel qu'affiché : rien ne part, même si l'attribut a changé sur Google depuis l'ouverture de la page.
    if (f.has(`attro:${d.name}`) && sameAttribute(v, shownAttribute(str(f, `attro:${d.name}`)))) continue;
    out[d.name] = v;
  }
  return out;
}

/** Recherche de catégories Google (liste officielle) pour le choix des catégories. */
export async function searchGoogleCategoriesAction(
  establishmentId: string,
  query: string,
): Promise<{ ok: true; categories: CategoryRef[] } | { ok: false; message: string }> {
  query = asText(query);
  establishmentId = asText(establishmentId);
  const s = await requirePage("marketing.manage");
  try {
    return { ok: true, categories: await searchGoogleCategories(s.ctx, establishmentId, query) };
  } catch (e) {
    const r = fail(e);
    return { ok: false, message: r.message ?? "Recherche impossible." };
  }
}

export async function saveSeoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  // Fiche Google reliée : description, téléphone, site et horaires ont leurs propres boutons (saveGoogleSectionAction) ;
  // ce formulaire n'enregistre alors que le reste, dans ALTAIR seulement, et ne touche jamais Google.
  if (str(f, "googleOwned") === "1") {
    try {
      await saveSeoProfile(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          description: "",
          cuisines: str(f, "cuisines"),
          priceRange: str(f, "priceRange"),
          phone: "",
          email: str(f, "email"),
          website: "",
          menuUrl: str(f, "menuUrl"),
          keywords: str(f, "keywords"),
          links: Object.fromEntries(LINK_KEYS.map((l) => [l.code, str(f, `link_${l.code}`)])),
        },
        undefined,
        ["description", "phone", "website"],
        champsInchanges(f),
      );
    } catch (e) {
      return fail(e);
    }
    revalidatePath("/referencement");
    return { status: "success", message: "Enregistré dans ALTAIR. Rien n'a été envoyé à Google." };
  }
  const google = str(f, "google") === "1";
  let hours;
  try {
    // Fiche Google reliée : horaires lus avant tout enregistrement (une plage à moitié remplie n'enregistre rien).
    if (google) hours = readHoursForm((k) => str(f, k));
    await saveSeoProfile(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        description: str(f, "description"),
        cuisines: str(f, "cuisines"),
        priceRange: str(f, "priceRange"),
        phone: str(f, "phone"),
        email: str(f, "email"),
        website: str(f, "website"),
        menuUrl: str(f, "menuUrl"),
        keywords: str(f, "keywords"),
        links: Object.fromEntries(LINK_KEYS.map((l) => [l.code, str(f, `link_${l.code}`)])),
      },
      undefined,
      [],
      champsInchanges(f),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/referencement");
  if (!google) return { status: "success", message: "Fiche enregistrée : balisage et fiche texte mis à jour." };
  try {
    const r = await saveGoogleFiche(s.ctx, str(f, "establishmentId"), {
      description: str(f, "description"),
      phone: str(f, "phone"),
      website: str(f, "website"),
      hours,
    });
    revalidatePath("/reputation/fiche");
    const base = r.sent.length
      ? "Fiche enregistrée et envoyée à votre fiche Google. Google peut mettre quelques minutes à l'afficher, parfois après son propre contrôle."
      : "Fiche enregistrée. Rien n'avait changé par rapport à votre fiche Google.";
    if (str(f, "facebookHours") !== "1" || !hours) return { status: "success", message: base };
    // Horaires saisis une seule fois (v0.635, MKX-12) : mêmes horaires sur la page Facebook reliée.
    try {
      const fb = await syncFacebookHours(s.ctx, str(f, "establishmentId"), hours);
      revalidatePath("/facebook/page");
      return {
        status: "success",
        message: fb.sent
          ? `${base} Horaires mis aussi sur la page Facebook.`
          : `${base} Facebook non mis à jour : ${fb.reason}.`,
      };
    } catch (e) {
      const m = fail(e);
      return {
        status: "error",
        message: `${base} Mais Facebook a refusé les horaires : ${m.status === "error" ? m.message : "erreur"}`,
      };
    }
  } catch (e) {
    const m = fail(e);
    if (e instanceof NonNoteError) return m;
    return {
      status: "error",
      message: `Fiche enregistrée dans ALTAIR, mais pas sur Google : ${m.status === "error" ? m.message : "erreur"}`,
    };
  }
}

/** Page publique déjà créée : la retirer d'internet, ou la remettre à la même adresse. */
export async function setPublicPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const enabled = str(f, "enabled") === "1";
  try {
    await setPublicPage(s.ctx, { establishmentId: str(f, "establishmentId"), enabled });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/referencement");
  return {
    status: "success",
    message: enabled
      ? "Page en ligne."
      : "Page retirée d'internet. Google peut encore la montrer quelques jours dans ses résultats.",
  };
}

export async function markListingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await markListing(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        directory: str(f, "directory"),
        status: str(f, "status"),
        url: str(f, "url"),
      },
      todayParis(),
      await origin(),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/referencement");
  return {
    status: "success",
    message:
      str(f, "status") === "en_ligne"
        ? "Annuaire vérifié avec les informations actuelles."
        : str(f, "status") === "non_concerne"
          ? "Annuaire noté « Non concerné »."
          : "Annuaire remis dans ce qui reste à faire.",
  };
}
