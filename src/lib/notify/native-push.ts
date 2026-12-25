import { appelExterne } from "@/lib/http/appel-externe";
import { createPrivateKey, createSign, sign as signData } from "node:crypto";
import { connect, type ClientHttp2Session } from "node:http2";
import { ANDROID_CHANNELS } from "./android-channels";
import type { PushLevel } from "./priority";
import type { PushOutcome, PushPayload } from "./push";

/**
 * Notifications des applications des stores (v0.414, APP-003 de l'audit du 13/12/2026).
 *
 * Une application des stores est une vue web : le Web Push du navigateur n'y fonctionne pas (ni dans WKWebView sur iPhone,
 * ni dans WebView sur Android). L'application native donne donc un jeton d'appareil (module @capacitor/push-notifications),
 * enregistré comme un appareil du centre de notifications avec une adresse de la forme :
 *  - « fcm:<jeton> » : Android, envoi par Firebase Cloud Messaging (API HTTP v1, gratuite) ;
 *  - « apns:<identifiant de l'application>:<jeton> » : iPhone/iPad, envoi direct au service Apple (APNs, HTTP/2, gratuit).
 *
 * Clés (serveur seulement, jamais dans le dépôt ; écrites dans .env par le déploiement depuis les secrets GitHub) :
 *  - ALTAIR_FCM_SERVICE_ACCOUNT : fichier JSON du compte de service Firebase, en base64 ;
 *  - ALTAIR_APNS_KEY_P8 (clé .p8 « Apple Push Notifications service », en base64), ALTAIR_APNS_KEY_ID, ALTAIR_APNS_TEAM_ID.
 * Sans clé, l'envoi est refusé proprement (« indisponible ») ; ALTAIR_PUSH_TRANSPORT=log : rien n'est envoyé (tests).
 */

export type NativeTarget = { kind: "fcm"; token: string } | { kind: "apns"; topic: string; token: string };

const FCM_TOKEN = /^[A-Za-z0-9_:-]{100,4096}$/;
const APNS_TOKEN = /^[0-9a-f]{64,200}$/;
const BUNDLE = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;

/** Adresse enregistrée pour un jeton natif, ou null si le jeton n'a pas la forme attendue. */
export function nativeEndpoint(platform: "android" | "ios", token: string, bundleId: string): string | null {
  const t = token.trim();
  if (platform === "android") return FCM_TOKEN.test(t) ? `fcm:${t}` : null;
  const hex = t.toLowerCase();
  return APNS_TOKEN.test(hex) && BUNDLE.test(bundleId) ? `apns:${bundleId}:${hex}` : null;
}

/** Lecture d'une adresse d'appareil natif ; null pour une adresse Web Push (https://…). */
export function parseNativeEndpoint(endpoint: string): NativeTarget | null {
  if (endpoint.startsWith("fcm:")) {
    const token = endpoint.slice(4);
    return FCM_TOKEN.test(token) ? { kind: "fcm", token } : null;
  }
  if (endpoint.startsWith("apns:")) {
    const [, topic = "", token = ""] = endpoint.split(":");
    return BUNDLE.test(topic) && APNS_TOKEN.test(token) ? { kind: "apns", topic, token } : null;
  }
  return null;
}

export const isNativeEndpoint = (endpoint: string) => endpoint.startsWith("fcm:") || endpoint.startsWith("apns:");

const fromB64 = (v: string | undefined) => {
  const s = (v ?? "").trim();
  if (!s) return null;
  try {
    return Buffer.from(s, "base64").toString("utf8");
  } catch {
    return null;
  }
};

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}
function fcmAccount(): ServiceAccount | null {
  const raw = fromB64(process.env.ALTAIR_FCM_SERVICE_ACCOUNT);
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    return j.project_id && j.client_email && j.private_key ? (j as ServiceAccount) : null;
  } catch {
    return null;
  }
}
/**
 * Clé .p8 d'Apple lue sous les formes rencontrées dans un secret (lot 4 des applis, v0.781) : fichier .p8 en base64 (forme
 * prévue), fichier .p8 collé tel quel, ou seulement les lignes du milieu du fichier (déjà du base64 : décodées, elles ne
 * contiennent pas « PRIVATE KEY », et le serveur répondait « clé absente » alors que le secret était bien posé). Retenue
 * seulement si c'est une vraie clé privée de courbe elliptique (celle d'Apple).
 */
export function readApnsP8(value: string | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const unescape = (t: string) => t.replace(/\\r/g, "").replace(/\\n/g, "\n");
  const body = unescape(raw);
  const decoded = unescape(fromB64(body) ?? "");
  const pem = (b64: string, label = "PRIVATE KEY") =>
    `-----BEGIN ${label}-----\n${(b64.replace(/\s+/g, "").match(/.{1,64}/g) ?? []).join("\n")}\n-----END ${label}-----\n`;
  const candidates: string[] = [];
  for (const c of [decoded, body, unescape(fromB64(decoded) ?? "")]) {
    // v0.789 : fichier .p8 collé sur une seule ligne (espaces à la place des retours) : en-têtes gardés, milieu remis en lignes.
    const m = /-----BEGIN ((?:EC )?PRIVATE KEY)-----([\s\S]*?)-----END \1-----/.exec(c);
    if (m) candidates.push(pem(m[2]!, m[1]));
  }
  // Milieu du .p8 seul (lignes de base64 sans BEGIN/END), tel quel ou passé une fois de plus en base64 par le déploiement
  // (v0.790 : forme réelle du secret de production, 272 caractères = 4 lignes du fichier Apple encodées).
  for (const c of [body, decoded]) if (c && /^[A-Za-z0-9+/=\s]+$/.test(c)) candidates.push(pem(c));
  for (const c of candidates) {
    try {
      const k = createPrivateKey(c);
      if (k.asymmetricKeyType === "ec") return k.export({ type: "pkcs8", format: "pem" }).toString();
    } catch {
      /* forme suivante */
    }
  }
  return null;
}

function apnsKey(): { p8: string; keyId: string; teamId: string } | null {
  const p8 = readApnsP8(process.env.ALTAIR_APNS_KEY_P8);
  const keyId = (process.env.ALTAIR_APNS_KEY_ID ?? "").trim(),
    teamId = (process.env.ALTAIR_APNS_TEAM_ID ?? "").trim();
  return p8 && /^[A-Z0-9]{10}$/.test(keyId) && /^[A-Z0-9]{10}$/.test(teamId) ? { p8, keyId, teamId } : null;
}

/**
 * Raison lisible quand la clé Apple n'est pas utilisable (v0.789) : quelle valeur pose problème et sa forme (longueur,
 * présence des lignes BEGIN/END), jamais son contenu. Affichée sous chaque iPhone dans Préférences › Push.
 */
export function apnsKeyProblem(): string | null {
  if (apnsKey()) return null;
  const v = process.env.ALTAIR_APNS_KEY_P8 ?? "",
    keyId = (process.env.ALTAIR_APNS_KEY_ID ?? "").trim(),
    teamId = (process.env.ALTAIR_APNS_TEAM_ID ?? "").trim();
  if (!v.trim()) return "Clé d'envoi Apple absente du serveur.";
  if (!/^[A-Z0-9]{10}$/.test(keyId))
    return `Identifiant de la clé Apple invalide (${keyId.length} caractères au lieu de 10).`;
  if (!/^[A-Z0-9]{10}$/.test(teamId))
    return `Identifiant d'équipe Apple invalide (${teamId.length} caractères au lieu de 10).`;
  if (readApnsP8(v)) return null;
  const decoded = fromB64(v.trim()) ?? "";
  const shape = decoded.includes("BEGIN") ? "fichier .p8 reconnu mais clé refusée" : "contenu sans lignes BEGIN/END";
  return `Clé d'envoi Apple illisible (${v.trim().length} caractères, ${shape}).`;
}

/** Plateformes dont les clés d'envoi sont présentes sur ce serveur. */
export function nativePushReady(): { android: boolean; ios: boolean } {
  return { android: !!fcmAccount(), ios: !!apnsKey() };
}

export const sentNativeLog: { target: NativeTarget; payload: PushPayload }[] = [];

const b64url = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const short = (s: string) => s.slice(0, 300);

/* ───── Firebase Cloud Messaging (HTTP v1) ───── */

let fcmToken: { value: string; until: number } | null = null;

async function fcmAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (fcmToken && fcmToken.until > now + 60) return fcmToken.value;
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const data = `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud, iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(data).sign(sa.private_key).toString("base64url");
  const r = await appelExterne(aud, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${data}.${sig}`,
    }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error(`Firebase : connexion refusée (${r.status})`);
  fcmToken = { value: j.access_token, until: now + (j.expires_in ?? 3600) };
  return j.access_token;
}

async function sendFcm(token: string, payload: PushPayload): Promise<PushOutcome> {
  const sa = fcmAccount();
  if (!sa)
    return {
      ok: false,
      gone: false,
      error: "Notifications Android non configurées sur le serveur (clé Firebase absente).",
    };
  const level: PushLevel = payload.level ?? "normal";
  const access = await fcmAccessToken(sa);
  const r = await appelExterne(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        message: {
          token,
          notification: { title: payload.title, body: payload.body },
          data: {
            ...(payload.href ? { href: payload.href } : {}),
            ...(payload.notice ? { notice: payload.notice } : {}),
          },
          android: {
            priority: level === "discret" ? "normal" : "high",
            ttl: "86400s",
            notification: {
              channel_id: ANDROID_CHANNELS[level].id,
              ...(payload.tag ? { tag: payload.tag } : {}),
              notification_priority:
                level === "urgent" ? "PRIORITY_MAX" : level === "discret" ? "PRIORITY_LOW" : "PRIORITY_DEFAULT",
            },
          },
        },
      }),
    },
  );
  if (r.ok) return { ok: true };
  const j = (await r.json().catch(() => ({}))) as {
    error?: { status?: string; message?: string; details?: { errorCode?: string }[] };
  };
  const code = j.error?.details?.find((d) => d.errorCode)?.errorCode ?? j.error?.status ?? "";
  // Jeton périmé (application désinstallée, notifications coupées) : l'appareil est retiré.
  // Jeton mal formé : Firebase répond 400 INVALID_ARGUMENT en citant le jeton ; on le retire aussi (audit APP-07).
  const badToken = code === "INVALID_ARGUMENT" && /registration token/i.test(j.error?.message ?? "");
  // Un 404 sans « UNREGISTERED » parle du projet Firebase, pas du jeton : le croire effaçait tous les Android d'un coup (C16-138).
  if (code === "UNREGISTERED" || badToken)
    return { ok: false, gone: true, error: "Appareil désinscrit (application désinstallée ou notifications coupées)." };
  if (r.status === 401) fcmToken = null;
  return { ok: false, gone: false, error: short(`Firebase : erreur ${r.status}${code ? ` ${code}` : ""}`) };
}

/* ───── Apple Push Notification service (HTTP/2) ───── */

let apnsJwt: { value: string; at: number } | null = null;
let apnsSession: ClientHttp2Session | null = null;

function apnsToken(k: { p8: string; keyId: string; teamId: string }): string {
  const now = Math.floor(Date.now() / 1000);
  // Apple : jeton renouvelé entre 20 et 60 minutes.
  if (apnsJwt && now - apnsJwt.at < 40 * 60) return apnsJwt.value;
  const data = `${b64url({ alg: "ES256", kid: k.keyId })}.${b64url({ iss: k.teamId, iat: now })}`;
  const sig = signData("sha256", Buffer.from(data), {
    key: createPrivateKey(k.p8),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  apnsJwt = { value: `${data}.${sig}`, at: now };
  return apnsJwt.value;
}

function apnsClient(): ClientHttp2Session {
  if (apnsSession && !apnsSession.closed && !apnsSession.destroyed) return apnsSession;
  const s = connect("https://api.push.apple.com");
  s.on("error", () => {
    if (apnsSession === s) apnsSession = null;
  });
  s.on("close", () => {
    if (apnsSession === s) apnsSession = null;
  });
  s.setTimeout(5 * 60_000, () => s.close());
  s.unref();
  apnsSession = s;
  return s;
}

/** Ferme une connexion morte : gardée, elle faisait échouer aussi les essais suivants (C16-137). */
function dropApns(s: ClientHttp2Session) {
  if (apnsSession === s) apnsSession = null;
  s.destroy();
}

async function sendApns(topic: string, token: string, payload: PushPayload, again = false): Promise<PushOutcome> {
  const k = apnsKey();
  if (!k)
    return { ok: false, gone: false, error: "Notifications iPhone non configurées sur le serveur (clé APNs absente)." };
  const level: PushLevel = payload.level ?? "normal";
  const body = JSON.stringify({
    aps: {
      alert: { title: payload.title, body: payload.body },
      ...(level === "discret" ? {} : { sound: "default" }),
      "interruption-level": level === "urgent" ? "time-sensitive" : level === "discret" ? "passive" : "active",
      ...(payload.category ? { "thread-id": payload.category } : {}),
    },
    ...(payload.href ? { href: payload.href } : {}),
    ...(payload.notice ? { notice: payload.notice } : {}),
  });
  // Connexion d'un envoi précédent, coupée depuis par Apple ou le réseau : un nouvel essai tout de suite, sur une neuve.
  const retry = !again && !!apnsSession;
  return new Promise<PushOutcome>((resolve) => {
    let done = false;
    const finish = (o: PushOutcome) => {
      if (!done) {
        done = true;
        resolve(o);
      }
    };
    try {
      const session = apnsClient();
      const req = session.request({
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization: `bearer ${apnsToken(k)}`,
        "apns-topic": topic,
        "apns-push-type": "alert",
        "apns-priority": level === "discret" ? "5" : "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 24 * 3600),
        "content-type": "application/json",
        // La même alerte renvoyée remplace la précédente ; deux alertes différentes restent affichées.
        ...(payload.tag ? { "apns-collapse-id": payload.tag.slice(0, 64) } : {}),
      });
      let status = 0,
        text = "";
      req.setTimeout(15_000, () => {
        req.close();
        dropApns(session);
        finish({ ok: false, gone: false, error: "Apple : pas de réponse." });
      });
      req.on("response", (h) => {
        status = Number(h[":status"] ?? 0);
      });
      req.setEncoding("utf8");
      req.on("data", (c: string) => {
        text += c;
      });
      const lost = (why: string) => {
        if (done) return;
        dropApns(session);
        if (!retry) return finish({ ok: false, gone: false, error: short(`Apple : ${why}`) });
        done = true;
        resolve(sendApns(topic, token, payload, true));
      };
      req.on("end", () => {
        if (!status) return lost("connexion coupée");
        if (status === 200) return finish({ ok: true });
        const reason = (() => {
          try {
            return (JSON.parse(text) as { reason?: string }).reason ?? "";
          } catch {
            return "";
          }
        })();
        if (reason === "ExpiredProviderToken" || reason === "InvalidProviderToken") apnsJwt = null;
        if (
          status === 410 ||
          reason === "BadDeviceToken" ||
          reason === "Unregistered" ||
          reason === "DeviceTokenNotForTopic"
        )
          return finish({
            ok: false,
            gone: true,
            error: "Appareil désinscrit (application désinstallée ou notifications coupées).",
          });
        finish({ ok: false, gone: false, error: short(`Apple : erreur ${status}${reason ? ` ${reason}` : ""}`) });
      });
      req.on("error", (e) => lost(e.message));
      // Connexion fermée sans erreur ni réponse : sans ce cas, l'envoi ne finissait jamais.
      req.on("close", () => lost("connexion coupée"));
      req.end(body);
    } catch (e) {
      finish({ ok: false, gone: false, error: short(`Apple : ${(e as Error).message}`) });
    }
  });
}

/** Envoi vers une application des stores. Ne lève jamais d'erreur. */
export async function sendNativePush(
  target: NativeTarget,
  payload: PushPayload,
  logOnly: boolean,
): Promise<PushOutcome> {
  if (logOnly) {
    sentNativeLog.push({ target, payload });
    return { ok: true };
  }
  try {
    return target.kind === "fcm"
      ? await sendFcm(target.token, payload)
      : await sendApns(target.topic, target.token, payload);
  } catch (e) {
    return { ok: false, gone: false, error: short((e as Error).message ?? "Erreur inconnue") };
  }
}
