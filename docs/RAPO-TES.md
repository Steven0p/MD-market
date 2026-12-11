# Rapò tès — MD Market POS 0.1.0

| | |
|---|---|
| Dat | 9 desanm 2026; tès otomatik yo (§2) relanse 11 desanm 2026 |
| Vèsyon | 0.1.0 (kòd 9 desanm 2026, ak enpòtasyon pwodwi ak pakè `.deb`) |
| Kote tès yo fèt | Òdinatè devlopman an (Linux Parrot 7, 6,7 Go RAM), Firefox, Electron 45, baz PGlite (menm motè ak PostgreSQL) |
| Sa ki pa teste isit la | Materyèl reyèl (enprimant, tiwa, eskanè), yon vrè PC Windows, yon tablèt Android, sèvè pwodiksyon an (Docker) — gade §6 |

Rapò sa a montre kijan sistèm nan teste, sa ki pase, ak sa ki rete pou teste pandan pilòt la. Tout chif yo soti
nan tès ki kouri jou sa a.

---

## 1. Rezime: kritè akseptasyon kaye chaj la (§12)

| Kritè | Rezilta | Prèv |
|---|---|---|
| Yon vant konplè (eskanè, peman, resi) mache sou 4 platfòm yo | **An pati** | Navigatè ak aplikasyon Linux (`.deb`): pase. Windows: pakè a konpile, poko lanse sou yon vrè PC Windows. Android: pati web la pase, APK la konpile epi verifye, poko enstale sou yon vrè tablèt. iOS: pa fèt (pa gen Mac). §4, §6 |
| Kès la kontinye vann 8 è san rezo epi li sinkwonize san pèt | **Pase (similasyon)** | 20 vant ak yon anilasyon fèt san rezo, tout rive sou sèvè a nan mwens pase 3 s lè rezo a tounen. Pa gen limit tan nan konsepsyon an (fil la sou disk). Yon vrè jounen 8 è pou fè nan pilòt la. §3 |
| Stock la koresponn ak vant yo apre yon jounen tès | **Pase** | 5 pwodwi, 29 vant ki rete apre anilasyon an: stock chak pwodwi = stock depa − 29. §3 |
| Rapò jounen an koresponn ak lajan nan kès la | **Pase** | Rapò vant jodi a = 29 vant, 32 625 HTG; kès la: lajan atann = lajan konte = 34 625 HTG, ekart 0. §3 |
| Chak wòl ka fè sèlman sa dwa li pèmèt | **Pase** | Tès otomatik: chak wòl resevwa `403` sou sa li pa gen dwa (sèvè a), ekran yo kache sa ki pa pou li. §2 |
| Gen yon manyèl itilizatè ak yon fòmasyon pou kesye | **An pati** | Manyèl la ekri: [MANYEL.md](MANYEL.md). Fòmasyon an fèt pandan pilòt la. |

Objektif kaye chaj la (§2):

| Objektif | Sib | Mezi |
|---|---|---|
| Vant rapid | Vant 5 atik anba 30 s | Sistèm nan: **0,9 a 1,3 s** an mwayèn, 2,1 s maksimòm (eskane 5 atik + peye + resi), menm san rezo. Rès tan an se tan kesye a pran pou eskane. |
| Stock fyab | Stock bese apre chak vant; alèt minimòm | Pase (jounen tès + tès otomatik stock, alèt stock ba). |
| Travay san rezo | 100 % vant posib san rezo | Pase (jounen tès, tès entegrasyon). |
| Rapò klè | Rapò anba 5 s | **Pase**: ak 6 mwa vant (21 600 vant), rapò ki pi lan an (benefis sou 6 mwa) pran **0,3 s**. §5 |
| Kontwòl lajan | Ouvèti/fèmti ak ekart | Pase (jounen tès, tès otomatik kès). |

---

## 2. Tès otomatik

Yo kouri ak `npm test` nan rasin depo a. Chak fichye tès gen pwòp baz done pa l (PGlite an memwa), konsa yo pa
touche done magazen an. Tout tès sèvè yo pase tou sou yon vrè PostgreSQL 17 (`TEST_DATABASE_URL`). Gen yon tès
sinkwonizasyon (de ekriti an menm tan) ki kouri sou PostgreSQL sèlman: sou PGlite li sote.

Rezilta 11 desanm 2026: **290 tès, 290 pase, 0 echwe.**

| Pati | Fichye | Tès | Pase |
|---|---|--:|--:|
| Kalkil komen (`packages/shared`) | `money` | 14 | 14 |
| Sèvè (`apps/api`) | `auth` (koneksyon, blokaj, token) | 18 | 18 |
| | `reports-rbac` (rapò, dwa chak wòl) | 19 | 19 |
| | `sales` (vant, anilasyon, retou) | 19 | 19 |
| | `stock` (mouvman, envantè, achte, ekspirasyon) | 17 | 17 |
| | `sync` (sinkwonizasyon kès yo) | 10 | 10 |
| | `delete` (efase pwodwi, kliyan, itilizatè, kès…) | 10 | 10 |
| | `import` (enpòtasyon pwodwi) | 5 | 5 |
| | `system` (eta sovgad) | 2 | 2 |
| Kliyan (`apps/client`) | `logic` (panye, TCA, rabè, peman, monnen, adrès sèvè) | 48 | 48 |
| | `office` (ekran jesyon) | 14 | 14 |
| | `import` (li Excel/CSV) | 10 | 10 |
| | `operations` (vant lokal, sesyon) | 10 | 10 |
| | `sync-engine` (sèvè ki refize kès la, rezo koupe) | 5 | 5 |
| | `i18n` (mesaj erè, tradiksyon, journal) | 8 | 8 |
| | `export`, `escpos`, `printers`, `receipt-share` | 35 | 35 |
| | `vault` (done lokal chifre) | 8 | 8 |
| | `refunds` | 7 | 7 |
| | `icons` (pa gen emoji) | 2 | 2 |
| | `effects` (yon ekran pa ka vin blanch akoz Chrome) | 1 | 1 |
| | Entegrasyon ak vrè sèvè a: `sync`, `office`, `refunds` | 28 | 28 |
| **Total** | | **290** | **290** |

Sa yo kouvri:

- **Kalkil lajan**: TCA ladan oswa anplis, rabè sou atik ak sou total, monnen, dola.
- **Koneksyon ak sekirite**: modpas, blokaj apre plizyè echèk, token, PIN, dwa chak wòl (`403`), aparèy.
- **Vant**: kreyasyon, menm vant voye de fwa = yon sèl vant, total ki pa koresponn refize, limit rabè kesye,
  stock ki bese, anilasyon (stock retounen), retou pasyèl, peman kredi.
- **Kès**: louvri, fèmen, lajan atann ak ekart (HTG, USD, monnen, retou).
- **Stock ak achte**: mouvman, stock ensifizan, envantè, resepsyon bon d'achte, alèt ekspirasyon.
- **Sinkwonizasyon**: lòd operasyon yo, repetisyon san doub, konfli, rezo koupe, kès ki pa bloke.
- **Rapò**: total pa jou = vant, benefis, jou magazen an (fizo Pòtoprens).
- **Kliyan an (kès)**: vant san rezo, nimewo resi, vant an atant, panye, peman miks, done lokal chifre.
- **Enpòtasyon pwodwi**: fichye Excel ak CSV reyèl, liy ki gen erè, doub.
- **Lè gen pwoblèm**: kès efase oswa dezaktive sou sèvè a, chanje adrès sèvè a, retire yon kès sou yon aparèy, mesaj
  erè an kreyòl ak an franse.
- **Enprimant**: kòmand ESC/POS, aksan, koupe, tiwa, erè enprimant.

---

## 3. Jounen tès (bout-a-bout nan Firefox)

Script: `apps/client/scripts/jounen-tes.mjs` (kouri sou yon **kopi** baz done a). Senaryo:

1. Administratè a anrejistre yon nouvo kès; **Kesye 1** konekte ak PIN li, louvri kès la ak 2 000 HTG.
2. **10 vant ak rezo**, chak ak 5 atik eskane (kòd ba), peye kach.
3. Rezo a koupe. **20 vant san rezo**. Ba anlè a montre operasyon ki ap tann yo.
4. Toujou san rezo, **dènye vant lan anile** ak rezon an ak PIN manadjè a.
5. Rezo a tounen: fil la vide.
6. Kesye a fèmen kès la, li konte lajan an.
7. Verifikasyon sou sèvè a.

| Verifikasyon | Atann | Jwenn | |
|---|---|---|---|
| Stock 5 pwodwi yo | depa − 29 | depa − 29 (5/5) | Pase |
| Vant jodi a sou sèvè a | 29 | 29 | Pase |
| Lavant jodi a | 32 625,00 HTG | 32 625,00 HTG | Pase |
| Lajan atann nan kès la | 34 625,00 HTG | 34 625,00 HTG | Pase |
| Lajan konte / ekart | 34 625,00 / 0 | 34 625,00 / 0 | Pase |
| Fil la vide apre rezo a tounen | — | 0,7 a 1,0 s | Pase |
| Erè nan paj la | 0 | 0 | Pase |

Jounen tès la kouri de fwa (dezyèm fwa a ak script ki nan depo a, atravè proxy Vite la). Tan pou yon vant 5 atik
(sistèm nan sèlman, eskanè similye):

| Kouri | Ak rezo (mwayèn / maks) | San rezo (mwayèn / maks) | Fil la vide apre |
|---|--:|--:|--:|
| 1 | 0,89 s / 1,66 s | 1,06 s / 1,65 s | 0,7 s |
| 2 | 1,15 s / 2,03 s | 1,33 s / 2,06 s | 1,0 s |

Obsèvasyon: lè rezo a fèk koupe, ba anlè a montre « Ap sinkwonize… » jiskaske demann ki t ap fèt la rive nan limit
20 segonn li, answit « San rezo ». Vant yo pa janm bloke pandan tan sa a.

---

## 4. Lòt tès bout-a-bout (Firefox, Electron)

Tès sa yo fèt pandan devlopman an (script Playwright), sou yon kopi baz done:

| Tès | Rezilta |
|---|---|
| Kès konplè + ekran jesyon (pwodwi, stock, achte, kliyan, rapò, itilizatè, aparèy, journal, paramèt) | Pase |
| Ekspò Excel, PDF, CSV (fichye yo louvri nan LibreOffice ak pdftotext) | Pase |
| Sovgad → restorasyon → kès la resevwa done yo | Pase |
| Voye resi (WhatsApp, PDF, kopye) ak alèt ekspirasyon | Pase |
| Done lokal chifre (pa gen PIN, telefòn ni sekrè an klè nan navigatè a; kle pèdi → nouvo sekrè) | Pase |
| Aplikasyon Electron ak yon fo enprimant rezo (tès, resi, tiwa, erè) | Pase |
| Enpòtasyon pwodwi (CSV Excel franse: apèsi, anyen pa ekri anvan konfimasyon, rezilta kòrèk) | Pase |
| Aplikasyon Linux `.deb`: konfigirasyon kès, PIN, jesyon, enpòtasyon pwodwi | Pase |
| Ikòn: pa gen emoji nan okenn ekran | Pase |
| Sèvè ki pa reponn, kès ki efase sou sèvè a, « Aparèy sa a », envantè ki kontinye apre blokaj, journal (telefòn ak òdinatè, kreyòl ak franse) | Pase (10 desanm) |

---

## 5. Pèfòmans rapò yo ak anpil done

Script: `npm run bench:reports -w @mdmarket/api`. Li kreye 300 pwodwi ak 6 mwa vant sou 2 kès (21 600 vant, 1 a 6 atik chak,
360 sesyon kès louvri epi fèmen), epi li mezire chak rapò (pi move tan
sou 3 fwa). Baz la se PGlite (WebAssembly), ki pi lan pase PostgreSQL pwodiksyon an: tan reyèl yo ap pi bon.

| Rapò | Jodi a | 30 dènye jou | 6 mwa |
|---|--:|--:|--:|
| Vant pa jou | 8 ms | 26 ms | 67 ms |
| Pa kesye | 3 ms | 7 ms | 24 ms |
| Pa pwodwi | 5 ms | 53 ms | 242 ms |
| Kès yo (ouvèti/fèmti) | 18 ms | 23 ms | 25 ms |
| Benefis | 3 ms | 69 ms | 304 ms |

| Lòt | Tan |
|---|--:|
| Stock ba (300 pwodwi) | 161 ms |
| Dat ekspirasyon | 7 ms |
| Rechèch pwodwi | 14 ms |

Tan sa yo se tan sèvè a pran pou kalkile rapò a. Rezo magazen an ajoute kèk milisegonn. Sèvè a te anrejistre
21 600 vant yo nan 278 s, sa vle di anviwon 13 ms pou chak vant.

---

## 6. Platfòm yo

| Platfòm | Pakè | Estati |
|---|---|---|
| Navigatè (Firefox) | — | Teste (tout tès bout-a-bout yo) |
| Navigatè (Chrome/Edge) | — | Poko teste otomatikman. WebUSB ak Web Serial (enprimant USB dirèk) mache sèlman la. |
| Linux (Debian, Ubuntu, Parrot) | `MD-Market-POS-0.1.0-amd64.deb` | Teste: `apt` jwenn tout depandans yo, aplikasyon an demare, kès + jesyon mache |
| Linux (lòt) | `MD-Market-POS-0.1.0-x86_64.AppImage` | Konpile; menm aplikasyon ak `.deb` la |
| Windows 10/11 | `MD-Market-POS-0.1.0-win-x64.zip` | Konpile, **poko lanse sou yon vrè Windows**. Enstalatè NSIS: fò l konpile sou Windows |
| Android 8+ | `app-debug.apk` (5,7 Mo) | Konpile epi verifye (`aapt2`, `apksigner`): pakè `ht.mdmarket.pos` 0.1.0, targetSdk 37, siyati v2 (kle debug), `allowBackup=false`, plugin `MdPrinter` ladan l, paj web la se menm vèsyon an (ak enpòtasyon an). **Poko enstale sou yon vrè tablèt** (pa gen aparèy ni emilatè isit la). Vèsyon siyen pou magazen an: `npm run apk:release` ak kle a |
| iOS | — | Pa fèt: bezwen yon Mac |

---

## 7. Sa ki rete pou teste (pilòt)

| Sa pou teste | Poukisa li pa t ka fèt isit la |
|---|---|
| Enprimant resi reyèl (USB, rezo, Bluetooth), tiwa, eskanè | Pa gen materyèl la. Tès yo te fèt ak yon fo enprimant rezo. |
| Aplikasyon an sou yon vrè PC Windows ak sou tablèt Android la | Pa gen machin sa yo isit la |
| Sèvè pwodiksyon an (Docker, Nginx, HTTPS, sovgad otomatik) | Docker pa sou machin devlopman an |
| Yon vrè jounen 8 è san rezo | Similasyon an dire kèk minit |
| Plizyè kès an menm tan nan magazen an, ak vrè kesye | Fèt pandan pilòt la |
| Tan yon vrè kesye pran pou yon vant 5 atik | Mezire sistèm nan sèlman (0,9 a 1,3 s) |

Lis pou pilòt la:

1. Enstale sèvè a (DEPLOY.md), aktive sovgad la, teste yon restorasyon.
2. Enpòte katalòg la (Excel), tcheke pri yo.
3. Kreye kesye yo ak manadjè yo, ak PIN yo.
4. Sou chak kès: enstale aplikasyon an, konfigire enprimant lan, **Enprime yon tès**, louvri tiwa a, eskane 5 pwodwi.
5. Fòmasyon kesye yo ak manyèl la (pati 1), manadjè yo (pati 2).
6. Yon jounen sou yon sèl kès: konpare rapò fèmti a ak lajan an, stock kèk pwodwi ak etajè a.
7. Yon tès koupe entènèt pandan plizyè èdtan.
8. Korije sa ki parèt, answit mete lòt kès yo.

---

## 8. Kijan pou relanse tès yo

```bash
npm test                                         # tout tès otomatik yo
npm run bench:reports -w @mdmarket/api           # pèfòmans rapò (anviwon 10 minit)
# Jounen tès: yon KOPI baz demo a, sèvè a sou 3000, Vite sou 5173, answit:
node apps/client/scripts/jounen-tes.mjs
```
