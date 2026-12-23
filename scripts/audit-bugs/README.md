# Robots de l'audit des bugs (v0.677)

Contre l'application lancée en local sur la base de démonstration (`pnpm build && pnpm start`, comme la CI e2e),
jamais contre la production. Les résultats vont dans `$AUDIT_DIR` (par défaut `/tmp/audit-bugs`).

```sh
export AUDIT_DIR=/tmp/audit-bugs DEMO_PASSWORD=… BASE_URL=http://localhost:3000
mkdir -p $AUDIT_DIR
find src/app -name page.tsx | sed 's#src/app##;s#/page.tsx##;s#/([^/]*)##g' | grep -v '\[' | sed 's#^$#/#' \
  | node -e 'process.stdout.write(JSON.stringify(require("fs").readFileSync(0,"utf8").trim().split("\n")))' > $AUDIT_DIR/routes.json
node scripts/audit-bugs/crawl.mjs direction $AUDIT_DIR/out-direction.json 1440   # toutes les pages par lien
node scripts/audit-bugs/crawl.mjs gerant $AUDIT_DIR/out-gerant.json 1440
node scripts/audit-bugs/crawl.mjs direction $AUDIT_DIR/out-mobile.json 390       # téléphone
node scripts/audit-bugs/isolation.mjs gerant $AUDIT_DIR/out-direction.json "Brasserie Démo"   # cloisonnement
ISO_EMAIL=… ISO_PASSWORD=… node scripts/audit-bugs/isolation.mjs attaquant $AUDIT_DIR/out-direction.json "Brasserie Démo"  # autre restaurant
node scripts/audit-bugs/perimetre.mjs <copie de la base> http://127.0.0.1:3100   # un restaurant ne voit pas l'autre (mode d'emploi en tête)
node scripts/audit-bugs/qfuzz.mjs                                                 # paramètres d'adresse piégés
node scripts/audit-bugs/fuzz.mjs direction $AUDIT_DIR/out-direction.json $AUDIT_DIR/fuzz.json weird  # formulaires (écrit en base)
```

Le fichier JSON de chaque robot liste les pages en erreur ; le journal du serveur (`"level":"error"`) donne la cause.
`fuzz.mjs` soumet de vrais formulaires : base de test seulement, à recréer ensuite (`pnpm db:seed-demo`).
