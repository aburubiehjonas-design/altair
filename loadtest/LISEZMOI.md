# Test de charge LOCAL (jamais en production)
18 restaurants fictifs (`is_demo = true`), 20 salariés chacun.
1. `loadtest/fresh-db.sh` (base locale neuve) puis `N=18 C=6 npx tsx loadtest/seed-18.ts`
2. `pnpm build`, copier `.next/static` et `public` dans `.next/standalone`, puis `loadtest/start-app.sh` (appli sur 1 cœur)
3. `node loadtest/load.mjs <durée_s> <rythme> <copies>` et `npx tsx loadtest/trace-writer.ts <durée_s> <rythme> <copies>`
