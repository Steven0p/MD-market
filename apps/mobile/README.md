# MD Market POS — aplikasyon Android

Se menm aplikasyon web la (`apps/client`), anndan yon koki [Capacitor 9](https://capacitorjs.com).
Done kès la (vant ki poko voye, katalòg, sesyon) rete nan IndexedDB WebView a, menm jan ak nan navigatè
a: kès la travay san entènèt epi li voye vant yo lè koneksyon an tounen.

Sa koki a ajoute (plugin Java `MdPrinter`, `android/app/src/main/java/ht/mdmarket/pos/MdPrinterPlugin.java`):

| Fonksyon | Sa l fè |
| --- | --- |
| `printRaw` rezo | Voye tikè ESC/POS la sou enprimant Wi-Fi/Ethernet, pò TCP 9100 |
| `printRaw` Bluetooth | Voye l sou yon enprimant Bluetooth ki deja asosye (SPP) |
| `listBluetooth` | Lis aparèy Bluetooth ki asosye yo (enprimant yo an premye) |
| `shareFile` | Ekspò rapò (Excel/PDF/CSV) ak resi PDF: yon WebView pa ka telechaje, fichye a ale nan meni "Pataje" Android lan |
| `shareText` | Resi a an tèks nan meni "Pataje" (WhatsApp, SMS, email…) |
| `openUrl` | Louvri yon chat WhatsApp (`https://wa.me/…` sèlman) ak resi a deja ekri |
| `protectKey` / `unprotectKey` | Pwoteje kle ki chifre done lokal yo (sekrè aparèy, PIN, kontak kliyan) ak yon kle AES **Android Keystore** (`mdmarket-vault`). Gade SPEC §10.1 |

Tikè a (aksan, koupe papye, tiwa) toujou fèt nan aplikasyon web la (`apps/client/src/lib/escpos.ts`): plugin
lan resevwa bytes yo sèlman.

## Sa ou bezwen pou konpile

- Node 24
- JDK 21 (Capacitor 9 konpile an Java 21)
- Android SDK, platfòm 37 (pi fasil: enstale Android Studio). Mete `ANDROID_HOME`, oswa kreye
  `android/local.properties` ak `sdk.dir=/chemen/Android/Sdk`.

## Konpile

```bash
cd apps/mobile
npm install                 # yon sèl fwa
npm run apk:debug           # konpile kliyan an + cap sync + gradle
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Sou yon machin ki gen ti memwa (7 Go RAM san swap), Gradle ka bloke tout machin nan. Fèmen ekstansyon
Gradle VS Code la (li kouri pwòp daemon pa l), epi konpile ak yon sèl travayè:
`./gradlew :app:assembleDebug --no-daemon --max-workers=1 "-Dorg.gradle.jvmargs=-Xmx1g"` nan `android/`.

Lè w chanje kliyan an sèlman: `npm run android` nan rasin depo a (build + `cap sync`), apre sa
`npm run open` pou louvri pwojè a nan Android Studio.

### Vèsyon pou magazen yo (siyen)

1. Kreye kle a yon sèl fwa (kenbe fichye `.jks` la ak modpas yo an sekirite: chak mizajou dwe siyen ak
   menm kle a, sinon Android ap refize l):

   ```bash
   cd apps/mobile/android
   keytool -genkeypair -v -keystore mdmarket-release.jks -alias mdmarket -keyalg RSA -keysize 4096 -validity 10000
   cp keystore.properties.example keystore.properties   # ranpli modpas yo
   ```

2. `npm run apk:release` → `android/app/build/outputs/apk/release/app-release.apk`
   (oswa `npm run bundle:release` pou yon `.aab` Play Store).

`keystore.properties`, `*.jks` ak `*.keystore` pa janm antre nan git (`android/.gitignore`).

Pou chak nouvo vèsyon, monte `versionCode` (nonm antye) ak `versionName` nan `android/app/build.gradle`.

## Enstale sou tablèt la

1. Pèmèt enstalasyon soti nan sous sa a (Paramèt > Sekirite), voye APK a (USB, Drive…) epi louvri l.
2. Premye fwa a, ekran konfigirasyon an mande **adrès sèvè a**. Sou Android li dwe kòmanse ak
   `https://` (aplikasyon an refize HTTP).
3. Si sèvè a sou rezo lokal la ak pwòp sètifika li (`docker/certs/self-signed.sh`), enstale CA a sou
   tablèt la: Paramèt > Sekirite > Chifreman > Enstale yon sètifika > Sètifika CA, chwazi `ca.crt`.
   Aplikasyon an fè sètifika itilizatè yo konfyans (`res/xml/network_security_config.xml`).
4. Sèvè a dwe aksepte orijin aplikasyon an: `CORS_ORIGINS` dwe gen `https://localhost` (se sa ki
   pa default nan `docker/docker-compose.yml`).

## Enprimant resi

- **Bluetooth**: asosye enprimant lan nan paramèt Bluetooth Android anvan (kòd la souvan `0000` oswa
  `1234`). Nan kès la: bouton enprimant lan > Bluetooth > chwazi l > *Enprime yon tès* > *Sove*. Android 12 ak plis mande
  otorizasyon "Aparèy ki toupre" premye fwa a.
- **Rezo**: bay enprimant lan yon IP fiks (nan routè a), epi bouton enprimant lan > Rezo (IP) > adrès la, pò 9100.
- Papye 58 mm (32 karaktè) oswa 80 mm (48). Si aksan yo parèt mal, eseye yon lòt "Karaktè".

Ekran an rete limen pandan aplikasyon an louvri (yon kès pa dwe etenn nan mitan yon vant).

## Sa ki pa t ka teste isit la

Machin kote kòd sa a te ekri a pa gen Android SDK: APK a poko janm konpile. Kòd Java plugin lan te
konpile ak `javac` sou yon kopi API Android/Capacitor yo, voye TCP a te teste sou yon sèvè lokal, epi
pati web la te teste nan Firefox ak yon fo `window.Capacitor`. Premye konpilasyon an ak yon tès sou yon
vrè tablèt ak yon vrè enprimant Bluetooth rete pou fè.
