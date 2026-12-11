/**
 * Enregistre chez Apple les identifiants des 5 applications (bundle IDs), s'ils n'existent pas encore (v0.335).
 * Nécessaire avant de créer les fiches dans App Store Connect. Sans effet si tout existe déjà.
 *
 * Variables (secrets GitHub, jamais dans le dépôt) : APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8.
 *   node mobile/scripts/apple-register.mjs [code…]
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { apps } = JSON.parse(readFileSync(path.join(root, "src/lib/pwa/store-apps.json"), "utf8"));
const { APPLE_API_KEY_ID: kid, APPLE_API_ISSUER_ID: iss, APPLE_API_KEY_P8: p8 } = process.env;
if (!kid || !iss || !p8) throw new Error("Secrets Apple manquants : APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8");

const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
function token() {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: "ES256", kid, typ: "JWT" })}.${b64({ iss, iat: now, exp: now + 900, aud: "appstoreconnect-v1" })}`;
  const sig = sign("sha256", Buffer.from(data), { key: createPrivateKey(p8.trim()), dsaEncoding: "ieee-p1363" });
  return `${data}.${sig.toString("base64url")}`;
}
async function api(method, url, body) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${url}`, { method, headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${url} : ${r.status} ${JSON.stringify(json.errors ?? json)}`);
  return json;
}

const wanted = process.argv.slice(2);
for (const app of apps.filter((a) => !wanted.length || wanted.includes(a.code))) {
  const found = await api("GET", `/v1/bundleIds?filter[identifier]=${encodeURIComponent(app.bundleId)}&limit=5`);
  if (found.data.some((d) => d.attributes.identifier === app.bundleId)) { console.log(`${app.bundleId} : déjà enregistré`); continue; }
  // Nom Apple : lettres, chiffres et espaces seulement.
  const name = app.storeName.replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  await api("POST", "/v1/bundleIds", { data: { type: "bundleIds", attributes: { identifier: app.bundleId, name, platform: "IOS" } } });
  console.log(`${app.bundleId} : enregistré (${name})`);
}
