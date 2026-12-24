import type { CONSENT_SOURCE_CODES } from "@/lib/db/value-lists";

/**
 * Preuve des accords canal par canal (RGPD art. 7.1, audit Marketing MK-16, v0.581) : chaque accord e-mail, SMS ou
 * WhatsApp garde sa date et son origine. Un désabonnement e-mail ne touche plus la preuve de l'accord WhatsApp.
 */
export type ConsentSource = (typeof CONSENT_SOURCE_CODES)[number];
export type ConsentChannel = "email" | "sms" | "whatsapp";

interface ConsentState {
  consentEmail: boolean;
  consentSms: boolean;
  consentWhatsapp: boolean;
}

export interface ConsentProofPatch {
  consentEmailAt?: Date;
  consentEmailSource?: ConsentSource;
  consentSmsAt?: Date;
  consentSmsSource?: ConsentSource;
  consentWhatsappAt?: Date;
  consentWhatsappSource?: ConsentSource;
}

const KEYS = {
  email: ["consentEmail", "consentEmailAt", "consentEmailSource"],
  sms: ["consentSms", "consentSmsAt", "consentSmsSource"],
  whatsapp: ["consentWhatsapp", "consentWhatsappAt", "consentWhatsappSource"],
} as const;

/**
 * Champs à écrire avec un changement d'accord : seuls les canaux dont l'accord change reçoivent la date et l'origine.
 * `before` null = nouvelle fiche (tout canal accordé est daté). Un retrait garde l'origine donnée (désabonnement, retrait…).
 */
export function consentProof(
  before: ConsentState | null,
  after: Partial<Record<ConsentChannel, boolean>>,
  now: Date,
  source: ConsentSource,
  withdrawSource: ConsentSource = source,
): ConsentProofPatch {
  const patch: ConsentProofPatch = {};
  for (const ch of ["email", "sms", "whatsapp"] as const) {
    const v = after[ch];
    if (v === undefined) continue;
    const [flag, at, src] = KEYS[ch];
    const was = before ? before[flag] : false;
    if (v === was) continue;
    patch[at] = now;
    patch[src] = v ? source : withdrawSource;
  }
  return patch;
}

/** Date et origine de l'accord d'un canal, pour l'affichage et l'export. */
export function channelProof(
  c: {
    consentEmailAt: Date | null;
    consentEmailSource: ConsentSource | null;
    consentSmsAt: Date | null;
    consentSmsSource: ConsentSource | null;
    consentWhatsappAt: Date | null;
    consentWhatsappSource: ConsentSource | null;
  },
  ch: ConsentChannel,
): { at: Date | null; source: ConsentSource | null } {
  return ch === "email"
    ? { at: c.consentEmailAt, source: c.consentEmailSource }
    : ch === "sms"
      ? { at: c.consentSmsAt, source: c.consentSmsSource }
      : { at: c.consentWhatsappAt, source: c.consentWhatsappSource };
}

interface ConsentFile extends ConsentState {
  consentEmailTracking: boolean;
  consentTrackingAt: Date | null;
  consentAt: Date | null;
  consentEmailAt: Date | null;
  consentEmailSource: ConsentSource | null;
  consentSmsAt: Date | null;
  consentSmsSource: ConsentSource | null;
  consentWhatsappAt: Date | null;
  consentWhatsappSource: ConsentSource | null;
}

/**
 * Accords après la fusion de deux fiches (audit 360°, chantier 04, tour 11) : canal par canal, la décision la plus récente
 * l'emporte. Avant, la fiche au dernier changement, tous canaux confondus, décidait de tout : un accord WhatsApp récent
 * réabonnait un client qui s'était désabonné des e-mails. Un accord donné pour une autre adresse ou un autre numéro que
 * celui qui est gardé ne passe pas ; un retrait passe toujours.
 */
export function mergeConsents(
  keep: ConsentFile,
  drop: ConsentFile,
  contact: { sameEmail: boolean; samePhone: boolean; hasEmail: boolean; hasPhone: boolean },
) {
  // Date de la décision d'un canal ; fiche d'avant les preuves par canal (aucune date) : date générale de l'accord.
  const legacy = (c: ConsentFile) => !c.consentEmailAt && !c.consentSmsAt && !c.consentWhatsappAt;
  const decidedAt = (c: ConsentFile, at: Date | null, flag: boolean) =>
    (at ?? (legacy(c) || flag ? c.consentAt : null))?.getTime() ?? -1;
  const pick = (ch: ConsentChannel) => {
    const [flag, at] = KEYS[ch];
    const same = ch === "email" ? contact.sameEmail : contact.samePhone;
    const newer = decidedAt(drop, drop[at], drop[flag]) > decidedAt(keep, keep[at], keep[flag]);
    return newer && (same || !drop[flag]) ? drop : keep;
  };
  const e = pick("email"),
    s = pick("sms"),
    w = pick("whatsapp");
  const consentEmail = e.consentEmail && contact.hasEmail;
  return {
    consentEmail,
    consentEmailAt: e.consentEmailAt,
    consentEmailSource: e.consentEmailSource,
    consentEmailTracking: consentEmail && e.consentEmailTracking,
    consentTrackingAt: e.consentTrackingAt,
    consentSms: s.consentSms && contact.hasPhone,
    consentSmsAt: s.consentSmsAt,
    consentSmsSource: s.consentSmsSource,
    consentWhatsapp: w.consentWhatsapp && contact.hasPhone,
    consentWhatsappAt: w.consentWhatsappAt,
    consentWhatsappSource: w.consentWhatsappSource,
  };
}
