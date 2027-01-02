/**
 * Mise en page commune des e-mails envoyés par ALTAIR (v0.346).
 * Chaque e-mail part en deux versions : le texte brut (inchangé) et une version HTML construite à partir de ce texte,
 * aux couleurs du logo (bleu marine, fond ivoire), toujours en mode clair, avec un pied de page qui renvoie vers altair.paris.
 * Le texte est échappé : aucun contenu saisi (nom, commentaire) ne peut injecter de HTML.
 */
import { siteUrl } from "@/lib/site/url";

export const BRAND_NAME = "ALTAIR";
export const BRAND_TAGLINE = "Le logiciel des restaurants";
export const BRAND_COPYRIGHT = "© 2021 ALTAIR";
export const LOGO_PATH = "/brand/altair-logo-email.png";

const NAVY = "#0c3974";
const INK = "#13213f";
const MUTED = "#566079";
const IVORY = "#f4f0e6";
const BORDER = "#e5dfd0";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const URL_RE = /https?:\/\/[^\s<>"']+/g;
/** Ponctuation finale qui n'appartient pas au lien (« … ici : https://x.fr). »). */
const trimUrl = (u: string) => {
  const m = /[).,;:!?»]+$/.exec(u);
  return m ? { url: u.slice(0, m.index), rest: m[0] } : { url: u, rest: "" };
};

/**
 * Texte échappé qui ne se coupe pas au mauvais endroit : au téléphone, un guillemet ou « : » finissait seul au bout ou au début
 * d'une ligne, et « e-mail » s'écrivait sur deux lignes (audit 360°, C11-113).
 */
const texte = (s: string) =>
  esc(s.replace(/« /g, "«\u00a0").replace(/ (?=[»:;?!€%])/g, "\u00a0")).replace(
    /(?<![\p{L}\d@.-])[Ee]-mails?(?![\p{L}\d-])/gu,
    '<span style="white-space:nowrap">$&</span>',
  );

/** Une ligne de texte : échappée, liens rendus cliquables. */
function inline(line: string): string {
  let out = "",
    last = 0;
  for (const m of line.matchAll(URL_RE)) {
    const { url, rest } = trimUrl(m[0]);
    out +=
      texte(line.slice(last, m.index)) +
      `<a href="${esc(url)}" style="color:${NAVY};text-decoration:underline;word-break:break-all">${esc(url)}</a>${esc(rest)}`;
    last = m.index! + m[0].length;
  }
  return out + texte(line.slice(last));
}

/** Pages du compte : le bouton dit le geste, au lieu de « Ouvrir le lien » (audit 360°, chantier 18, tour 4). */
const BUTTONS: readonly (readonly [string, string])[] = [
  ["/reinitialiser", "Choisir mon mot de passe"],
  ["/mot-de-passe-oublie", "Changer mon mot de passe"],
  ["/bienvenue", "Créer mon accès"],
  ["/inscription/confirmer", "Confirmer mon adresse"],
  ["/profil", "Ouvrir Mon compte"],
  ["/signer", "Lire et signer"],
  ["/ma-reservation/*", "Voir ma réservation"],
  ["/reserver/*", "Choisir une autre date"],
  ["/carte/*", "Voir ma carte"],
  ["/controle", "Ouvrir le dossier"],
  ["/mon-planning", "Voir mon planning"],
  ["/mon-planning/absences", "Voir mes absences"],
  ["/mon-planning/signer", "Voir et signer mon planning"],
  ["/mon-planning/documents", "Voir mes documents"],
  ["/mon-planning/heures", "Voir mes heures"],
  ["/mon-planning/transport", "Envoyer mon titre de transport"],
  ["/mon-planning/acompte", "Voir mes acomptes"],
  ["/equipe/demandes", "Voir la demande"],
  ["/idees/*", "Voir la demande"],
  ["/plateforme/demandes/*", "Voir la demande"],
  ["/reputation", "Voir les avis"],
  ["/reputation/reponses", "Ouvrir le lien"],
  ["/reputation/*", "Voir l'avis"],
  ["/administration/abonnement", "Ouvrir mon abonnement"],
  ["/administration/membres", "Voir les accès"],
  ["/haccp/actions-correctives", "Voir les écarts"],
];
function buttonLabel(url: string): string {
  const path = /^https?:\/\/[^/?#]+([^?#]*)/.exec(url)?.[1]?.replace(/\/$/, "");
  const exact = BUTTONS.find(([p]) => p === path);
  // « /carte/* » : la page d'une seule fiche, son numéro à la fin.
  return (exact ?? BUTTONS.find(([p]) => p === path?.replace(/\/[^/]+$/, "/*")))?.[1] ?? "Ouvrir le lien";
}

/** Lien seul sur sa ligne : bouton bien visible, avec l'adresse en petit dessous (on voit toujours où mène le lien). */
function button(url: string): string {
  const u = esc(url);
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px"><tr><td style="border-radius:10px;background:${NAVY}">` +
    `<a href="${u}" style="display:inline-block;padding:12px 22px;font-weight:600;font-size:15px;color:#ffffff;text-decoration:none;border-radius:10px">${buttonLabel(url)}</a>` +
    `</td></tr></table><div style="font-size:12px;color:${MUTED};word-break:break-all;margin:0 0 14px">${u}</div>`
  );
}

const JOUR = /^- ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) [^:]{1,20}) : (.+)$/;
const CHANGE = " (modifié";
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/**
 * Semaine d'un salarié (tour 260) : un jour par bloc, le jour en gras, le changement à part. En lignes serrées qui passaient à la
 * ligne au milieu d'un horaire, on ne retrouvait ni son mercredi ni ce qui avait bougé. Null : ce paragraphe n'est pas une semaine.
 */
function semaine(block: string): string | null {
  const jours = block.split("\n").map((l) => JOUR.exec(l));
  if (!jours.every((m) => m !== null)) return null;
  const entier = (s: string) =>
    texte(s).replace(/\d{2}:\d{2} – \d{2}:\d{2}/g, '<span style="white-space:nowrap">$&</span>');
  const rows = jours.map(([, jour, detail]) => {
    const at = detail!.endsWith(")") ? detail!.indexOf(CHANGE) : -1;
    const horaires = at < 0 ? detail! : detail!.slice(0, at),
      change = at < 0 ? "" : detail!.slice(at + 2, -1);
    return (
      `<tr><td style="padding:9px 0;border-top:1px solid ${BORDER}"><strong>${texte(majuscule(jour!))}</strong><br>${entier(majuscule(horaires))}` +
      `${change ? `<br><span style="font-size:13px;font-weight:600;color:${NAVY}">${entier(majuscule(change))}</span>` : ""}</td></tr>`
    );
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${INK};border-bottom:1px solid ${BORDER}">${rows.join("")}</table>`;
}

/** Corps HTML à partir du texte brut : paragraphes séparés par une ligne vide, retours à la ligne gardés. */
export function textToHtml(text: string): string {
  let foot = false;
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => {
      // Après un tiret seul sur sa ligne : pied de message en petit, sans bouton. Le réglage des e-mails (ou le désabonnement)
      // avait le même gros bouton que l'alerte, juste dessous : on ouvrait l'un pour l'autre.
      if (/^—(\n|$)/.test(block)) foot = true;
      if (foot) {
        const small = block.replace(/^—\n?/, "");
        return small
          ? `<p style="margin:14px 0;font-size:12px;color:${MUTED}">${small.split("\n").map(inline).join("<br>")}</p>`
          : "";
      }
      const week = semaine(block);
      if (week) return week;
      const lines = block.split("\n");
      const parts: string[] = [];
      let buf: string[] = [];
      const flush = () => {
        if (buf.length) parts.push(`<p style="margin:0 0 14px">${buf.join("<br>")}</p>`);
        buf = [];
      };
      for (const l of lines) {
        const only = /^\s*(https?:\/\/\S+)\s*$/.exec(l);
        if (only && trimUrl(only[1]!).rest === "") {
          flush();
          parts.push(button(only[1]!));
          continue;
        }
        // « Le planning est dans votre espace : https://… » : même bouton, une longue adresse est difficile à toucher.
        const ending = /^(.*\S\s?:)\s+(https?:\/\/\S+)$/.exec(l);
        const code = /^(.*\S\s?:)\s+(\d{6})$/.exec(l);
        if (ending && !/https?:/.test(ending[1]!) && trimUrl(ending[2]!).rest === "") {
          buf.push(inline(ending[1]!));
          flush();
          parts.push(button(ending[2]!));
        } else if (code) {
          buf.push(
            `${inline(code[1]!)}<br><strong style="font-size:28px;line-height:1.5;letter-spacing:4px">${code[2]}</strong>`,
          );
        } else if (/^— Envoyé avec ALTAIR\./.test(l)) {
          // Le bas de page de l'e-mail le dit déjà : ne reste que « Pour répondre… », en petit sous la signature.
          const reply = l.slice(l.indexOf(".") + 1).trim();
          if (reply) buf.push(`<span style="font-size:12px;color:${MUTED}">${inline(reply)}</span>`);
        } else buf.push(inline(l));
      }
      flush();
      return parts.join("");
    })
    .join("");
}

export interface LayoutOptions {
  subject: string;
  /** Nom affiché en haut : « ALTAIR » pour la boîte de la plateforme, sinon le nom du restaurant. */
  sender: string;
  /** true : e-mail envoyé par la boîte ALTAIR (en propre ou en secours) : logo ALTAIR en en-tête. */
  platform: boolean;
  /** Adresse du site (par défaut APP_URL, sinon https://altair.paris). */
  site?: string;
  /** Pixel d'ouverture (campagne, client d'accord pour la mesure) : image 1×1 invisible en fin d'e-mail. */
  pixel?: string | null;
}

/** E-mail HTML complet (tableaux et styles en ligne, lisibles par Gmail, Outlook et Apple Mail). */
export function brandedHtml(text: string, o: LayoutOptions): string {
  const site = (o.site ?? siteUrl()).replace(/\/+$/, "");
  const host = site.replace(/^https?:\/\//, "");
  const header = o.platform
    ? `<img src="${esc(site + LOGO_PATH)}" width="44" height="44" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:10px">` +
      `<span style="display:inline-block;vertical-align:middle;margin-left:12px;font-size:20px;font-weight:700;letter-spacing:2px;color:${NAVY}">${BRAND_NAME}</span>`
    : `<span style="font-size:18px;font-weight:700;color:${INK}">${esc(o.sender)}</span>`;
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<title>${esc(o.subject)}</title></head>
<body style="margin:0;padding:0;background:${IVORY};color-scheme:light only">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${IVORY}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<tr><td style="padding:0 4px 16px">${header}</td></tr>
<tr><td style="background:#ffffff;border:1px solid ${BORDER};border-radius:14px;padding:28px 28px 14px;font-size:15px;line-height:1.55;color:${INK}">${textToHtml(text)}</td></tr>
<tr><td style="padding:18px 4px 0;font-size:12px;line-height:1.5;color:${MUTED};text-align:center">
Envoyé avec <a href="${esc(site)}" style="color:${NAVY};font-weight:600;text-decoration:none">${BRAND_NAME}</a> · ${BRAND_TAGLINE}<br>
<a href="${esc(site)}" style="color:${MUTED}">${esc(host)}</a> · ${BRAND_COPYRIGHT}
</td></tr>
</table></td></tr></table>${o.pixel?.startsWith("https://") ? `<img src="${esc(o.pixel)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">` : ""}
</body></html>`;
}
