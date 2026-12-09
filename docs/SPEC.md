# MD Market POS — Spesifikasyon teknik (v1)

> Sous: *Cahier de charge POS Market* ak *MD Market Dokimantasyon POS* (folder `MD/`).
> Dokiman sa a tradui de dokiman sa yo an desizyon teknik presi pou devlopman an.
> Lè gen yon diferans, se spek sa a ki fè lwa pou kòd la; chanje l anvan ou chanje kòd la.

Estati: **v1 — faz 1, 2 ak 3 fini; faz 4 fini nan kòd (gade §13); 211 tès otomatik pase**
Dat: 2026-12-09

---

## 1. Rezime

Yon sistèm POS offline-first pou MD Market:

- **Yon sèl app React** (Vite + TypeScript) anbale ak **Capacitor** (Android) ak **Electron** (Windows, Linux Parrot);
  menm app la mache tou nan yon navigatè. iOS pa fèt an v1 (§13).
- **Yon API Node.js** (Fastify + TypeScript + Zod) ki se sèl pòt pou rive nan baz santral la.
- **PostgreSQL** se sous verite a. Chak aparèy gen yon baz lokal (**IndexedDB**, menm nan Electron ak WebView
  Android la) ak yon fil sinkwonizasyon.

Prensip ki pa negosyab yo (sòti nan dokiman an, §1.4):

1. Yon vant pa janm bloke paske rezo a koupe.
2. Done pa janm pèdi: chak ekriti fèt lokalman anvan li monte sou sèvè a.
3. Stock = sòm mouvman yo, pa yon chif nou ekrase.
4. Chak dwa verifye sou sèvè a; chak aksyon sansib ekri nan journal la.
5. Menm fonksyon kalkil (total, taks, rabè) sou kliyan an ak sou sèvè a (pakè `shared`).

---

## 2. Desizyon ki pran (pou konfime)

Cahier de charge la mande pou konfime kèk pwen anvan nou kòmanse (§12). Pou pa bloke devlopman
an, nou pran desizyon pa defo sa yo. Tout se paramèt oswa fasil pou chanje.

| Kesyon | Desizyon pa defo | Kote li chanje |
|---|---|---|
| Konbyen magazen/kès? | 1 magazen, plizyè kès (chak kès = 1 `device`) | Ajoute `store_id` an v2 si gen plizyè magazen |
| Monnen | Monnen baz **HTG**. Kliyan ka peye an **USD** (kach/kat) ak yon to chanj konfigirab. Monnen remèt toujou an HTG. | `settings.usdRate`, `settings.usdEnabled` |
| Taks | TCA **10 %** pa defo, to pa pwodwi. Pri yo **gen taks ladan yo** (TTC). | `settings.defaultTaxRate`, `settings.pricesIncludeTax` |
| MonCash / NatCash | Pa entegre an v1. Metòd `mobile` egziste pou anrejistre peman an manyèlman (ak yon referans). | Entegrasyon API an v1.1 si kliyan an vle |
| Rabè kesye | Kesye ka bay jiska **5 %** sou yon vant san otorizasyon; plis pase sa mande yon manadjè. | `settings.cashierMaxDiscountPct` |
| Stock negatif | Sèvè a **aksepte** vant lan menm si stock la vin negatif, epi li make yon alèt. | `settings.allowNegativeStock` (v1: toujou `true` pou vant) |
| Koneksyon sou kès | Email + modpas sou entènèt; **PIN** pou koneksyon rapid ak otorizasyon manadjè offline. | — |
| Kantite | Antye sèlman (pa gen pwodwi pa pwa an v1, balans pa v1). | v2: `numeric(12,3)` |
| Pri achte pou benefis | **Dènye pri achte** (`products.cost_price`), kopye sou chak liy vant nan moman sèvè a resevwa l. | v2: kou mwayen pondere |
| Lè (timezone) | `America/Port-au-Prince` pou tout rapò pa jou. | `settings.timezone` |
| Dat ekspirasyon (F10) | Dat la antre sou chak liy bon d'achte lè l resevwa. Stock pa swiv pa lo: sa ki rete nan chak lo se yon **estimasyon FIFO** (premye antre, premye soti). Alèt pou lo ki ekspire nan **30 jou** oswa ki deja ekspire. | `settings.expiryAlertDays`; v2: swiv lo yo nan vant |
| Voye resi (F6) | **WhatsApp** (lyen `wa.me` ak nimewo kliyan an), **PDF** 80 mm, fèy "Pataje" sistèm nan, oswa kopye tèks la. Pa gen SMS/email ki soti nan sèvè a an v1. | — |

---

## 3. Achitekti ak estrikti depo a

```
mdmarket-pos/                 # monorepo (npm workspaces)
  apps/
    api/                      # Fastify API  (faz 1 — kounye a)
      src/
        app.ts                # konstwi app Fastify la (plugins, wout)
        server.ts             # pwen antre (koute pò a)
        config.ts             # varyab anviwònman (valide ak Zod)
        db/                   # schema Drizzle, kliyan, migrasyon, seed
        lib/                  # erè, auth, rbac, audit, zouti
        modules/<modil>/      # routes.ts + service.ts pa modil
      drizzle/                # migrasyon SQL
      test/                   # tès entegrasyon (Vitest + PGlite)
    client/                   # React (faz 3 — kès la fini)
      src/
        db/local.ts           # baz lokal (Dexie/IndexedDB): katalòg, vant, outbox, meta
        sync/engine.ts        # fil sinkwonizasyon (push nan lòd → pull ak cursor)
        pos/                  # lojik pi: panye, peman, katalòg, operasyon lokal, kont kès
        state/app.ts          # eta app la (Zustand): faz, aparèy, itilizatè, sesyon, kach
        features/             # ekran: setup, auth, cash, pos, sync, office (jesyon)
        office/               # jesyon: apèl API tipe, lojik pi (maj, envantè, dat), ekspò (export.ts), seksyon pa wòl
        lib/user-session.ts   # sesyon itilizatè (JWT + refresh) pou ekran jesyon yo
        lib/escpos.ts         # tikè → bytes ESC/POS (paj kòd, koupe, tiwa)
        lib/printers.ts       # kalite enprimant (WebUSB, Web Serial, natif) + fil enpresyon
        lib/native.ts         # pon ak koki natif yo (Electron preload, plugin Capacitor)
        i18n/                 # ht (sous) + fr
        ui/                   # kit (Button, Modal, PinPad…), TopBar, tikè (ticket.tsx) + enpresyon (printing.ts)
      test/                   # tès lojik + tès entegrasyon kont vrè API a
    mobile/                   # Capacitor 9 → Android (plugin Java MdPrinter), §14
    desktop/                  # Electron → Windows/Linux (app://, enpresyon RAW), §14
  packages/
    shared/                   # tip, schema Zod, wòl/dwa, kalkil lajan
  docs/                       # spek sa a, gid
  docker/                     # Dockerfile, docker-compose, nginx, sovgad (backup/), sètifika (certs/)
```

### 3.1 Teknoloji backend (chwa final)

| Bezwen | Chwa | Poukisa |
|---|---|---|
| Runtime | Node.js 24 (TypeScript egzekite dirèk ak *type stripping*) | Pa bezwen etap build; menm fichye nan dev ak pwodiksyon |
| Framework HTTP | Fastify 5 | Rapid, log JSON (pino), `inject()` pou tès |
| Validasyon | Zod 4 + `fastify-type-provider-zod` | Menm schema pou kliyan/sèvè, OpenAPI otomatik |
| ORM | Drizzle ORM | SQL klè, migrasyon SQL, mache ak `pg` ak PGlite |
| Baz | PostgreSQL 16+ (pwodiksyon), PGlite (dev/tès san Docker) | |
| Hash modpas | Argon2id (`@node-rs/argon2`) | Rekòmande pa dokiman an |
| JWT | `jose` (HS256) | |
| Dokimantasyon API | `@fastify/swagger` + Swagger UI sou `/docs` | Livrab "API dokimante" |
| Tès | Vitest + PGlite an memwa | Tès entegrasyon rapid san sèvè Postgres |

### 3.1b Teknoloji kliyan (chwa final)

| Bezwen | Chwa | Poukisa |
|---|---|---|
| UI | React 19 + Vite 8 + Tailwind 4 | Yon sèl kòd pou navigatè, Electron ak Capacitor |
| Eta | Zustand 5 | Senp; panye a sove nan baz lokal la chak 300 ms (pa janm pèdi apre yon crash) |
| Baz lokal | Dexie 4 (IndexedDB) dèyè `db/local.ts` | Mache nan navigatè, Electron ak WebView Android la. Desizyon faz 4: nou kenbe IndexedDB sou Capacitor tou (yon sèl kòd, menm tès yo); chan sansib yo chifre (§10.1) |
| Ekspò | XLSX ekri a la men (ZIP *stored* + XML), PDF ak `jspdf` + `jspdf-autotable` (chaje sèlman lè yo itilize l), CSV | Fèt sou kliyan an ak menm done rapò a montre: pa gen dezyèm kòd rapò sou sèvè a |
| Enprimant | ESC/POS jenere an TypeScript (`lib/escpos.ts`) | Menm tikè a pou ekran, dyalòg enprime ak enprimant tèmik (§6.10) |
| Kalkil | `@mdmarket/shared` | Menm `computeSale` ak menm schema Zod ak sèvè a |
| PIN offline | `hash-wasm` (argon2id) | Verifye hash ki soti nan `@node-rs/argon2` sou sèvè a |
| Id | UUIDv7 | Kreye sou aparèy la, triye pa dat |
| Ikòn | Font Awesome Free 7.3.1 (SVG): `npm run icons -w @mdmarket/client` rale sèlman ikòn ki nan lis `scripts/fa-icons.mjs` la soti nan dosye `fontawesome-free-7.3.1-desktop` → `src/ui/fa-icons.ts`; konpozan `ui/Icon.tsx` | Pa gen font pou chaje (mache san entènèt), 34 ikòn = 15 Ko, koulè tèks la. **Pa gen emoji nan entèfas la.** Lisans ikòn yo: CC BY 4.0 (kredi nan README) |
| Tès | Vitest + `fake-indexeddb` + vrè API a (PGlite) | |

Konpòtman kès la (faz 3):

- **Konfigirasyon** yon sèl fwa: swa yon admin konekte epi anrejistre aparèy la (`POST /devices`), swa
  nou antre `deviceId` + `secret` ki egziste deja.
- **Koneksyon**: tiil itilizatè ki gen PIN ak dwa `sale.create` → PIN (verifye lokalman, mache san rezo).
  Email + modpas disponib kòm dezyèm chemen (bezwen rezo). Kès la bloke apre `sessionLockMinutes` san aktivite.
- **Rakousi**: F2 chèche · F4 kantite · F8 peye · F9 mete an atant · F10 rekipere · Del retire liy ·
  ↑/↓ chwazi liy · +/− kantite · Esc fèmen dyalòg. Scanner = klavye + Enter; `3*7460…` vann 3.
- **Rabè**: si kesye a depase `cashierMaxDiscountPct`, yon manadjè antre PIN li sou menm ekran an;
  id li ale nan `discountApprovedBy`. Anile yon vant mande `sale.void` menm jan (manadjè a se `actorId` op la).
- **Peman**: kach HTG, kach USD (to jounen an; montan USD awondi anwo pou li kouvri HTG la), kat,
  MonCash/NatCash (referans opsyonèl), kredi (sèlman ak yon kliyan; avètisman si limit depase). Monnen toujou an HTG.
- **Fèmti kès**: konte biyè pa biyè (HTG 1000→1, USD 100→1) + monnen an vrak. Kesye a pa wè montan
  atann lan anvan li fèmen (konte avèg); rapò a (enprimab 80 mm) montre atann, konte ak ekart.
- **Resi ak rapò**: yon sèl modèl tikè (`ui/ticket.tsx`) pou aperçu, dyalòg enprime (80 mm) ak ESC/POS (§6.10).
- **Voye resi a** (F6, bouton *Voye* apre vant lan oswa nan *Dènye vant*): nimewo telefòn kliyan an (ranpli
  poukont li si vant lan gen yon kliyan; 8 chif → `509` devan), **WhatsApp** (lyen `wa.me` ak resi a an tèks),
  **PDF** (paj 80 mm, Courier, menm liy ak papye a, `ui/receipt-share.ts`), **Pataje** (fèy pataje Android oswa
  Web Share, si platfòm nan genyen l), **Kopye**. PDF la: Android → fèy pataje; navigatè ki ka pataje fichye →
  pataje; sinon telechaje (Electron: "Anrejistre"). Anyen pa pase sou sèvè a.
  Resi a enprime poukont li apre yon vant, yon retou oswa yon peman kredi lè kès la gen yon enprimant tèmik.
- **Retou** (`↩ Retou`, manadjè apwouve ak PIN): chèche vant lan pa nimewo resi (oswa skane l). Sou rezo, kès la
  mande sèvè a (`/sync/sales/lookup`, retou lòt kès yo ladan); san rezo, se sèlman vant kès sa a. Kantite pa liy
  (≤ sa ki rete), ranbouse an kach oswa sou kredi kliyan an, remete nan stock oswa non, rezon obligatwa;
  yon fich RETOU enprime. Yon vant ki gen retou pa ka anile.
- **Kliyan peye kredi**: nan lis kliyan kès la, bouton *Peye* (kach, kat, mobil); kach la antre nan sesyon an.
  Mache san rezo (op `customer_payment.create`).

Ekran jesyon (back-office, faz 3):

- **Aksè**: bouton **Jesyon** sou kès la (manadjè, pwopriyetè), oswa dirèkteman apre yon koneksyon email +
  modpas pou yon wòl ki pa vann (admin). PIN lan pa janm otantifye sou sèvè a: ekran jesyon yo mande modpas
  itilizatè a yon fwa (`UserSession`). Access token 15 min renouvle otomatikman (yon sèl refresh pou plizyè apèl
  an menm tan; renouvèlman 30 s anvan li ekspire). Si refresh la refize (401/403), sesyon an fini epi
  ekran an mande modpas la ankò. **Bloke** oswa **Dekonekte** revoke refresh token lan.
- **Seksyon pa dwa** (`office/sections.ts`): Pwodwi ak pri (`product.write`), Stock ak envantè (`stock.manage`),
  Achte (`purchase.manage`), Kliyan (`customer.credit`), Rapò (`report.sales`/`report.profit`), Itilizatè
  (`user.manage`), Aparèy (`device.manage`), Journal (`audit.read`), Paramèt (`settings.write`).
  Manadjè wè 5 premye yo; pwopriyetè wè yo + Journal; admin wè Itilizatè, Aparèy, Journal, Paramèt.
- **Pwodwi ak pri**: lis ak rechèch (non, kòd ba, SKU), filtè kategori/estati, maj (%), stock; dyalòg
  kreye/modifye (Enter scanner a pa soumèt fòm nan; aperçu maj; avètisman lè pri a chanje); se sèlman chan ki
  chanje yo ki ale sou sèvè a. Kategori: kreye, chanje non, aktive/dezaktive.
- **Stock ak envantè**: alèt anlè paj la (F10: *N pwodwi anba minimòm* → filtè; *N lo ap ekspire / deja ekspire* →
  rapò Dat ekspirasyon), nivo stock, filtè "stock ba", valè (pri achte); mouvman (antre, soti, pèt, ajisteman;
  rezon obligatwa sof pou antre) ak istorik. Envantè: fèy pou konte (Enter/↑↓ pase de yon kaz a lòt; kaz vid = pa
  konte), rezime ekart anvan konfime; detay envantè ak "sèlman liy ki gen ekart".
- **Achte**: bon d'achte (bouyon → resevwa / anile), chwazi pwodwi pa non oswa kòd ba, dat ekspirasyon;
  resepsyon ak kantite resevwa; founisè (kreye, modifye, dezaktive).
- **Rapò**: vant pa jou, pa kesye, pa pwodwi (sa ki vann plis/mwens; pri revyen pou pwopriyetè sèlman), kès yo
  (ekart an wouj), stock ba, dat ekspirasyon (lo ki rete, jou ki rete an wouj/jòn, valè pri achte), benefis
  (pwopriyetè sèlman). Peryòd rapid (jodi a, yè, 7 jou, mwa sa a, mwa pase)
  nan fizo `timezone` magazen an. Ekspò **Excel** (.xlsx: selil tipe lajan/kantite/dat, premye liy fiks, filtè),
  **PDF** (A4, tit, peryòd, rezime, total, nimewo paj) ak **CSV** (`;`, BOM UTF-8). Menm kolòn ak ekran an.
- **Kliyan**: lis ak balans, filtè "sèlman sa ki dwe", total kliyan dwe, depase limit an wouj; fich (limit kredi,
  dènye vant, dènye peman). Peman yo menm fèt sou kès la (kach la dwe antre nan yon sesyon).
- **Aparèy** (admin): lis kès yo (dènye kontak), kreye (sekrè a parèt **yon sèl fwa**, ak bouton kopye), chanje
  non/prefiks, dezaktive (pa aparèy w ap itilize a), nouvo sekrè (aparèy aktyèl la pran l poukont li).
- **Journal** (pwopriyetè li sèlman, admin): filtè aksyon, moun, objè, peryòd (jou magazen an); detay chak liy.
- **Itilizatè** (admin): kreye (modpas ≥ 8, PIN 4–6 chif opsyonèl), chanje wòl/modpas/PIN, retire PIN,
  aktive/dezaktive. Sèvè a refize retire dènye admin aktif la (`LAST_ADMIN`).
- **Paramèt** (admin): magazen (non, adrès, telefòn, mesaj resi), lajan ak taks (to dola, aksepte USD, TCA pa
  defo, pri ak TCA ladan), kès (limit rabè kesye, blokaj otomatik, alèt ekspirasyon an jou, fizo, lang). Paramèt ak Journal montre eta
  dènye sovgad la (`/system/backup`, §11.1).
- Chak ekriti ki touche kès la (katalòg, stock, itilizatè, paramèt) lanse yon sinkwonizasyon touswit
  (`syncNow`), konsa kès la wè chanjman an san tann 20 s.

### 3.2 Kouch yo nan yon modil

- `routes.ts`: deklare wout la, schema Zod (antre/sòti), dwa ki nesesè; li rele sèvis la.
- `service.ts`: lojik biznis la; li resevwa `db` (oswa yon tranzaksyon) epi li pa konnen HTTP.

Konsa lojik la ka teste dirèkteman, epi sinkwonizasyon an (`/sync/push`) rele **menm** fonksyon
sèvis yo ak wout REST yo.

---

## 4. Konvansyon done

| Sijè | Règ |
|---|---|
| ID | UUID (v7 rekòmande sou kliyan an). Aparèy la kreye id la; sèvè a aksepte l tèl kèl. |
| Lajan | **Antye an santim** (1 HTG = 100). Pa janm float pou lajan. Kolòn `bigint`. |
| To taks | **Basis points** antye: 10 % = `1000`. |
| To chanj | `numeric(12,4)`: konbyen HTG pou 1 USD (egz. `132.5000`). |
| Awondi | Mwatye monte (half-up) sou santim, nan `shared/money.ts` sèlman. |
| Dat | `timestamptz` an UTC. `created_at` = lè aksyon an fèt sou aparèy la; `received_at` = lè sèvè a resevwa l. |
| Non kolòn | `snake_case` nan baz la, `camelCase` nan JSON API a. |
| Efase | Pa janm efase done istorik: `active = false`. Kle etranjè `ON DELETE RESTRICT`. |
| Lang | Mesaj erè API an Kreyòl; `code` erè an anglè (estab pou kliyan an tradui). |

### 4.1 Nimewo vant

`<prefiks aparèy>-<AAAAMMJJ>-<sekans 4 chif>`, egz. `K1-20261208-0042`.
Aparèy la jenere l (sekans pa jou pa aparèy). `sales.number` inik; si yon lòt vant (lòt id) gen
menm nimewo a, sèvè a reponn `409 SALE_NUMBER_TAKEN`.

---

## 5. Modèl done (PostgreSQL)

Tab ki make **(sync↓)** desann sou aparèy yo; yo gen `updated_at` ak `version`
(`version` = valè yon sekans global `sync_version_seq`, mete pa yon trigger sou chak INSERT/UPDATE).
Pou `users` ak `devices`, se sèlman chan aparèy yo itilize ki ogmante `version` (pa `failed_logins`,
`locked_until`, `last_seen_at`, `secret_hash`), konsa cursor la rete estab.

| Tab | Chan prensipal | Nòt |
|---|---|---|
| `users` (sync↓) | id, name, email (inik, miniskil), password_hash, pin_hash?, role, active, failed_logins, locked_until | role: `cashier`, `manager`, `owner`, `admin`. `password_hash` pa janm desann. |
| `refresh_tokens` | id, user_id, token_hash, family_id, expires_at, revoked_at, replaced_by | Rotasyon + deteksyon reyitilizasyon |
| `devices` (sync↓) | id, name, prefix (inik), secret_hash, active, last_seen_at | Chak kès/aparèy anrejistre |
| `categories` (sync↓) | id, name, active | |
| `products` (sync↓) | id, sku?, barcode? (inik), name, category_id?, cost_price, sale_price, tax_rate, min_stock, quick_key, active | Endèks sou barcode, name (trigram pou rechèch) |
| `stock_moves` | id, product_id, qty (siyen, ≠ 0), type, source_type, source_id?, reason?, user_id, device_id?, created_at, version | type: `in`, `out`, `adjust`, `loss`. source_type: `sale`, `void`, `refund`, `purchase`, `inventory`, `manual` |
| `suppliers` | id, name, phone, email, address, active | |
| `purchases` | id, supplier_id, status, total, note, created_by, received_by?, received_at? | status: `draft`, `received`, `cancelled` |
| `purchase_items` | id, purchase_id, product_id, qty, unit_cost, received_qty?, expiry_date? | |
| `customers` (sync↓) | id, name, phone, email?, credit_limit, note, active | Balans **kalkile** (pa estoke) |
| `customer_payments` | id, customer_id, amount, method, session_id?, user_id, created_at | Kliyan k ap peye kredi li |
| `cash_sessions` | id, user_id, device_id, opening_htg, opening_usd, expected_htg/usd, counted_htg/usd, diff_htg/usd, opened_at, closed_at?, closed_by? | **Yon sèl sesyon louvri pa aparèy** (endèks inik pasyèl) |
| `sales` | id, number (inik), device_id, session_id, user_id, customer_id?, subtotal, line_discount, cart_discount, discount, tax, total, change_due, status, discount_approved_by?, void_reason?, voided_by?, voided_at?, created_at, received_at | status: `completed`, `voided` |
| `sale_items` | id, sale_id, product_id, name (kopi), qty, unit_price, unit_cost (kopi sèvè), tax_rate (kopi), discount, cart_discount_share, tax, total | |
| `payments` | id, sale_id, method, currency, amount, rate, amount_base, reference? | method: `cash`, `card`, `mobile`, `credit`. `amount` nan monnen peman an; `amount_base` an HTG |
| `refunds` | id, sale_id, session_id?, user_id, reason, method, amount, restock, created_at | |
| `refund_items` | id, refund_id, sale_item_id, product_id, qty, amount, tax | |
| `inventories` | id, user_id, note, created_at | Envantè fizik valide |
| `inventory_items` | id, inventory_id, product_id, expected, counted, diff | |
| `settings` (sync↓) | id = 1, data (jsonb), updated_at, version | Valide ak `settingsSchema` |
| `audit_log` | id, user_id?, device_id?, action, entity, entity_id, detail (jsonb), ip, created_at | **Append-only**: yon trigger refize UPDATE/DELETE |
| `sync_ops` | op_id, device_id, entity, op, status, result, created_at | Memwa operasyon sync deja trete (idanpotans) |

Kontrent:

- `CHECK` pou kantite > 0 (sof `stock_moves.qty` ki ≠ 0) ak montan ≥ 0.
- Endèks: `products(barcode)`, `products(name)`, `sales(created_at)`, `sales(session_id)`,
  `stock_moves(product_id, created_at)`, `payments(sale_id)`, `audit_log(created_at)`.

---

## 6. Règ biznis

### 6.1 Kalkil yon vant (`shared/money.ts`)

Pou chak liy:

1. `gross = unit_price × qty`
2. `afterLine = gross − discount` (rabè liy, `0 ≤ discount ≤ gross`)
3. Rabè sou total (`cart_discount`) separe sou liy yo pwopòsyonèlman ak `afterLine`
   (metòd pi gwo rès pou sòm nan egzak) → `cart_discount_share`.
4. `net = afterLine − cart_discount_share`
5. Taks:
   - pri TTC (`pricesIncludeTax = true`): `tax = round(net × rate / (10000 + rate))`, `total = net`
   - pri HT: `tax = round(net × rate / 10000)`, `total = net + tax`

Vant lan: `subtotal = Σ gross`, `discount = Σ discount liy + cart_discount`, `tax = Σ tax`,
`total = Σ total liy`.

Sèvè a **rekalkile** total yo ak menm fonksyon an. Si sa kliyan an voye pa menm →
`400 TOTALS_MISMATCH` (operasyon sync la ale nan eta `conflict`).

### 6.2 Peman

- `amount_base = round(amount × rate)`; pou HTG `rate = 1`.
- `Σ amount_base − change_due = total` (egzak).
- `change_due > 0` sèlman si gen yon peman `cash`, epi `change_due ≤ Σ amount_base cash`.
- Monnen remèt toujou an HTG.
- `credit` mande yon kliyan. Si balans lan depase `credit_limit`, sèvè a aksepte (vant lan fèt deja)
  men li ekri `customer.credit_limit_exceeded` nan journal la.
- Sèvè a kenbe to chanj aparèy la te itilize a (pa to aktyèl la).

### 6.3 Kreye yon vant

Nan yon sèl tranzaksyon:

1. Si `sales.id` egziste deja → retounen vant ki egziste a (idanpotan, `200`).
   Apre sa, tcheke **total ak peman yo anvan** depandans yo (sesyon, kliyan): yon operasyon ki pa janm
   ka pase dwe tounen `conflict` touswit, pa `failed` (sinon sync la ta re-eseye l san fen).
2. Sesyon kès la dwe egziste, pou menm aparèy la, epi vant lan pa ka pi ta pase fèmti sesyon an.
3. Aktè a dwe gen dwa `sale.create`.
4. Rabè: si `discount / subtotal` > `cashierMaxDiscountPct` epi aktè a pa gen
   `sale.discount.unlimited` → bezwen `discountApprovedBy` (yon manager+), sinon `403 DISCOUNT_NOT_ALLOWED`.
5. Rekalkile total (6.1) ak peman (6.2).
6. Ekri `sales`, `sale_items` (ak `unit_cost` = `products.cost_price` aktyèl), `payments`,
   epi yon `stock_moves` `out` (−qty, source `sale`) pa liy.
7. Si yon pwodwi vin ak stock < 0 → `audit_log` `stock.negative` (alèt manadjè).
8. Si gen rabè → `audit_log` `sale.discount`.

Pri a: sèvè a aksepte `unit_price` aparèy la te itilize a (vant lan fèt deja). Si li diferan de pri
katalòg la, sa ekri nan journal la (`sale.price_mismatch`).

### 6.4 Anile (void)

- Sèlman `manager`, `owner`. Rezon obligatwa.
- Vant lan dwe `completed` epi pa gen okenn retou sou li (sinon `409 SALE_HAS_REFUNDS`).
- Status → `voided`; yon `stock_moves` `in` (source `void`) pa liy; peman yo pa konte ankò nan kès la.

### 6.5 Retou (refund)

- Sèlman `manager`, `owner`. Rezon obligatwa.
- Pa liy: `qty ≤ qty vann − qty deja retounen`.
- Montan pa liy = `round(sale_item.total × qty / sale_item.qty)` (rabè ak taks deja ladan l).
- `restock = true` (pa defo) → `stock_moves` `in` (source `refund`).
- Metòd `cash` → konte kòm lajan ki sòti nan sesyon louvri aparèy la. Metòd `credit` → diminye balans kliyan an.

### 6.6 Sesyon kès

- Louvri: `opening_htg`, `opening_usd`. Yon sèl sesyon louvri pa aparèy (`409 SESSION_ALREADY_OPEN`).
- Pa gen vant san sesyon louvri.
- Fèmen: kesye a (pou pa li) oswa manager+. Sèvè a kalkile:
  - `expected_htg = opening_htg + Σ peman cash HTG (vant completed) − Σ change_due (vant completed) − Σ retou cash + Σ customer_payments cash`
  - `expected_usd = opening_usd + Σ peman cash USD (vant completed)`
  - `diff = counted − expected` (negatif = manke lajan).
- Ouvèti ak fèmti ekri nan journal la.
- Sou kès la, montan atann lan kalkile lokalman ak menm fòmil la (vant aparèy la sèlman); se chif sèvè a ki final
  lè tout operasyon yo fin monte.

### 6.7 Stock

- Stock aktyèl = `Σ stock_moves.qty` pa pwodwi.
- Mouvman manyèl (`manager+`): `in` (+), `out` (−), `loss` (−), `adjust` (±). Rezon obligatwa pou
  `out`, `loss`, `adjust`. Yon `out`/`loss` ki ta fè stock la negatif → `409 STOCK_INSUFFICIENT`.
- Envantè fizik: kliyan an voye kantite konte yo; sèvè a kalkile `expected` (stock teyorik),
  `diff = counted − expected`, epi li kreye yon mouvman `adjust` pou chak diferans ≠ 0.
- Alèt: pwodwi aktif ak `stock ≤ min_stock`, oswa stock < 0.
- Alèt ekspirasyon (`/reports/expiring`): pou chak pwodwi aktif ki gen stock > 0, liy bon d'achte resevwa yo
  (ki gen `received_qty` > 0) triye soti nan pi resan an; stock aktyèl la plase sou yo nan lòd sa a (FIFO: sa ki
  rive an premye soti an premye). Yon lo parèt si yon pati rete (`remaining = min(lot, stock − sa ki pi resan)`)
  epi `expiry_date ≤ jodi a (fizo magazen an) + jou`. `days` pa defo = `settings.expiryAlertDays` (0–365).
  Antre manyèl yo pa konte kòm lo: yon antre manyèl apre yon achte ka fè alèt la pi laj, pa pi piti.
- Nòt teknik: sous-rekèt korelasyon yo (`Σ qty` pa pwodwi, liy/ajisteman pa envantè) ekri ak alyas klè
  (`sm.product_id = "products"."id"`). Nan yon `select` sou yon sèl tab, Drizzle pa mete non tab la devan
  kolòn yo, epi yon `"id"` san prefiks t ap mare ak tab anndan an (sa te bay stock 0 pou tout pwodwi).

### 6.8 Achte

- Bon `draft` → modifyab. `receive` → kreye yon `in` (source `purchase`) pa liy (kantite resevwa,
  pa defo kantite kòmande), mete `products.cost_price = unit_cost`, status `received`.
- `cancel` sèlman sou `draft`.

### 6.9 Kliyan ak kredi

- `balance = Σ peman credit (vant completed) − Σ retou credit − Σ customer_payments`.
- `customer_payments` (kliyan k ap remèt lajan) — si li cash, li antre nan sesyon kès la.

### 6.10 Enprimant resi ak tiwa

- Konfigirasyon an pa kès (baz lokal, `meta.printer`), bouton enprimant lan nan ba anlè a: kalite, papye 80 mm (48 kolòn)
  oswa 58 mm (32), paj kòd (PC850 pa defo, PC858, WPC1252, san aksan), koupe otomatik, tiwa.
- Kalite: dyalòg enprime (navigatè), WebUSB ak Web Serial (Chrome/Edge, san koki natif), enprimant enstale
  (Electron: fil Windows/CUPS an RAW), rezo TCP 9100 (Electron, Android), Bluetooth SPP (Android). Ekran an montre
  sèlman sa platfòm nan ka fè.
- Kòmand ESC/POS: `ESC @`, `ESC t n`, `ESC E` (fonse), `GS ! 0x11` (doub), `ESC d n`, `GS V 66 0` (koupe),
  `ESC p 0 25 250` (tiwa). Karaktè ki pa nan paj kòd la vin san aksan (`printable`).
- Tiwa a louvri sèlman pou yon vant `completed` ki gen yon peman kach (`cfg.drawer`). Louvri l pou tès mande
  `cash.session.manage`. Yon reyenpresyon pa louvri tiwa a.
- Yon sèl travay alafwa (fil). Enpresyon otomatik (apre vant/retou/peman) pa janm bloke kès la: si l echwe,
  bouton enprimant lan vin wouj (ak yon ikòn avètisman) epi li bay rezon an; bouton *Enprime* la tonbe sou dyalòg navigatè a.
- Kòd erè (`PrinterError`): `NOT_SUPPORTED`, `NOT_CONFIGURED`, `NOT_FOUND`, `NO_ENDPOINT`, `SEND_FAILED`,
  `BLUETOOTH_OFF`, `PERMISSION_DENIED` (plugin Android an voye menm kòd yo), tradui ht/fr.

### 6.11 Enpòte pwodwi (Excel/CSV)

Pou mete katalòg la an plas oswa chanje anpil pri yon sèl kou (Jesyon → Pwodwi ak pri → *Enpòte*).

- **Fichye**: `.xlsx` (Excel, LibreOffice, Google Sheets) oswa CSV (`;`, `,` oswa tab; UTF-8 oswa Windows-1252 jan
  Excel an franse anrejistre l). Premye fèy la sèlman. Yon ansyen `.xls` refize ak yon mesaj ki di kijan pou
  anrejistre l an `.xlsx`. Maksimòm 10 Mo ak 5 000 liy pa fichye. Kliyan an li fichye a li menm (`office/import.ts`,
  san bibliyotèk): `DecompressionStream` dekonprese `.xlsx` la.
- **Kolòn**: liy tit la se premye liy nan 30 premye yo ki gen yon kolòn non ak yon kolòn pri vant. Non kolòn yo
  rekonèt an kreyòl, franse oswa angle, san konte aksan, majiskil ni sa ki nan parantèz (`Non`/`Nom`/`Désignation`,
  `Pri vant`/`Prix de vente`/`PV`, `Kòd ba`/`Code-barres`/`EAN`, `SKU`/`Référence`, `Kategori`/`Famille`,
  `Pri achte`/`Prix d'achat`, `TCA`/`TVA`, `Stock minimòm`/`Seuil`, `Bouton rapid`, `Stock inisyal`/`Quantité`).
  Lòt kolòn yo pa itilize (ekran an di ki yo). Yon modèl `.xlsx` ka telechaje nan fenèt la.
- **Valè**: pri `1 250,00`, `1250.5`, `125 HTG` oswa yon selil nonm; TCA `10`, `10 %` oswa yon selil pousantaj
  (0,1); `wi`/`oui`/`x`/`1` pou bouton rapid. Yon kaz vid = pa chanje valè pwodwi a (oswa valè pa defo a pou yon
  nouvo pwodwi: pri achte 0, TCA paramèt la, stock minimòm 0). Yon kòd ba Excel chanje an `7,46E+12` refize (pa gen
  tout chif yo ankò). Liy vid sote; nimewo liy yo se nimewo Excel la.
- **Rekonesans**: pa kòd ba, answit pa SKU, answit (sèlman si liy lan pa gen ni kòd ba ni SKU) pa non san konte
  majiskil. Pwodwi a jwenn → li chanje (sèlman chan ki diferan; yon pwodwi dezaktive vin aktif ankò). Pa jwenn →
  li kreye. Kategori yo jwenn oswa kreye pa non (san konte majiskil).
- **Erè pa liy** (liy lan sote, lòt yo pase): non oswa pri vant ki manke, valè ki pa bon, menm kòd ba/SKU/non
  de fwa nan fichye a (`DUPLICATE_IN_FILE`; kliyan an tcheke tout fichye a, sèvè a chak demann), kòd ba yon pwodwi
  ak SKU yon lòt (`BARCODE_SKU_MISMATCH`), plizyè pwodwi ak menm non an (`AMBIGUOUS_NAME`), dwa ki manke
  (`FORBIDDEN`).
- **Stock inisyal**: sèlman pou yon nouvo pwodwi, kòm mouvman `in` rezon « Stock inisyal (enpòtasyon) ». Pou yon
  pwodwi ki egziste, stock la pa chanje (nòt « fè yon envantè »).
- **De etap**: `dryRun: true` bay sa ki t ap fèt (nouvo, chanjman ak ansyen valè yo, menm jan, erè, nouvo kategori)
  san ekri anyen; apre konfimasyon menm liy yo voye ankò. Chak demann (1 000 liy maksimòm) ekri nan yon sèl
  tranzaksyon. Yon fichye ki gen plis pase 1 000 liy pati an plizyè demann youn apre lòt; si youn echwe, sa ki
  deja pase rete, epi voye menm fichye a ankò pa double anyen (pwodwi yo rekonèt, stock inisyal la pa ajoute ankò).
- **Dwa**: `product.write` pou enpòte; `price.change` pou chanje pri vant oswa pri achte yon pwodwi ki egziste;
  `stock.manage` pou stock inisyal.
- **Journal**: `product.create`, `product.price_change`, `product.update`, `stock.move`, `category.create` ak
  `detail.import = true`, plis yon liy `product.import` ak total yo. Kès yo resevwa chanjman yo nan pwochen sync.

---

## 7. Wòl ak dwa (RBAC)

Defini nan `packages/shared/src/permissions.ts`; sèvè a verifye **chak** wout.

| Dwa | cashier | manager | owner | admin |
|---|:-:|:-:|:-:|:-:|
| `sale.create` (vann, louvri/fèmen kès li) | wi | wi | wi | |
| `sale.discount.unlimited` | limite | wi | wi | |
| `sale.void`, `sale.refund` | | wi | wi | |
| `sale.read.all` (wè tout vant) | pa li | wi | wi | |
| `cash.session.manage` (fèmen sesyon lòt moun, wè tout) | | wi | wi | |
| `product.write`, `price.change` | | wi | wi | |
| `stock.manage`, `purchase.manage`, `supplier.manage` | | wi | wi | |
| `customer.write` | wi | wi | wi | |
| `customer.credit` (limit kredi) | | wi | wi | |
| `report.sales` | | wi | wi | |
| `report.profit` | | | wi | |
| `user.manage`, `device.manage`, `settings.write` | | | | wi |
| `audit.read` | | | wi (li sèlman) | wi |

Tout itilizatè konekte ka li pwodwi, kategori ak paramèt yo.

---

## 8. API (`/api/v1`)

REST + JSON. Tout wout (sof `login`, `refresh`, `device-token`, `health`) mande
`Authorization: Bearer <token>`. Wout ki konsène yon kès (vant, sesyon) li aparèy la nan header
`X-Device-Id`. Dokimantasyon OpenAPI otomatik sou **`/docs`**.

Fòma erè:

```json
{ "error": { "code": "STOCK_INSUFFICIENT", "message": "Stock pa ase pou pwodwi sa a", "details": { } } }
```

Kod HTTP: `200/201` siksè · `400` done envalid · `401` pa konekte/token ekspire · `403` pa gen dwa ·
`404` pa jwenn · `409` konfli · `429` twòp demann · `500` erè sèvè.

### 8.1 Otantifikasyon

| Metòd | Wout | Deskripsyon |
|---|---|---|
| POST | `/auth/login` | email + modpas → `accessToken` (15 min) + `refreshToken` (30 jou) + user |
| POST | `/auth/refresh` | Rotasyon refresh token. Yon token ki deja itilize → tout fanmi an revoke |
| POST | `/auth/logout` | Revoke refresh token an |
| GET | `/auth/me` | Itilizatè aktyèl la ak dwa li |
| POST | `/auth/change-password` | Modpas aktyèl + nouvo (min 8 karaktè) |
| POST | `/auth/device-token` | `deviceId` + `secret` → token aparèy (pou `/sync`) |

Blokaj: 5 echèk → kont lan bloke 15 min. Limit to: 10 demann/min/IP sou `login`.

### 8.2 Itilizatè ak aparèy (admin)

| Metòd | Wout | Deskripsyon |
|---|---|---|
| GET/POST | `/users` | Lis / kreye |
| GET/PATCH | `/users/:id` | Detay / modifye (non, wòl, aktif, nouvo modpas, PIN) |
| GET/POST | `/devices` | Lis / anrejistre yon aparèy → retounen `secret` **yon sèl fwa** |
| PATCH | `/devices/:id` | Non, prefiks, aktif |
| POST | `/devices/:id/rotate-secret` | Nouvo sekrè |

### 8.3 Katalòg

| Metòd | Wout | Dwa | Deskripsyon |
|---|---|---|---|
| GET | `/categories` | tout | Lis |
| POST/PATCH | `/categories`, `/categories/:id` | manager+ | Kreye / modifye |
| GET | `/products` | tout | `?q=` `?barcode=` `?categoryId=` `?active=` `?page=` `?pageSize=`; chak pwodwi gen `stock` |
| GET | `/products/:id` | tout | Detay + stock |
| POST | `/products` | manager+ | Kreye |
| PATCH | `/products/:id` | manager+ | Modifye (chanjman pri → journal) |
| DELETE | `/products/:id` | manager+ | Dezaktive |
| POST | `/products/import` | manager+ | Enpòte liy yon fichye (§6.11): `{ dryRun, rows[] }` (1–1 000 liy) → total + rezilta chak liy |

### 8.4 Stock ak achte

| Metòd | Wout | Dwa | Deskripsyon |
|---|---|---|---|
| GET | `/stock` | manager+ | Stock pa pwodwi; `?belowMin=true`, `?q=` |
| GET | `/stock/:productId/moves` | manager+ | Istorik mouvman |
| POST | `/stock/moves` | manager+ | Antre, sòti, pèt, ajisteman |
| POST | `/stock/inventory` | manager+ | Valide yon envantè fizik |
| GET | `/stock/inventories`, `/stock/inventories/:id` | manager+ | Istorik envantè |
| GET/POST | `/suppliers`, PATCH `/suppliers/:id` | manager+ | Founisè |
| GET/POST | `/purchases`, GET/PATCH `/purchases/:id` | manager+ | Bon d'achte |
| POST | `/purchases/:id/receive` | manager+ | Resevwa machandiz |
| POST | `/purchases/:id/cancel` | manager+ | Anile yon brouyon |

### 8.5 Kès ak vant

| Metòd | Wout | Dwa | Deskripsyon |
|---|---|---|---|
| POST | `/cash-sessions/open` | cashier+ | Louvri sesyon aparèy la |
| GET | `/cash-sessions/current` | cashier+ | Sesyon louvri aparèy la |
| GET | `/cash-sessions` | manager+ | Lis (`?status=open\|closed`) |
| GET | `/cash-sessions/:id` | pa li / manager+ | Detay + rezime lajan |
| POST | `/cash-sessions/:id/close` | pa li / manager+ | Fèmen ak lajan konte |
| POST | `/sales` | cashier+ | Anrejistre yon vant (liy + peman) — idanpotan sou `id` |
| GET | `/sales` | pa li / manager+ | `?from` `?to` `?userId` `?status` `?sessionId` |
| GET | `/sales/:id` | pa li / manager+ | Detay (liy, peman, retou) |
| POST | `/sales/:id/void` | manager+ | Anile (rezon) |
| POST | `/sales/:id/refund` | manager+ | Retou pasyèl oswa total |

Kès la fè retou yo ak op `sale.refund` (§9.2), pa ak wout REST la.

### 8.6 Kliyan

| Metòd | Wout | Dwa | Deskripsyon |
|---|---|---|---|
| GET/POST | `/customers` | cashier+ | Lis (`?q=`) / kreye |
| GET/PATCH | `/customers/:id` | cashier+ (limit kredi: manager+) | Fich + balans + dènye acha |
| POST | `/customers/:id/payments` | cashier+ | Kliyan peye kredi li |

### 8.7 Rapò, paramèt, journal

| Metòd | Wout | Dwa | Deskripsyon |
|---|---|---|---|
| GET | `/reports/sales-daily` | manager+ | Pa jou: kantite, total, tikè mwayen, rabè, taks |
| GET | `/reports/sales-by-cashier` | manager+ | Pa kesye |
| GET | `/reports/sales-by-product` | manager+ | Pa pwodwi (`?limit`, `?order=asc\|desc`) |
| GET | `/reports/low-stock` | manager+ | Pwodwi anba minimòm oswa negatif |
| GET | `/reports/expiring` | manager+ | Lo ki ekspire nan `?days=` jou (pa defo `expiryAlertDays`) oswa ki deja ekspire (§6.7) |
| GET | `/reports/profit` | owner | Vant nèt (san taks) − kou |
| GET | `/reports/cash-sessions` | manager+ | Ekart kès pa sesyon |
| GET | `/settings` | tout | Paramèt magazen an |
| PATCH | `/settings` | admin | Modifye |
| GET | `/audit` | owner, admin | `?action` `?userId` `?entity` `?from` `?to` (jou magazen an) |
| GET | `/system/backup` | owner, admin | Eta sovgad: `{ configured, lastSuccess: {at,file,size}, lastError: {at,message} }` |
| GET | `/health` | piblik | `{ status: "ok", db: "ok" }` |

Tout rapò (ak `/audit`, `/sales`, `/purchases`, `/cash-sessions`) pran `?from=AAAA-MM-JJ&to=AAAA-MM-JJ`:
se jou nan fizo magazen an (`settings.timezone`), pa jou UTC (22:30 Pòtoprens = menm jou a).

Ekspò Excel/PDF/CSV: **desizyon faz 2**, yo fèt sou kliyan an (§3.1b) ak done JSON wout sa yo; pa gen
`?format=`.

### 8.8 Sinkwonizasyon (token aparèy)

| Metòd | Wout | Deskripsyon |
|---|---|---|
| POST | `/sync/push` | Voye yon lo operasyon (max 200) |
| GET | `/sync/pull?since=<cursor>&limit=` | Resevwa chanjman depi dènye cursor |
| GET | `/sync/sales/lookup?number=` | Yon vant pa nimewo resi, ak liy ak retou li (pou retou sou nenpòt kès) |

Detay nan §9.

---

## 9. Offline ak sinkwonizasyon

### 9.1 Otantifikasyon aparèy

Yon admin anrejistre chak aparèy (`POST /devices`) → li jwenn `deviceId` + `secret` (estoke an
sekirite sou aparèy la). Aparèy la itilize `POST /auth/device-token` pou jwenn yon token aparèy
pou `/sync/*`. Konsa sinkwonizasyon an mache menm si kesye ki te konekte offline a pa gen
token valab. Chak operasyon gen `actorId` (moun ki te fè aksyon an); sèvè a verifye moun sa a
aktif epi li gen dwa a.

### 9.2 Push

```json
POST /sync/push
{ "ops": [ { "opId": "uuid", "type": "sale.create", "actorId": "uuid", "data": { ... } } ] }
```

Tip operasyon v1: `cash_session.open`, `cash_session.close`, `sale.create`, `sale.void`,
`sale.refund`, `stock_move.create`, `customer.upsert`, `customer_payment.create`.

- Sèvè a trete operasyon yo **nan lòd**, chak nan pwòp tranzaksyon li.
- Repons pa operasyon: `{ opId, status: "done" | "failed" | "conflict", error? }`.
  - `done`: aplike (oswa te deja aplike — `sync_ops` sonje `opId` la).
  - `failed`: erè tanporè (egz. sesyon an poko rive) → kliyan an re-eseye ak backoff (1 s, 2 s, 4 s … max 5 min).
  - `conflict`: sèvè a refize pou toutan (done envalid, TOTALS_MISMATCH…) → yon moun dwe gade l.
- Eta fil lokal la: `pending → sending → done | failed | conflict`.

### 9.3 Pull

Repons: `{ cursor, hasMore, changes: { products, categories, users, customers, devices, settings }, stock: [{ productId, qty }] }`.

- `cursor` = dènye `version` (sekans global). `since=0` = resinkwonizasyon konplè.
- `stock` = nivo stock aktyèl pou pwodwi ki gen mouvman depi cursor la.
- `users` pa janm genyen `password_hash`; li genyen `pinHash` pou koneksyon PIN offline.

### 9.3b Fil la sou kliyan an (`sync/engine.ts`)

- Chak ekriti lokal (vant, anilasyon, sesyon, kliyan) ak op outbox li fèt nan **yon sèl tranzaksyon** IndexedDB.
- Fil la kouri chak 20 s, lè rezo a tounen (`online`), ak touswit apre chak vant. Apèl ki rive pandan yon
  sinkwonizasyon ap fèt fè l fè yon pas anplis; `await syncNow()` tann pas sa a.
- Op ki rete `sending` apre yon crash retounen `pending` lè app la demare.
- `failed` → backoff; `conflict` → badj jòn + lis pou manadjè a; "Eseye ankò" bay op la yon **nouvo** `opId`
  (sèvè a sonje repons ansyen `opId` la).
- Stock lokal = stock sèvè a nan dènye pull − vant aparèy la ki poko monte.

### 9.4 Konfli

| Done | Règ |
|---|---|
| Vant, peman, mouvman stock | Ajoute sèlman (append). Pa janm modifye; anile = nouvo operasyon. |
| Pwodwi, pri, kategori | Dènye modifikasyon sou sèvè a genyen (`updated_at`) — aparèy yo pa modifye katalòg la offline an v1. |
| Kliyan | Dènye `updated_at` genyen. Balans kalkile sou sèvè a. |
| Sesyon kès | Yon sèl sesyon louvri pa aparèy. |
| Stock negatif | Aksepte + alèt. |

---

## 10. Sekirite

- HTTPS sèlman nan pwodiksyon (Nginx), HSTS, CORS restriktif (`CORS_ORIGINS`).
- Argon2id pou modpas, PIN ak sekrè aparèy. Refresh token estoke kòm SHA-256.
- Access token 15 min; refresh 30 jou ak rotasyon; reyitilizasyon → revoke fanmi an.
- Blokaj kont apre 5 echèk (15 min) + limit to sou `login` ak `device-token`.
- Itilizatè a rechaje nan baz la sou chak demann (wòl/aktif toujou ajou).
- Tout antre valide ak Zod; Drizzle itilize rekèt paramèt (pa gen SQL konkatene).
- Log yo pa janm gen modpas, token, PIN ni sekrè (`redact` pino).
- `audit_log` pa ka modifye ni efase (trigger). Aksyon nan journal: `auth.login`, `auth.login_failed`,
  `user.*`, `device.*`, `product.price_change`, `sale.discount`, `sale.void`, `sale.refund`,
  `stock.move`, `stock.inventory`, `stock.negative`, `cash_session.open/close`, `settings.update`.
- Risk PIN: hash PIN yo desann sou aparèy yo (argon2id) epi PIN pa janm sèvi pou konekte sou sèvè a. Sou kès la
  hash yo chifre (§10.1). Android: `allowBackup=false` pou baz la pa ale nan sovgad Google.
- CSP: Nginx (`docker/nginx/security-headers.conf`) ak Electron (`app://`) voye `script-src 'self'` san
  `unsafe-eval`; Zod mache an mòd `jitless` (`lib/zod-config.ts`). Electron: `sandbox`, `contextIsolation`, pa
  gen Node nan paj la, otorizasyon navigatè refize, IPC verifye orijin `app://mdmarket`.

### 10.1 Done lokal kès yo (cahier §10)

Kès yo travay san entènèt, kidonk yo kenbe yon kopi done yo nan IndexedDB. Sa ki ta ede yon moun ki vòlè yon kès
oswa ki kopye pwofil li chifre ak **AES-256-GCM** anvan li rive sou disk la (`lib/vault.ts`, `db/sealed.ts`):

| Done | Kote | Chifre |
|---|---|---|
| Sekrè aparèy la (kle sync la) | `meta.device.secret` | wi |
| Hash PIN itilizatè yo | `users.pinHash` | wi |
| Telefòn, email, nòt kliyan | `customers.phone/email/note` | wi |
| Non kliyan, katalòg, stock, paramèt | | non (rechèch, endèks) |
| Vant, retou, peman kredi, outbox | | non: yon kle ki pèdi pa janm dwe fè pèdi yon vant |

- Fòma: `enc1:` + base64(IV 12 o ‖ tèks chifre + tag). Yon valè san `enc1:` li jan l ye (done yon ansyen vèsyon):
  demaraj la chifre l (`protectLocalData`), yon sèl fwa. Yon valè ki domaje li kòm `null`.
- Kle AES la pwoteje pa sistèm nan, dapre koki a (`protectKey`/`unprotectKey` nan `lib/native.ts`):
  - **Windows** (Electron `safeStorage`, API async): DPAPI, lye ak kont Windows lan. **Linux**: GNOME Keyring /
    KWallet; si trouso kle a pa reponn, Chromium itilize yon kle fiks (prefiks `v10`) menm lè l di `kwallet6`:
    aplikasyon an make l `basic_text` → fèb. Lè yon trouso kle reponn pita, kle a vlope ankò otomatikman (menm kle
    AES la, anyen pa bezwen rechifre).
  - **Android**: kle AES-256 nan **Android Keystore** (`mdmarket-vault`), materyèl kle a pa ka sòti nan telefòn nan.
  - **Navigatè**: `CryptoKey` ki pa ka ekspòte, estoke nan IndexedDB. Script paj la pa ka li kle a, men yon moun ki
    kopye pwofil navigatè a ka: **fèb**. Sou kès yo, sèvi ak aplikasyon Windows oswa Android la.
  - Jesyon → *Aparèy* montre nivo pwoteksyon kès la (vèt = fò, jòn = fèb).
- Lè sèvè a resevwa yon op `customer.upsert`, telefòn nan efase nan outbox la (sa ki poko pati yo kenbe l).
- **Kle pèdi** (pwofil kopye sou yon lòt òdinatè oswa yon lòt kont Windows, Keystore efase, chèk kle a echwe): yon
  nouvo kle kreye; itilizatè ak kliyan lokal yo efase epi kurseur sync la tounen 0 (sèvè a voye yo ankò); vant ak
  outbox pa touche. Sekrè aparèy la pa ka li: ekran konfigirasyon an louvri an mòd "Mwen gen ID ak sekrè", adrès
  sèvè a ak ID aparèy la deja ranpli; administratè a bay yon nouvo sekrè (Jesyon → Aparèy → Nouvo sekrè). Vant ki
  t ap tann yo pati apre sa.
- WebCrypto pa yon demann IndexedDB: chifre **anvan** yon tranzaksyon Dexie, dechifre **apre** (sinon tranzaksyon
  an fèmen twò bonè).
- Limit: pandan aplikasyon an ap mache, kle a disponib (yon moun ki gen sesyon Windows la louvri ka itilize kès la).
  Baz la li menm pa SQLCipher; se chan sansib yo ki chifre.

---

## 11. Konfigirasyon (varyab anviwònman API)

| Varyab | Defo | Nòt |
|---|---|---|
| `NODE_ENV` | `development` | |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | |
| `DATABASE_URL` | — | Si li vid: PGlite nan `PGLITE_DIR` |
| `PGLITE_DIR` | `./data/pglite` | `memory://` pou tès |
| `JWT_SECRET` | — | **Obligatwa** nan pwodiksyon (≥ 32 karaktè) |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | 15 minit |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | |
| `CORS_ORIGINS` | `*` nan dev | Lis separe ak vigil |
| `LOG_LEVEL` | `info` | `silent` pou tès |
| `RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_MAX` | `600` / `10` | Pa minit, pa IP |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` | `5` / `15` | Blokaj kont |
| `TRUST_PROXY` | `false` | `true` dèyè Nginx |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | — | Kreye premye admin lan sou yon baz vid |
| `BACKUP_STATUS_DIR` | — | Dosye sovgad la (li sèlman): `last-success`, `last-error` pou `/system/backup` |
| `TEST_DATABASE_URL` | — | Tès sèlman: kouri tès API yo sou yon vrè PostgreSQL (yon baz jetab pa fichye) olye PGlite |

### 11.1 Sovgad

- `docker/backup/backup.sh`: `pg_dump -Fc`, verifye ak `pg_restore --list`, `sha256`, rotasyon jou/semèn/mwa
  (14/8/12 pa defo, lyen di), kòmand `BACKUP_HOOK` pou yon kopi deyò, fichye `last-success`/`last-error` (UTC).
  Nan Docker: kontenè `backup` (cron `BACKUP_CRON`, 2:30 pa defo); san Docker: cron/systemd.
- `docker/backup/restore.sh`: verifye sha256, `pg_restore --clean --single-transaction`, apre sa
  `after-restore.sql` mete sekans `sync_version_seq` pi wo pase ansyen valè a (+10⁹) epi bay chak ranje
  sinkwonize yon nouvo vèsyon. San sa, kès yo (cursor yo pi devan) pa t ap janm resevwa done retabli yo.
- Kliyan an (Paramèt, Journal) montre: vèt si dènye sovgad la < 36 è, jòn si li twò ansyen oswa poko fèt,
  wouj si dènye a echwe. Detay enstalasyon: `docs/DEPLOY.md`.

---

## 12. Tès ak kritè akseptasyon backend

Tès otomatik (Vitest, `npm test`), chak fichye ak yon baz PGlite an memwa:

- Kalkil lajan: TTC/HT, rabè liy + total, separasyon rabè egzak, monnen, USD.
- Auth: login, echèk, blokaj, refresh rotasyon, reyitilizasyon, logout, kont dezaktive.
- RBAC: chak wòl resevwa `403` sou sa li pa gen dwa.
- Vant: kreyasyon, idanpotans (menm id 2 fwa = 1 vant), TOTALS_MISMATCH, rabè kesye > limit,
  stock bese, stock negatif → alèt, anile → stock retounen, retou pasyèl.
- Kès: louvri 2 fwa → 409, fèmen → expected/diff kòrèk ak HTG + USD + monnen + retou.
- Stock: mouvman, STOCK_INSUFFICIENT, envantè → ajisteman.
- Achte: resepsyon → stock + cost_price.
- Sync: push nan lòd, idanpotans opId, failed vs conflict, pull ak cursor/hasMore.
- Rapò: total pa jou = Σ vant completed; benefis; jou magazen an (22:30 Pòtoprens pa tonbe nan jou apre a).
- Sistèm: `/system/backup` (pa konfigire, eta li, 403 manadjè/kesye, 401 san token).
- Ekspirasyon: lo FIFO (ekspire, byento, lwen, san dat), apre yon sòti stock, `expiryAlertDays`, pwodwi inaktif,
  403 kesye, `days` envalid.
- Enpòtasyon pwodwi: `dryRun` pa ekri anyen; kreyasyon (yon sèl kategori kèlkeswa majiskil, stock inisyal, journal,
  kès la resevwa pwodwi yo nan pull); chanjman pa kòd ba, SKU, non (ak ansyen valè yo), pwodwi dezaktive ki retounen,
  stock pa touche pou yon pwodwi ki egziste, dezyèm enpòtasyon = menm jan; kòd erè yo; 403 kesye/admin, 400 validasyon.
- Tès API yo pase sou PGlite ak sou PostgreSQL 17 (`TEST_DATABASE_URL`).

Tès kliyan (`apps/client/test`):

- Lojik: `parseMoney`, panye (fizyon, rabè limite), TCA, limit rabè kesye, peman miks/USD/kredi, awondi USD,
  bouton kach rapid, kont kès, rechèch katalòg san aksan.
- Operasyon lokal (IndexedDB similye): nimewo vant pa jou lokal, vant + op nan yon tranzaksyon, peman
  enkonplè refize, stock lokal, anilasyon, sesyon (atann = baz + kach − monnen), balans kredi, vant an atant.
- Entegrasyon kont vrè API a: pull katalòg + PIN (argon2 sèvè ↔ hash-wasm), vant offline-first → push →
  anile → fèmen → ekart 0 sou sèvè a, `failed` pa bloke op ki dèyè l, `conflict` + "eseye ankò", rezo koupe.
- Jesyon (lojik): maj, chan chanje, plan envantè, CSV, peryòd dat (fizo Pòtoprens), desimal ak vigil, seksyon pa
  wòl; `UserSession` kont yon fo sèvè auth (yon sèl refresh pou apèl paralèl, renouvèlman anvan ekspirasyon,
  sesyon ekspire, pa gen refresh sou 403).
- Jesyon (entegrasyon kont vrè API a): pwodwi + nouvo pri rive sou kès la, BARCODE_TAKEN, 403 kesye; mouvman
  stock, STOCK_INSUFFICIENT, envantè; achte resevwa → stock + pri revyen + bon an bloke; rapò apre yon vant kès;
  benefis 403 pou manadjè; itilizatè + PIN sinkwonize epi verifye offline, LAST_ADMIN; to dola rive sou kès la;
  refresh reyèl apre 20 min; logout → sesyon fini.
- Ekspò: CRC32, dat Excel, kontni XLSX (selil tipe, total), tèks PDF ak paj peyizaj.
- ESC/POS: koupe liy, aliyman montan, paj kòd ak aksan, koupe/tiwa, 48/32 kolòn.
- Enprimant: kalite pa platfòm, pon Capacitor (`MdPrinter`), fil enpresyon, WebUSB pa moso, erè natif →
  `PrinterError`, enpresyon otomatik ki echwe san dyalòg. Eta sovgad (vèt/jòn/wouj).
- Voye resi: tèks mesaj la, nimewo WhatsApp (509), PDF 80 mm (yon sèl paj, menm si li long, aksan), kote fichye a
  ale (fèy pataje natif oswa anrejistre). Koulè dat ekspirasyon.
- Done lokal chifre (§10.1): AES-GCM (IV diferan chak fwa, valè domaje → null), kle navigatè ki pa ka ekspòte epi
  ki retounen apre yon redemaraj, kle sistèm (DPAPI/Keystore similye) ki pa louvri sou yon lòt òdinatè, `basic_text`
  fèb epi vlope ankò lè yon trouso kle reponn, retou sou kle navigatè; migrasyon done ansyen yo yon sèl fwa; kle pèdi → itilizatè/kliyan efase, kurseur 0,
  vant pa touche. Entegrasyon: PIN ki desann chifre epi ki toujou verifye, kliyan ki kreye sou kès la chifre, telefòn
  li efase nan outbox la apre push.
- Enpòtasyon (li fichye): tit kreyòl/franse/angle; CSV Excel franse (Windows-1252, `;`, `1 250,00`, `10 %`); `.xlsx`
  LibreOffice (dekonprese, tèks pataje, selil pousantaj, kòd ba nimerik); modèl la li tèt li; liy ki pa bon ak kòd
  `7,46E+12`; liy doub nan tout fichye a; limit liy; fichye ki pa itilizab (`.xls`, pa gen tit, vid, zip san fèy);
  CSV ak gimè; pake 1 000 liy ak rezilta yo mete ansanm.
- Ikòn: pa gen emoji nan sous entèfas la ni nan tradiksyon yo; chak ikòn Font Awesome jenere gen yon viewBox ak yon
  chemen, chak seksyon jesyon gen yon ikòn.

Tès bout-a-bout (Playwright, pa nan `npm test`): kès + jesyon nan Firefox, ekspò (fichye yo louvri nan
LibreOffice/pdftotext), sovgad → restorasyon → kès la resevwa done yo, aplikasyon Electron ak yon fo enprimant
rezo (tès, resi, tiwa, erè), aplikasyon Electron anbale, pati web Android la ak yon fo `window.Capacitor`,
voye resi (WhatsApp, PDF, kopye) ak alèt ekspirasyon (stock → rapò → Excel, paramèt), done lokal chifre (IndexedDB
li dirèkteman: pa gen PIN, telefòn ni sekrè an klè; koneksyon PIN; kle pèdi → ekran rekiperasyon → nouvo sekrè →
itilizatè yo tounen), Electron ak `safeStorage` vrè (kle a vlope, li louvri ankò apre yon redemaraj; sou machin
devlopman an KWallet pa reponn → `basic_text` fèb, jan sa dwe ye), enpòtasyon pwodwi (CSV Excel franse → apèsi:
1 chanjman pri ak ansyen valè a, 2 nouvo ak nouvo kategori, 2 erè; anyen pa ekri anvan konfimasyon; apre: pri,
stock inisyal, kategori kòrèk; modèl la telechaje), aplikasyon `.deb` la (konfigirasyon, PIN, jesyon, enpòtasyon).

**Jounen tès** (`apps/client/scripts/jounen-tes.mjs`, kritè akseptasyon): 10 vant ak rezo + 20 san rezo (5 atik
chak), yon anilasyon san rezo ak PIN manadjè, retou rezo, fèmti kès; sèvè a dwe bay stock = vant, rapò jounen = vant,
lajan atann = lajan konte. **Pèfòmans rapò** (`npm run bench:reports -w @mdmarket/api`): 6 mwa vant sou 2 kès, chak
rapò mezire. Rezilta yo: [RAPO-TES.md](RAPO-TES.md).

Total: shared 14 + API 89 + kliyan 123 = **226**.

Kritè akseptasyon (cahier de charge §12) ki depann de backend lan:
stock = vant apre yon jounen tès; rapò jounen = lajan nan kès; chak wòl fè sèlman sa li gen dwa;
8 è offline → sync san pèt.

---

## 13. Plan devlopman

| Faz | Kontni | Estati |
|---|---|---|
| 1. Backend debaz | Monorepo, shared, schema + migrasyon, auth, RBAC, katalòg, stock, kès, vant, retou, achte, kliyan, rapò JSON, paramèt, journal, sync, tès, OpenAPI | **fini** |
| 2. Backend konplè | Ekspò Excel/PDF/CSV, Docker/Nginx/HTTPS, sovgad otomatik + restorasyon | **fini** (Docker/Nginx poko janm kouri: pa t gen Docker sou machin devlopman an). Resi PDF/WhatsApp (F6) ak alèt ekspirasyon (F10) fèt tou |
| 3. Client React | Kès (panye, scanner klavye, peman, F2–F10, retou, peman kredi), baz lokal + fil sync, ekran jesyon (pwodwi, stock, achte, kliyan, rapò, itilizatè, aparèy, journal, paramèt) | **fini** |
| 4. Anbalaj | Electron (Windows/Linux), Capacitor (Android), enprimant ESC/POS, tiwa | **fini nan kòd**: `.deb` ak AppImage Linux, zip Windows konpile (`.deb` la teste: simulasyon `apt install` pa jwenn okenn depandans ki manke sou Parrot, aplikasyon an demare epi enpòte pwodwi); enstalatè NSIS bezwen Windows; APK Android debug konpile epi verifye (`aapt2`, `apksigner`), poko enstale sou yon vrè tablèt. Done lokal chifre (§10.1) fèt. Rete: iOS |
| 5. Pilòt | Yon kès, fòmasyon, ajisteman, tès sou vrè enprimant | Manyèl itilizatè ekri ([MANYEL.md](MANYEL.md)); enpòtasyon pwodwi Excel/CSV (§6.11) pou mete katalòg la |

### Pa nan v1

E-commerce, kontabilite konplè/pewòl, livrezon, ERP, balans, plizyè magazen.

---

## 14. Aplikasyon yo (faz 4)

Menm build web la (`apps/client/dist`) nan twa fòm. Kòd la konnen koki a pa `lib/native.ts`:
`window.mdmarketNative` (Electron) oswa `window.Capacitor` + plugin `MdPrinter` (Android); nan yon navigatè pa gen pon.

| | Navigatè | Electron (Windows/Linux) | Capacitor (Android 8+) |
|---|---|---|---|
| Paj la | Sèvi pa Nginx | `app://mdmarket` (fichye anndan aplikasyon an) | `https://localhost` (asset nan APK a) |
| Adrès sèvè | Menm orijin | Obligatwa (`http(s)://`) | Obligatwa, **HTTPS sèlman** |
| CORS | — | `app://mdmarket` | `https://localhost` |
| Enprimant | Dyalòg, WebUSB, Web Serial | Dyalòg, enstale (RAW), rezo | Dyalòg, Bluetooth, rezo |
| Ekspò | Telechajman | Dyalòg "Anrejistre" | Fèy "Pataje" Android (`shareFile`) |
| Kle done lokal (§10.1) | IndexedDB (fèb) | `safeStorage`: DPAPI / trouso kle Linux | Android Keystore |
| Pake | — | `npm run dist:linux` (AppImage + `.deb`), `dist:deb`, `dist:win` (NSIS, sou Windows), `dist:win-zip` | `npm run apk:debug` / `apk:release` (apps/mobile) |

- **Electron** (`apps/desktop`): yon sèl egzanplè; `--kiosk`/`MDMARKET_KIOSK=1`; F11; `MDMARKET_USER_DATA` pou yon
  pwofil apa. Enpresyon RAW: Windows → `winspool` (PowerShell + P/Invoke, `rawprint.ps1`), Linux → `lp -o raw`;
  rezo → socket TCP (7 s). Max 1 MB pa travay. IPC `vault:protect`/`vault:unprotect`: `safeStorage` pwoteje kle
  chifman done lokal yo (§10.1).
- **Android** (`apps/mobile`): Capacitor 9, minSdk 26, targetSdk 37. Plugin Java `MdPrinterPlugin`: `printRaw`
  (TCP 9100, Bluetooth SPP an moso 512 o, eseye RFCOMM sekirize apre sa ensekirize), `listBluetooth`
  (otorizasyon `BLUETOOTH_CONNECT` sou Android 12+), `shareFile` (FileProvider, sèlman `cache/exports/`),
  `shareText` (resi pa mesaj), `openUrl` (sèlman `https://wa.me` ak `api.whatsapp.com`), `protectKey`/`unprotectKey`
  (kle chifman done lokal yo, Android Keystore, §10.1).
  `network_security_config`: pa gen HTTP, CA itilizatè aksepte (sètifika lokal magazen an). Ekran an rete limen.
  Detay: `apps/mobile/README.md`.

