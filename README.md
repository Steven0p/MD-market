# MD Market POS

Sistèm kès offline-first pou MD Market (navigatè, Windows, Linux Parrot, Android).
Manyèl itilizatè (kesye, manadjè, administratè): [docs/MANYEL.md](docs/MANYEL.md) · Spek teknik la: [docs/SPEC.md](docs/SPEC.md) ·
Enstalasyon: [docs/DEPLOY.md](docs/DEPLOY.md) · Rapò tès: [docs/RAPO-TES.md](docs/RAPO-TES.md).

| Pati | Estati |
|---|---|
| `packages/shared` — wòl/dwa, kalkil lajan, schema Zod | fini |
| `apps/api` — API Fastify + PostgreSQL | fini: faz 1, `/system/backup` |
| `apps/client` — React (kès + jesyon) | fini: kès, retou, peman kredi · voye resi (WhatsApp, PDF) · jesyon (9 seksyon) · enpòte pwodwi Excel/CSV · alèt stock ba + dat ekspirasyon · ekspò Excel/PDF/CSV · enprimant ESC/POS |
| `docker/` — PostgreSQL + API + Nginx HTTPS + sovgad | ekri (poko kouri: pa t gen Docker sou machin devlopman an) |
| `apps/desktop` — Electron Windows/Linux | fini: `.deb` (Debian/Ubuntu/Parrot) + AppImage + zip Windows · enstalatè NSIS: konpile l sou Windows |
| `apps/mobile` — Capacitor Android | fini: APK debug konpile epi verifye (poko sou yon vrè tablèt) · vèsyon siyen: [apps/mobile/README.md](apps/mobile/README.md) |

## Kòmanse (devlopman)

Bezwen Node.js 24+. Pa bezwen Postgres: san `DATABASE_URL`, API a itilize PGlite (Postgres anbake) nan `apps/api/data/`.

```bash
npm install
cp apps/api/.env.example apps/api/.env
npm run db:seed -w @mdmarket/api     # itilizatè, 2 kès, katalòg egzanp (montre sekrè aparèy yo)
npm run dev:api                      # http://localhost:3000  — dokimantasyon: /docs
npm run dev:client                   # http://localhost:5173  (lòt tèminal; /api pase pa proxy Vite a)
```

Premye fwa sou kès la: kite **Adrès sèvè a** vid, chwazi **Nouvo kès (admin)**, konekte ak
`admin@mdmarket.ht`, bay kès la yon non ak yon prefiks (egz. `K3`). Apre sa chwazi yon kesye epi antre PIN lan.

Kont seed yo: `admin@ | owner@ | manager@ | kesye1@ | kesye2@mdmarket.ht`, modpas `mdmarket123`, PIN `1234`.

**Ekran jesyon**: yon manadjè oswa pwopriyetè konekte ak PIN li, peze bouton **Jesyon** sou kès la epi antre modpas li
yon fwa (pwodwi ak pri, stock ak envantè, achte, kliyan, rapò; benefis ak journal pou pwopriyetè). Admin lan
konekte ak **email ak modpas** epi li ateri nan Itilizatè, Aparèy, Journal ak Paramèt. Sou yon aparèy ki pa yon kès,
admin, pwopriyetè ak manadjè konekte dirèk nan onglè **Jesyon** premye ekran an (`state/app.ts` → `openOffice`):
pa gen non kès ni prefiks. Chanjman yo rive sou kès
yo touswit.

**Enpòte pwodwi**: Jesyon → Pwodwi ak pri → **Enpòte**. Chwazi yon fichye Excel (`.xlsx`) oswa CSV (oswa telechaje
modèl la), gade sa ki pral fèt (nouvo, chanjman pri ak ansyen valè a, erè pa liy), epi konfime. Règ yo: SPEC §6.11.

**Enprimant resi**: bouton enprimant lan (ikòn enprimant) nan ba anlè kès la (dyalòg enprime pa defo; WebUSB/Web Serial nan Chrome/Edge;
enprimant enstale ak rezo nan aplikasyon Windows/Linux; Bluetooth ak rezo sou Android).

## Aplikasyon yo

```bash
npm run desktop                            # Electron (bezwen npm install nan apps/desktop yon fwa)
npm run dist:linux --prefix apps/desktop   # → apps/desktop/out/*.AppImage + *-amd64.deb (dist:deb = .deb sèlman)
npm run dist:win-zip --prefix apps/desktop # → apps/desktop/out/*-win-x64.zip  (dist:win = NSIS, sou Windows)
npm run android                            # build kliyan + cap sync; APK: gade apps/mobile/README.md
```

Pou aplikasyon yo louvri ak adrès sèvè magazen an deja ekri, konpile kliyan an ak `VITE_SERVER_URL=https://…` (pa janm
mete adrès la nan depo a).

Si rezo a pa estab pandan yon build (`getaddrinfo EAI_AGAIN github.com`), electron-builder ka travay san rezo:
mete `-c.electronDist=<Electron dekonprese>` (egz. yon kopi `apps/desktop/node_modules/electron/dist` san
`resources/default_app.asar`) epi, pou `.deb` la, `CUSTOM_FPM_PATH=<fpm ki deja nan ~/.cache/electron-builder>`.

## Tès

```bash
npm test          # shared + api + client (Vitest; baz PGlite an memwa, IndexedDB similye) — 226 tès
npm run typecheck
npm run bench:reports -w @mdmarket/api   # pèfòmans rapò ak 6 mwa vant (~10 min)
node apps/client/scripts/jounen-tes.mjs  # jounen tès nan Firefox (sou yon KOPI baz demo a; gade tèt fichye a)
TEST_DATABASE_URL=postgres://user:pass@localhost/postgres npm test -w @mdmarket/api   # tès API sou vrè PostgreSQL
```

Sou yon machin ki gen ti memwa: `NODE_OPTIONS=--max-old-space-size=1536 npx vitest run --maxWorkers=1`.

## Pwodiksyon

Gid konplè (Docker, sètifika, Let's Encrypt, sovgad/restorasyon, san Docker, kès, enprimant):
[docs/DEPLOY.md](docs/DEPLOY.md). Rezime:

```bash
cd docker && cp .env.example .env && nano .env     # modpas, JWT_SECRET
sh certs/self-signed.sh 192.168.1.10 pos.local    # oswa Let's Encrypt
docker compose up -d --build                      # db + api + web (HTTPS) + backup
```

San Docker:

```bash
export DATABASE_URL=postgres://mdmarket:...@db:5432/mdmarket
export JWT_SECRET=$(openssl rand -base64 48)
export NODE_ENV=production ADMIN_EMAIL=... ADMIN_PASSWORD=...   # premye admin, sèlman sou baz vid
npm start -w @mdmarket/api           # aplike migrasyon yo otomatikman lè l demare
```

Kliyan an: `npm run build:client` bay `apps/client/dist/` (chemen relatif, sèvi l ak Nginx sou menm domèn
ak API a, oswa mete adrès API a nan ekran konfigirasyon an).

Mete API a dèyè Nginx ak HTTPS (`docker/nginx/`), epi pwograme `docker/backup/backup.sh` nan cron.

## Estrikti

```
apps/api/src/
  app.ts             plugins, erè, wout (/api/v1)
  server.ts          demaraj + migrasyon
  db/                schema Drizzle, kliyan (pg | PGlite), seed, create-admin
  lib/               auth (argon2, JWT), RBAC, journal, erè
  modules/<modil>/   routes.ts (HTTP + Zod) · service.ts (lojik biznis)
apps/api/drizzle/    migrasyon SQL (0001 = trigger sync + journal append-only)
packages/shared/src/ permissions.ts · money.ts · schemas.ts · sale-number.ts
apps/client/src/
  db/local.ts        baz lokal (Dexie/IndexedDB) + outbox
  sync/engine.ts     push nan lòd → pull ak cursor, backoff, konfli
  pos/               panye, peman, katalòg, operasyon lokal (vant, kès, kliyan)
  features/          setup · auth (PIN) · cash (louvri/fèmen) · pos (ekran vant + dyalòg) · sync · office (jesyon)
  office/            apèl API tipe · lojik (maj, envantè, peryòd) · ekspò (XLSX/PDF/CSV) · seksyon pa wòl
  lib/               user-session (JWT + refresh) · escpos · printers · native (pon Electron/Android) · files
  ui/                kit · Icon + fa-icons (Font Awesome) · Brand (logo) · TopBar · ticket (modèl tikè) · printing
  assets/brand/      logo SVG (koulè, mak, resi) · logo-pdf.png
  i18n/              ht (sous) · fr
apps/desktop/        Electron: main.js (app://, IPC enpresyon) · preload.js · printing.js · rawprint.ps1
apps/mobile/         Capacitor: android/ (MdPrinterPlugin.java, network_security_config.xml)
docker/              api/web Dockerfile · docker-compose.yml · nginx/ · backup/ · certs/
```

Chanje schema a: modifye `apps/api/src/db/schema.ts`, epi `npm run db:generate -w @mdmarket/api`.

## Ekran ak aparèy

Menm entèfas la adapte ak tout gwosè, soti 320 px (ti telefòn) rive 4K:

- mwens pase 768 px lajè, oswa yon telefòn kouche: yon sèl panno alafwa (pwodwi, oswa panye), `split:` nan Tailwind;
- mwens pase 1024 px: bouton ba anlè a nan yon meni, seksyon Jesyon yo sou yon liy ki glise;
- mwens pase 640 px: tablo yo vin kat (`DataTable`, klas `.card-table`), dyalòg yo pran tout lajè a anba ekran an;
- `short:` se pou ekran ki pa wo (telefòn kouche, kès 7 pous); `pointer-coarse:` se pou dwèt (bouton 44 px).

Navigatè ki pi ansyen nou vize: Chrome/Edge 99, Firefox 97, Safari/iOS 15.4 (`build.target` nan `vite.config.ts`).

## Ikòn

Entèfas la sèvi ak ikòn **Font Awesome Free 7.3.1** (SVG), pa emoji. Pou ajoute yon ikòn: mete non l nan
`apps/client/scripts/fa-icons.mjs`, epi `npm run icons -w @mdmarket/client` (dosye `fontawesome-free-7.3.1-desktop`
la dwe bò kote depo a, oswa bay chemen an ak `FA_DIR=…`). Sèvi avè l: `<Icon name="print" />`.

## Logo ak koulè

Logo **MD Super Market** la redesine an vektè (SVG) nan `apps/client/scripts/brand/`:

- `logo.py` desine logo a (lèt yo se kontou police Inter, lisans SIL OFL) epi li ekri `svg/`: logo konplè,
  mak (san eslogan), ikòn aplikasyon, favicon, ak yon vèsyon nwa pou enprimant tèmik.
- `assets.mjs` fè tout lòt fichye yo sòti nan SVG sa yo: favicon ak ikòn web (`public/`, manifest), logo PDF,
  bitmap resi ESC/POS (`src/lib/receipt-logo.ts`), ikòn Electron (`apps/desktop/build/icon.png`), ikòn ak
  ekran demaraj Android.

Pou refè yo apre yon chanjman: `npm run brand -w @mdmarket/client` (bezwen `python3` + `fonttools`, police Inter
nan `/usr/share/fonts/opentype/inter/`, ak `playwright-core` + Firefox; bay `PLAYWRIGHT_FROM=/chemen/node_modules/`
si li pa enstale nan depo a). Apre sa, refè APK a ak pakè desktop yo pou yo pran nouvo ikòn yo.

Koulè yo (Tailwind `@theme` nan `src/index.css`): `brand` (vyolèt `#3B0F8F`, koulè prensipal la), `accent`
(zoranj `#EE8A10`), `leaf` (vèt `#22A447`). Nan kòd la, sèvi ak `<BrandLogo/>`, `<BrandMark/>` ak `<BrandStripe/>`
(`src/ui/Brand.tsx`).

Kredi: ikòn [Font Awesome Free](https://fontawesome.com) pa Fonticons, Inc., lisans
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([fontawesome.com/license/free](https://fontawesome.com/license/free)).
