/**
 * Prépare et envoie à l'examen d'Apple une nouvelle version des applications (v0.592, audit applis lot 3).
 * Pour chaque application : crée la version (ou renomme la version encore en préparation), y attache le build voulu,
 * remplit en français « Nouveautés », la description et les mots-clés (textes de mobile/store/<code>.md), puis l'envoie
 * à l'examen. Rien n'est envoyé si le build n'est pas encore « prêt » chez Apple.
 *
 * Variables (secrets GitHub, jamais dans le dépôt) : APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8.
 *   node mobile/scripts/apple-submit.mjs --version 0.592.0 --build 10 [--voir] [code…]
 * --voir : affiche seulement l'état de chaque application, sans rien changer.
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { apps } = JSON.parse(readFileSync(path.join(root, "src/lib/pwa/store-apps.json"), "utf8"));
const { APPLE_API_KEY_ID: kid, APPLE_API_ISSUER_ID: iss, APPLE_API_KEY_P8: p8 } = process.env;
if (!kid || !iss || !p8)
  throw new Error("Secrets Apple manquants : APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8");

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const version = opt("--version");
const build = opt("--build");
const look = argv.includes("--voir");
if (!version || !build) throw new Error("Usage : --version 0.592.0 --build 10 [--voir] [code…]");
const skip = new Set([version, build]);
const wanted = argv.filter((a) => !a.startsWith("--") && !skip.has(a));

const WHATS_NEW =
  "Navigation plus simple : retour en glissant depuis le bord de l'écran, zoom possible, tirer vers le bas pour actualiser. " +
  "Les fichiers et documents s'ouvrent correctement. Vous restez connecté 30 jours. Un message vous prévient quand une " +
  "nouvelle version de l'application est disponible.";
const WHATS_NEW_LOCATION = " Le pointage par téléphone peut utiliser votre position, avec votre accord.";

const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
function token() {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: "ES256", kid, typ: "JWT" })}.${b64({ iss, iat: now, exp: now + 900, aud: "appstoreconnect-v1" })}`;
  const sig = sign("sha256", Buffer.from(data), { key: createPrivateKey(p8.trim()), dsaEncoding: "ieee-p1363" });
  return `${data}.${sig.toString("base64url")}`;
}
async function api(method, url, body) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${url}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return {};
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${url} : ${r.status} ${JSON.stringify(json.errors ?? json)}`);
  return json;
}

/** Textes de la fiche : description complète et mots-clés, lus dans mobile/store/<code>.md. */
function storeTexts(code) {
  const md = readFileSync(path.join(root, "mobile/store", `${code}.md`), "utf8");
  const desc = md
    .split(/^## Description complète\s*$/m)[1]
    ?.split(/^## /m)[0]
    ?.trim();
  const keywords = md.match(/^\| Mots-clés Apple[^|]*\| ([^|]+) \|/m)?.[1]?.trim();
  return { description: desc || undefined, keywords: keywords || undefined };
}

const EDITABLE = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY",
]);
let failures = 0;

for (const app of apps.filter((a) => !wanted.length || wanted.includes(a.code))) {
  const tag = `${app.storeName}`;
  try {
    const found = await api("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(app.bundleId)}&limit=5`);
    const appId = found.data.find((d) => d.attributes.bundleId === app.bundleId)?.id;
    if (!appId) throw new Error("fiche introuvable dans App Store Connect");

    const builds = await api(
      "GET",
      `/v1/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(build)}&filter[preReleaseVersion.version]=${encodeURIComponent(version)}&limit=5`,
    );
    const b = builds.data[0];
    if (!b) throw new Error(`build ${build} (${version}) introuvable`);
    console.log(
      `${tag} : build ${build} état ${b.attributes.processingState}, chiffrement déclaré ${b.attributes.usesNonExemptEncryption}`,
    );

    const versions = await api("GET", `/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=20`);
    for (const v of versions.data)
      console.log(
        `${tag} :   version ${v.attributes.versionString} état ${v.attributes.appVersionState ?? v.attributes.appStoreState}`,
      );
    if (look) continue;
    if (b.attributes.processingState !== "VALID")
      throw new Error("build pas encore prêt chez Apple, relancer plus tard");
    if (b.attributes.usesNonExemptEncryption == null)
      await api("PATCH", `/v1/builds/${b.id}`, {
        data: { type: "builds", id: b.id, attributes: { usesNonExemptEncryption: false } },
      });

    const state = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;
    let ver = versions.data.find((v) => v.attributes.versionString === version);
    if (ver && !EDITABLE.has(state(ver)) && state(ver) !== "READY_FOR_REVIEW") {
      console.log(`${tag} : version ${version} déjà ${state(ver)}, rien à faire`);
      continue;
    }
    if (!ver) {
      const open = versions.data.find((v) => EDITABLE.has(state(v)));
      if (open) {
        ver = (
          await api("PATCH", `/v1/appStoreVersions/${open.id}`, {
            data: { type: "appStoreVersions", id: open.id, attributes: { versionString: version } },
          })
        ).data;
        console.log(`${tag} : version en préparation renommée en ${version}`);
      } else {
        ver = (
          await api("POST", "/v1/appStoreVersions", {
            data: {
              type: "appStoreVersions",
              attributes: { platform: "IOS", versionString: version, releaseType: "AFTER_APPROVAL" },
              relationships: { app: { data: { type: "apps", id: appId } } },
            },
          })
        ).data;
        console.log(`${tag} : version ${version} créée`);
      }
    }

    await api("PATCH", `/v1/appStoreVersions/${ver.id}/relationships/build`, { data: { type: "builds", id: b.id } });
    console.log(`${tag} : build ${build} attaché`);

    const texts = storeTexts(app.code);
    const whatsNew = WHATS_NEW + (app.location ? WHATS_NEW_LOCATION : "");
    const locs = await api("GET", `/v1/appStoreVersions/${ver.id}/appStoreVersionLocalizations?limit=50`);
    for (const l of locs.data) {
      const fr = l.attributes.locale.startsWith("fr");
      const attributes = { whatsNew };
      if (fr && texts.description) attributes.description = texts.description;
      if (fr && texts.keywords) attributes.keywords = texts.keywords;
      await api("PATCH", `/v1/appStoreVersionLocalizations/${l.id}`, {
        data: { type: "appStoreVersionLocalizations", id: l.id, attributes },
      });
      console.log(`${tag} : textes ${l.attributes.locale} à jour`);
    }

    // Envoi à l'examen : une soumission par application (réutilise celle encore ouverte s'il y en a une).
    const subs = await api(
      "GET",
      `/v1/reviewSubmissions?filter[app]=${appId}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES&limit=10`,
    );
    if (subs.data.some((s) => ["WAITING_FOR_REVIEW", "IN_REVIEW"].includes(s.attributes.state))) {
      console.log(`${tag} : déjà en attente d'examen`);
      continue;
    }
    let sub = subs.data.find((s) => ["READY_FOR_REVIEW", "UNRESOLVED_ISSUES"].includes(s.attributes.state));
    if (!sub)
      sub = (
        await api("POST", "/v1/reviewSubmissions", {
          data: {
            type: "reviewSubmissions",
            attributes: { platform: "IOS" },
            relationships: { app: { data: { type: "apps", id: appId } } },
          },
        })
      ).data;
    const items = await api("GET", `/v1/reviewSubmissions/${sub.id}/items?include=appStoreVersion&limit=20`);
    if (!items.data.some((i) => i.relationships?.appStoreVersion?.data?.id === ver.id))
      await api("POST", "/v1/reviewSubmissionItems", {
        data: {
          type: "reviewSubmissionItems",
          relationships: {
            reviewSubmission: { data: { type: "reviewSubmissions", id: sub.id } },
            appStoreVersion: { data: { type: "appStoreVersions", id: ver.id } },
          },
        },
      });
    await api("PATCH", `/v1/reviewSubmissions/${sub.id}`, {
      data: { type: "reviewSubmissions", id: sub.id, attributes: { submitted: true } },
    });
    console.log(`${tag} : ENVOYÉE À L'EXAMEN`);
  } catch (e) {
    failures++;
    console.error(`${tag} : ÉCHEC ${e.message}`);
  }
}
if (failures) process.exit(1);
