/**
 * Génère le projet natif (Android + iPhone/iPad) d'une application des stores ALTAIR (v0.333).
 *
 *   node mobile/scripts/build-app.mjs <code> [--android] [--ios]
 *
 * <code> : haccp, planning, marketing, pointeuse ou commande (liste : src/lib/pwa/store-apps.json).
 * Sans --android ni --ios : les deux. Sortie : mobile/build/<code>/ (jamais commité, refait à chaque fois).
 *
 * L'application ouvre le site ALTAIR sur son module (Capacitor, `server.url`) et ajoute « AltairApp/<code> » à son
 * user-agent : le site la garde dans son module (src/proxy.ts) et adapte le menu. Ajouts natifs : icône et écran de
 * démarrage aux couleurs du module, barre d'état, écran « Pas de connexion » avec retour automatique, accès à l'appareil
 * photo (pointage, HACCP), iPad et tablettes Android.
 *
 * Variables : BUILD_NUMBER (numéro de version interne, croissant ; 1 par défaut), APP_VERSION (version affichée ;
 * version d'ALTAIR par défaut).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(mobile, "..");
const config = JSON.parse(readFileSync(path.join(root, "src/lib/pwa/store-apps.json"), "utf8"));
const args = process.argv.slice(2);
const code = args.find((a) => !a.startsWith("--"));
const app = config.apps.find((a) => a.code === code);
if (!app) {
  console.error(`Application inconnue « ${code ?? ""} ». Choix : ${config.apps.map((a) => a.code).join(", ")}`);
  process.exit(1);
}
const wantAndroid = args.includes("--android") || !args.includes("--ios");
const wantIos = args.includes("--ios") || !args.includes("--android");
const altairVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const version = process.env.APP_VERSION || altairVersion;
const build = Number(process.env.BUILD_NUMBER || 1);
if (!Number.isInteger(build) || build < 1) throw new Error("BUILD_NUMBER doit être un entier positif");

const url = `${config.host}${app.startUrl}`;
const host = new URL(config.host).hostname;
const IVORY = "#f4f0e6";
const dir = path.join(mobile, "build", app.code);
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { cwd: dir, stdio: "inherit", ...opts });

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

// 1. Projet Capacitor minimal (versions figées : une mise à jour se fait ici, testée par la CI).
const CAP = "9.2.0";
writeFileSync(path.join(dir, "package.json"), JSON.stringify({
  name: `altair-${app.code}`, private: true, version,
  dependencies: {
    "@capacitor/core": CAP, "@capacitor/android": CAP, "@capacitor/ios": CAP,
    "@capacitor/splash-screen": "9.0.2", "@capacitor/status-bar": "9.0.2", "@capacitor/app": "9.0.2",
  },
  devDependencies: { "@capacitor/cli": CAP, "@capacitor/assets": "4.0.0", sharp: "0.34.5" },
}, null, 2));
writeFileSync(path.join(dir, "capacitor.config.json"), JSON.stringify({
  appId: app.bundleId,
  appName: app.storeName,
  webDir: "www",
  backgroundColor: IVORY,
  appendUserAgent: `AltairApp/${app.code}`,
  server: { url, errorPath: "offline.html", allowNavigation: [host] },
  android: { allowMixedContent: false, captureInput: true },
  ios: { contentInset: "never", limitsNavigationsToAppBoundDomains: false },
  plugins: {
    SplashScreen: { launchShowDuration: 600, launchAutoHide: true, backgroundColor: IVORY, showSpinner: false, androidScaleType: "CENTER_INSIDE" },
    StatusBar: { style: "LIGHT", backgroundColor: IVORY, overlaysWebView: false },
  },
}, null, 2));

// 2. Pages locales : démarrage et « Pas de connexion ».
mkdirSync(path.join(dir, "www"));
const fill = (s) => s.replaceAll("__URL__", url).replaceAll("__COLOR__", app.color).replaceAll("__NAME__", app.storeName);
for (const f of ["index.html", "offline.html"]) writeFileSync(path.join(dir, "www", f), fill(readFileSync(path.join(mobile, "www", f), "utf8")));

run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"]);

// 3. Icônes et écran de démarrage, à partir de l'emblème ALTAIR (mêmes couleurs que les icônes du site).
const sharp = createRequire(path.join(dir, "package.json"))("sharp");
const base = readFileSync(path.join(root, "public/brand/altair-app-icon.svg"), "utf8");
if (!base.includes('fill="#0C3974"') || !base.includes('fill="#DE3A3A"')) throw new Error("Emblème inattendu : couleurs #0C3974 / #DE3A3A introuvables");
const tile = Buffer.from(base.replace('fill="#0C3974"', `fill="${app.color}"`).replace('fill="#DE3A3A"', `fill="${app.soft}"`));
const assets = path.join(dir, "assets");
mkdirSync(assets);
const emblem = (size) => sharp(tile, { density: 600 }).resize(size, size).png().toBuffer();
const canvas = (size, background, inner) => emblem(Math.round(size * inner)).then((e) =>
  sharp({ create: { width: size, height: size, channels: 4, background } }).composite([{ input: e, gravity: "center" }]).png());
// iPhone : plein cadre, sans transparence (Apple refuse une icône transparente).
await (await canvas(1024, app.color, 0.92)).flatten({ background: app.color }).toFile(path.join(assets, "icon-only.png"));
// Android : icône adaptative (avant-plan dans la zone sûre, fond de la couleur du module).
await (await canvas(1024, { r: 0, g: 0, b: 0, alpha: 0 }, 0.6)).toFile(path.join(assets, "icon-foreground.png"));
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: app.color } }).png().toFile(path.join(assets, "icon-background.png"));
for (const f of ["splash.png", "splash-dark.png"]) await (await canvas(2732, IVORY, 0.18)).flatten({ background: IVORY }).toFile(path.join(assets, f));

// 4. Projets natifs.
if (wantAndroid) run("npx", ["cap", "add", "android"]);
if (wantIos) run("npx", ["cap", "add", "ios"]);
const platforms = [...(wantAndroid ? ["--android"] : []), ...(wantIos ? ["--ios"] : [])];
run("npx", ["capacitor-assets", "generate", ...platforms, "--iconBackgroundColor", app.color, "--splashBackgroundColor", IVORY]);

const edit = (file, fn) => { const p = path.join(dir, file); writeFileSync(p, fn(readFileSync(p, "utf8"))); };
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "\\'");

if (wantAndroid) {
  edit("android/app/src/main/AndroidManifest.xml", (s) => s.includes("android.permission.CAMERA") ? s : s.replace(
    /(<uses-permission android:name="android.permission.INTERNET" \/>)/,
    `$1\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />`));
  edit("android/app/src/main/res/values/strings.xml", (s) => s
    .replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">${xml(app.shortName)}</string>`)
    .replace(/<string name="title_activity_main">[^<]*<\/string>/, `<string name="title_activity_main">${xml(app.storeName)}</string>`));
  edit("android/app/build.gradle", (s) => s
    .replace(/versionCode \d+/, `versionCode ${build}`)
    .replace(/versionName "[^"]*"/, `versionName "${version}"`)
    // Signature de publication (clé d'envoi Google Play) : lue dans l'environnement au moment de la compilation, jamais écrite ici.
    .replace(/    buildTypes \{\n        release \{/, `    signingConfigs {
        release {
            if (System.getenv("ANDROID_KEYSTORE_FILE")) {
                storeFile file(System.getenv("ANDROID_KEYSTORE_FILE"))
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: "upload"
                keyPassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (System.getenv("ANDROID_KEYSTORE_FILE")) signingConfig signingConfigs.release`));
}

if (wantIos) {
  edit("ios/App/App/Info.plist", (s) => {
    const add = {
      CFBundleDisplayName: app.shortName,
      NSCameraUsageDescription: app.camera,
      NSPhotoLibraryUsageDescription: "Choisir une photo déjà prise pour l'ajouter dans ALTAIR.",
      ITSAppUsesNonExemptEncryption: false,
    };
    for (const [k, v] of Object.entries(add)) {
      const value = typeof v === "boolean" ? `<${v}/>` : `<string>${xml(v).replaceAll("\\'", "'")}</string>`;
      const re = new RegExp(`<key>${k}</key>\\s*<(string>[^<]*</string|true/|false/)>`);
      s = re.test(s) ? s.replace(re, `<key>${k}</key>\n\t${value}`) : s.replace(/<dict>/, `<dict>\n\t<key>${k}</key>\n\t${value}`);
    }
    return s;
  });
  edit("ios/App/App.xcodeproj/project.pbxproj", (s) => s
    .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`));
}

run("npx", ["cap", "sync", ...(wantAndroid && !wantIos ? ["android"] : !wantAndroid && wantIos ? ["ios"] : [])]);

// Fiche de l'application à côté du projet (textes des stores).
const listing = path.join(mobile, "store", `${app.code}.md`);
if (existsSync(listing)) cpSync(listing, path.join(dir, "fiche-store.md"));
console.log(`\n${app.storeName} (${app.bundleId}) ${version} (${build}) : ${dir}`);
