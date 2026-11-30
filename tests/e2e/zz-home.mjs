import { chromium } from "playwright";
const b = await chromium.launch();
for (const [email,pw] of [["vide@test.local","MotDePasse-Vide-2026"]]) {
  const ctx = await b.newContext(); const p = await ctx.newPage();
  await p.goto("http://localhost:3000/login"); await p.fill("#email",email); await p.fill("#password",pw); await p.click("button[type=submit]");
  await p.waitForTimeout(4000);
  console.log(email, p.url(), (await p.content()).includes("server error") ? "ERREUR" : "ok");
  await ctx.close();
}
await b.close();
