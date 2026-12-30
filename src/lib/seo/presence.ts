/**
 * Présence (v0.697, Marketing lot 2) : vos infos exactes partout, en règles pures.
 *
 * Seules Google (API Business Information) et Facebook (API Graph, page reliée) se lisent automatiquement ; les autres
 * sites n'ouvrent aucune API aux restaurants (vérifié le 13/12/2026, INTEGRATION_REGISTRY.md) : leur état vient de la
 * vérification faite par une personne dans Référencement. Rien n'est lu sur les pages des sites (pas d'aspiration).
 *
 * Chaque information manquante ou différente devient une alerte pondérée (3 = un client peut se tromper : téléphone,
 * horaires, adresse ; 2 = moins visible ; 1 = finition), avec la page où la corriger. Score par plateforme = points des
 * contrôles réussis ÷ points de tous ses contrôles.
 */
import { deLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { DAYS, type Day, type WeekHours } from "@/lib/google/fiche-edit";
import { formatPhone, normalizePhoneLikeDb } from "@/lib/contact";
import { bookingConflicts, compareNap, type BookingService, type FieldCompare, type NapRecord } from "./consistency";
import { DESCRIPTION_MIN } from "./rules";

export type PresencePlatform = "google" | "facebook" | "sites";
export const PLATFORM_LABELS: Record<PresencePlatform, string> = {
  google: "Google",
  facebook: "Facebook",
  sites: "Autres sites",
};
export type IssueKind = "manquant" | "different" | "a_verifier";
export const ISSUE_LABELS: Record<IssueKind, string> = {
  manquant: "Manquant",
  different: "Différent",
  a_verifier: "À vérifier",
};
export interface PresenceIssue {
  code: string;
  platform: PresencePlatform;
  kind: IssueKind;
  label: string;
  advice: string;
  weight: 1 | 2 | 3;
  href: string;
  external?: boolean;
}
export interface PlatformReport {
  platform: PresencePlatform;
  linked: boolean;
  earned: number;
  total: number;
  issues: PresenceIssue[];
}

const FIELD_LABELS: Record<FieldCompare["field"], string> = {
  name: "Nom",
  address: "Adresse",
  phone: "Téléphone",
  website: "Site internet",
  hours: "Horaires",
};
/** Accord de « différent » et « absent », et pronom de « Ajoutez-… ». */
const ACCORD: Record<FieldCompare["field"], readonly [string, string]> = {
  name: ["", "le"],
  address: ["e", "la"],
  phone: ["", "le"],
  website: ["", "le"],
  hours: ["s", "les"],
};
const FIELD_WEIGHT: Record<FieldCompare["field"], 1 | 2 | 3> = {
  name: 2,
  address: 3,
  phone: 3,
  website: 2,
  hours: 3,
};

const FB_DAYS: Record<string, Day> = {
  mon: "MONDAY",
  tue: "TUESDAY",
  wed: "WEDNESDAY",
  thu: "THURSDAY",
  fri: "FRIDAY",
  sat: "SATURDAY",
  sun: "SUNDAY",
};
/** Horaires d'une page Facebook (`mon_1_open: "12:00"`…) → semaine au format Google. */
export function weekFromPageHours(h: Record<string, string>): WeekHours {
  const w = Object.fromEntries(DAYS.map((d) => [d, [] as { open: string; close: string }[]])) as WeekHours;
  for (const [fb, day] of Object.entries(FB_DAYS))
    for (const n of [1, 2]) {
      const open = h[`${fb}_${n}_open`],
        close = h[`${fb}_${n}_close`];
      if (open && close) w[day].push({ open, close });
    }
  return w;
}

export interface PresenceInput {
  /** Fiche de référence ALTAIR (établissement, fiche Référencement, horaires de réservation). */
  reference: NapRecord;
  /**
   * Services de réservation, quand les horaires de la fiche ALTAIR n'en sont que l'estimation (aucun horaire lu sur Google) :
   * seule une vraie contradiction est alors signalée, et l'estimation n'est jamais proposée à la publication.
   */
  bookingOnly?: readonly BookingService[] | null;
  establishmentId: string;
  google: {
    linked: boolean;
    error: string | null;
    fields: FieldCompare[] | null;
    description: string | null;
    categories: number;
  };
  facebook: {
    linked: boolean;
    error: string | null;
    page: {
      about: string | null;
      phone: string | null;
      website: string | null;
      hours: Record<string, string>;
    } | null;
  };
  sites: readonly {
    code: string;
    label: string;
    check: "ok" | "a_corriger" | "a_verifier";
    url: string;
    checked?: boolean;
  }[];
}

/** Horaires : seulement les jours qui diffèrent (la ligne complète a un segment par jour, du lundi au dimanche). */
function onlyDays(line: string | null, days?: readonly Day[]): string {
  const parts = (line ?? "").split(" · ");
  return days?.length && parts.length === DAYS.length
    ? parts.filter((_, i) => days.includes(DAYS[i]!)).join(" · ")
    : (line ?? "");
}

/** Horaires d'un site face à des heures de réservation seulement : contradiction réelle, absence, ou rien à dire. */
function againstBookings(f: FieldCompare, week: WeekHours | null, services: readonly BookingService[]): FieldCompare {
  if (f.field !== "hours") return f;
  if (f.state !== "different" || !week) return { ...f, booking: true };
  const days = bookingConflicts(services, week);
  return days.length ? { ...f, days, booking: true } : { ...f, state: "identique", days: undefined };
}

function napIssues(platform: PresencePlatform, fields: FieldCompare[], href: string): PresenceIssue[] {
  const name = PLATFORM_LABELS[platform];
  const show = (f: FieldCompare, v: string | null) =>
    f.field === "phone" ? formatPhone(normalizePhoneLikeDb(v)) || (v ?? "") : onlyDays(v, f.days);
  return fields
    .filter((f) => f.state === "different" || f.state === "absent_site")
    .map((f) => ({
      code: `${platform}.${f.field}`,
      platform,
      kind: f.state === "different" ? "different" : "manquant",
      label:
        f.state === "different"
          ? `${FIELD_LABELS[f.field]} différent${ACCORD[f.field][0]} sur ${name}`
          : `${FIELD_LABELS[f.field]} absent${ACCORD[f.field][0]} ${deLieu(name)}`,
      advice:
        f.state === "different"
          ? f.booking
            ? `${name} affiche « ${show(f, f.site)} », mais vous prenez des réservations « ${show(f, f.reference)} » : corrigez l'un ou l'autre.`
            : `${name} affiche « ${show(f, f.site)} » au lieu de « ${show(f, f.reference)} ».`
          : f.booking
            ? "Ajoutez vos vrais horaires d'ouverture : ALTAIR ne connaît que vos heures de réservation."
            : `Ajoutez-${ACCORD[f.field][1]} : « ${show(f, f.reference)} ».`,
      weight: FIELD_WEIGHT[f.field],
      href,
    }));
}

/** Rapport complet : une fiche par plateforme et toutes les alertes, les plus importantes d'abord. */
export function presenceReport(i: PresenceInput): { platforms: PlatformReport[]; issues: PresenceIssue[] } {
  const e = `?e=${i.establishmentId}`;
  const platforms: PlatformReport[] = [];

  // Google : nom, adresse, téléphone, site, horaires comparés ; description et catégories.
  {
    const href = `/reputation/fiche${e}`;
    const issues: PresenceIssue[] = [];
    let total = 0;
    if (i.google.linked && i.google.fields) {
      // Une information absente de la fiche ALTAIR elle-même ne compte pas (rien à comparer).
      const fields = i.google.fields
        .filter((f) => f.state !== "absent_reference")
        .map((f) => (i.bookingOnly ? againstBookings(f, null, i.bookingOnly) : f));
      total += fields.reduce((s, f) => s + FIELD_WEIGHT[f.field], 0);
      issues.push(...napIssues("google", fields, href));
      total += 2 + 1;
      const d = i.google.description?.trim() ?? "";
      if (!d)
        issues.push({
          code: "google.description",
          platform: "google",
          kind: "manquant",
          label: "Description absente de Google",
          advice: "Écrivez 2 ou 3 phrases avec votre quartier et votre cuisine (page Mots-clés pour les idées).",
          weight: 2,
          href,
        });
      else if (d.length < DESCRIPTION_MIN)
        issues.push({
          code: "google.description_courte",
          platform: "google",
          kind: "manquant",
          label: "Description Google trop courte",
          advice: `${d.length} caractères : visez au moins ${DESCRIPTION_MIN}.`,
          weight: 1,
          href,
        });
      if (i.google.categories < 2)
        issues.push({
          code: "google.categories",
          platform: "google",
          kind: "manquant",
          label: "Une seule catégorie Google",
          advice:
            "Ajoutez des catégories secondaires (ex. « Restaurant italien », « Bar à vin ») si elles vous décrivent.",
          weight: 1,
          href,
        });
    } else if (i.google.linked && i.google.error) {
      issues.push({
        code: "google.lecture",
        platform: "google",
        kind: "a_verifier",
        label: "Fiche Google illisible pour le moment",
        advice: i.google.error,
        weight: 1,
        href: "/administration/connexions",
      });
      total += 1;
    }
    const lost = issues.reduce((s, x) => s + x.weight, 0);
    platforms.push({ platform: "google", linked: i.google.linked, earned: Math.max(0, total - lost), total, issues });
  }

  // Facebook : téléphone, site, horaires comparés (l'API de la page ne rend pas l'adresse) ; « À propos ».
  {
    const href = `/facebook/page${e}`;
    const issues: PresenceIssue[] = [];
    let total = 0;
    const p = i.facebook.page;
    if (i.facebook.linked && p) {
      const pageWeek = weekFromPageHours(p.hours);
      const fields = compareNap(
        { ...i.reference, name: null, address: null },
        {
          name: null,
          address: null,
          phone: p.phone,
          website: p.website,
          hours: pageWeek,
        },
      )
        .filter((f) => f.field !== "name" && f.field !== "address" && f.state !== "absent_reference")
        .map((f) => (i.bookingOnly ? againstBookings(f, pageWeek, i.bookingOnly) : f));
      total += fields.reduce((s, f) => s + FIELD_WEIGHT[f.field], 0) + 2;
      issues.push(...napIssues("facebook", fields, href));
      if (!p.about?.trim())
        issues.push({
          code: "facebook.about",
          platform: "facebook",
          kind: "manquant",
          label: "« À propos » vide sur Facebook",
          advice: "Une phrase qui dit qui vous êtes et où (255 caractères au plus).",
          weight: 2,
          href,
        });
    } else if (i.facebook.linked && i.facebook.error) {
      issues.push({
        code: "facebook.lecture",
        platform: "facebook",
        kind: "a_verifier",
        label: "Page Facebook illisible pour le moment",
        advice: i.facebook.error,
        weight: 1,
        href: "/administration/connexions",
      });
      total += 1;
    }
    const lost = issues.reduce((s, x) => s + x.weight, 0);
    platforms.push({
      platform: "facebook",
      linked: i.facebook.linked,
      earned: Math.max(0, total - lost),
      total,
      issues,
    });
  }

  // Autres sites : état vérifié par une personne (à corriger = 2 points, à revérifier = 1 point).
  {
    const issues: PresenceIssue[] = i.sites
      .filter((s) => s.check !== "ok")
      .map((s) => ({
        code: `site.${s.code}`,
        platform: "sites" as const,
        kind: s.check === "a_corriger" ? ("different" as const) : ("a_verifier" as const),
        label:
          s.check === "a_corriger"
            ? `Infos à corriger sur ${s.label}`
            : `${s.label} à ${s.checked === false ? "vérifier" : "revérifier"}`,
        advice:
          s.check === "a_corriger"
            ? "Une information y est différente : corrigez-la sur le site, puis touchez « Corrigé » dans Référencement."
            : `${s.checked === false ? "Vos infos n'y ont jamais été vérifiées" : "Vos infos ou vos horaires ont changé depuis la dernière vérification"} : comparez-les sur le site, puis touchez « Inscrit et à jour » dans Référencement.`,
        weight: s.check === "a_corriger" ? (2 as const) : (1 as const),
        href: s.url,
        external: true,
      }));
    const total = i.sites.length * 2;
    const lost = issues.reduce((s, x) => s + x.weight, 0);
    platforms.push({ platform: "sites", linked: i.sites.length > 0, earned: Math.max(0, total - lost), total, issues });
  }

  const issues = platforms
    .flatMap((p) => p.issues)
    .sort(
      (a, b) => b.weight - a.weight || a.platform.localeCompare(b.platform) || a.label.localeCompare(b.label, "fr"),
    );
  return { platforms, issues };
}

/** Champs de la fiche Référencement qu'on peut copier d'un établissement à l'autre (jamais nom, adresse, téléphone). */
export const COPY_FIELDS = {
  description: "Description",
  cuisines: "Cuisines",
  priceRange: "Gamme de prix",
  links: "Liens (réseaux sociaux, plateformes)",
  keywords: "Mots-clés",
  menuUrl: "Lien de la carte",
  website: "Site internet",
} as const;
export type CopyField = keyof typeof COPY_FIELDS;
export const isCopyField = (v: string): v is CopyField => Object.hasOwn(COPY_FIELDS, v);

/** Texte court pour la notification du lundi. */
export function alertSummary(issues: readonly PresenceIssue[]): { title: string; body: string } | null {
  const important = issues.filter((x) => x.weight >= 2);
  if (!important.length) return null;
  const n = important.length;
  return {
    title: `${n} information${n > 1 ? "s" : ""} à corriger en ligne`,
    body: [...important.slice(0, 3).map((x) => x.label), ...(n > 3 ? [`et ${pluriel(n - 3, "autre")}`] : [])].join(
      " · ",
    ),
  };
}
