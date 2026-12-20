// Soumet chaque formulaire de chaque page avec des valeurs piégées, et note les plantages (base de test locale uniquement).
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.cwd() + "/package.json");
const { chromium } = require("playwright");
const BASE = "http://localhost:3000";
const [
  ,
  ,
  who = "direction",
  src = (process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/out-direction.json",
  out = (process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/fuzz-direction.json",
  mode = "weird",
] = process.argv;
const d = JSON.parse(readFileSync(src, "utf8"));
const norm = (p) => p.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id");
const seen = new Set();
const pages = d.results
  .filter((r) => r.status === 200 && !r.moduleError && !r.notFound && !r.error)
  .map((r) => r.path)
  .filter((p) => (seen.has(norm(p)) ? false : (seen.add(norm(p)), true)));
const DESTRUCT =
  /supprim|archiv|déconnect|deconnect|retir|révoq|revoq|vider|effacer|fermer le compte|clôtur|quitter|se déconnecter|désactiv|réinitialis|oublier|annuler la|dissocier|délier|détacher/i;
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "fr-FR", viewport: { width: 1440, height: 900 } });
const lp = await ctx.newPage();
await lp.goto(BASE + "/login");
await lp.fill("#email", `demo.${who}@altair.local`);
await lp.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([lp.waitForURL((u) => !u.pathname.startsWith("/login")), lp.click("button[type=submit]")]);
await lp.close();

const VAL =
  mode === "asis"
    ? {}
    : mode === "empty"
      ? { text: "", number: "", email: "", tel: "", url: "", textarea: "" }
      : {
          text: "<b>Zz'\"</b> 😀 ; DROP",
          number: "-99999999999.999",
          email: "pas-un-email",
          tel: "abc",
          url: "javascript:alert(1)",
          textarea: "x".repeat(6000),
        };
const results = [];
let n = 0;
async function fuzzPage(path) {
  const probe = await ctx.newPage();
  let count = 0;
  try {
    await probe.goto(BASE + path, { waitUntil: "load", timeout: 30000 });
    count = await probe.evaluate((re) => {
      const R = new RegExp(re, "i");
      return [...document.querySelectorAll("form")].filter((f) => {
        const b = f.querySelector("button[type=submit], button:not([type]), input[type=submit]");
        return (
          b && b.offsetParent && !R.test((b.innerText || b.value || "") + " " + (b.getAttribute("aria-label") || ""))
        );
      }).length;
    }, DESTRUCT.source);
  } catch {}
  await probe.close();
  for (let i = 0; i < Math.min(count, 6); i++) {
    const page = await ctx.newPage();
    const rec = { path, form: i, pageErrors: [], posts: [] };
    page.on("pageerror", (e) => rec.pageErrors.push(String(e.message).slice(0, 200)));
    page.on("response", (r) => {
      if (r.request().method() === "POST" && r.url().startsWith(BASE)) rec.posts.push(r.status());
    });
    page.on("dialog", (dlg) => dlg.accept().catch(() => {}));
    try {
      await page.goto(BASE + path, { waitUntil: "load", timeout: 30000 });
      const label = await page.evaluate(
        ({ i, re, VAL }) => {
          const R = new RegExp(re, "i");
          const forms = [...document.querySelectorAll("form")].filter((f) => {
            const b = f.querySelector("button[type=submit], button:not([type]), input[type=submit]");
            return (
              b &&
              b.offsetParent &&
              !R.test((b.innerText || b.value || "") + " " + (b.getAttribute("aria-label") || ""))
            );
          });
          const f = forms[i];
          if (!f) return null;
          f.setAttribute("novalidate", "");
          for (const el of f.querySelectorAll("input, textarea")) {
            if (el.type === "hidden" || el.type === "file" || el.disabled || el.readOnly) continue;
            const t = el.tagName === "TEXTAREA" ? "textarea" : el.type;
            if (t in VAL) {
              const setter = Object.getOwnPropertyDescriptor(
                el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
                "value",
              ).set;
              setter.call(el, VAL[t]);
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
          const b = f.querySelector("button[type=submit], button:not([type]), input[type=submit]");
          b.setAttribute("data-fuzz-submit", "1");
          return (b.innerText || b.value || "").trim().slice(0, 60);
        },
        { i, re: DESTRUCT.source, VAL },
      );
      if (label === null) {
        await page.close();
        continue;
      }
      rec.button = label;
      rec.t0 = new Date().toISOString();
      await page
        .click("[data-fuzz-submit]", { timeout: 5000 })
        .catch((e) => (rec.clickError = String(e.message).split("\n")[0]));
      await page.waitForTimeout(2500);
      rec.t1 = new Date().toISOString();
      rec.final = page.url().slice(BASE.length);
      const info = await page.evaluate(() => ({
        moduleError: !!document.querySelector("[data-module-error]"),
        text: (document.querySelector("main") || document.body).innerText.slice(0, 20000),
      }));
      rec.moduleError = info.moduleError;
      rec.globalError = /momentanément indisponible|Application error|server-side exception/i.test(info.text);
      const m = info.text.match(
        /[^\n]*(une erreur est survenue|erreur inattendue|Something went wrong|An error occurred)[^\n]*/i,
      );
      if (m) rec.errText = m[0].slice(0, 200);
    } catch (e) {
      rec.error = String(e.message).split("\n")[0];
    }
    await page.close();
    results.push(rec);
  }
}
const queue = [...pages];
const worker = async () => {
  while (queue.length) {
    const p = queue.shift();
    if (++n % 25 === 0) console.error(`${n}/${pages.length} pages, ${results.length} formulaires`);
    await fuzzPage(p);
  }
};
await Promise.all(Array.from({ length: Number(process.env.CONC || 4) }, worker));
writeFileSync(out, JSON.stringify(results, null, 1));
console.error(`fini : ${pages.length} pages, ${results.length} formulaires`);
await browser.close();
