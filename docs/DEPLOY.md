# MD Market POS — Gid enstalasyon

Gid sa a montre kijan pou mete sèvè a sou pye, fè sovgad, epi enstale kès yo (navigatè, Windows,
Android) ak enprimant resi yo. Detay teknik yo nan [SPEC.md](SPEC.md) (§11, §14).

```
 Kès (navigatè / Windows / Android)  ──HTTPS──>  Nginx (web)  ──>  API (Node 24)  ──>  PostgreSQL 17
        baz lokal IndexedDB                       kliyan React                          ^
        enprimant ESC/POS                                                     backup ───┘ pg_dump chak jou
```

> **Sa ki pa t ka teste sou machin devlopman an:** Docker, Nginx ak docker compose pa t enstale. Konfigirasyon
> yo ekri epi tcheke liy pa liy, men premye `docker compose up` la dwe fèt ak atansyon sou yon sèvè tès anvan
> magazen an. Script sovgad/restorasyon yo menm te teste ak yon vrè PostgreSQL 17.

---

## 1. Sèvè a ak Docker (rekòmande)

Bezwen: yon sèvè Linux (2 CPU, 2 GB RAM, 20 GB disk minimòm), Docker ak plugin `docker compose`.

```bash
git clone <depo a> mdmarket-pos && cd mdmarket-pos/docker
cp .env.example .env
nano .env            # POSTGRES_PASSWORD, JWT_SECRET, ADMIN_PASSWORD (gade kòmantè yo)
sh certs/self-signed.sh 192.168.1.10 pos.local   # sètifika (§2): IP ak/oswa non sèvè a
docker compose up -d --build
docker compose ps    # db, api, web, backup: "healthy" / "running"
```

- API a aplike migrasyon yo poukont li chak fwa li demare.
- Premye admin lan kreye sèlman sou yon baz vid (`ADMIN_EMAIL` / `ADMIN_PASSWORD`). **Retire `ADMIN_PASSWORD`
  nan `.env` apre premye demaraj la.**
- Ouvri `https://<sèvè a>` nan yon navigatè: ekran konfigirasyon kès la parèt.
- Log: `docker compose logs -f api` · Mizajou: `git pull && docker compose up -d --build`.

Sèvis yo:

| Sèvis | Wòl | Pò |
|---|---|---|
| `db` | PostgreSQL 17, volim `pgdata` | okenn (rezo entèn sèlman) |
| `api` | Fastify, `/api/v1`, `/health` | 3000 entèn |
| `web` | Nginx: kliyan an, HTTPS, proxy `/api/` | 80 → 443, 443 |
| `backup` | `pg_dump` chak jou + rotasyon | okenn |
| `certbot` | Let's Encrypt (opsyonèl, `--profile letsencrypt`) | — |

Nginx voye header sekirite yo (`docker/nginx/security-headers.conf`): HSTS, CSP strik (pa gen `eval`, pa gen
script deyò), `X-Frame-Options: DENY`. Fichye `/assets/` yo kache 1 an (non yo chanje ak chak build);
`index.html` pa janm kache, konsa kès yo pran nouvo vèsyon an nan pwochen chajman.

## 2. Sètifika HTTPS

### A. Rezo lokal (pa gen domèn)

`sh certs/self-signed.sh <IP oswa non> [lòt non…]` kreye yon ti otorite lokal (`certs/ca.crt`) ak sètifika sèvè a
(`fullchain.pem`, `privkey.pem`, 825 jou). Enstale **`ca.crt`** (pa lòt yo) sou chak kès:

- **Windows**: doub-klike `ca.crt` → Enstale → "Ordinateur local" → *Autorités de certification racines de confiance*.
- **Android**: Paramèt → Sekirite → Chifreman → Enstale yon sètifika → Sètifika CA.
- **Linux**: `sudo cp ca.crt /usr/local/share/ca-certificates/mdmarket.crt && sudo update-ca-certificates`
  (Firefox: Paramètres → Certificats → Importer).

Kenbe `certs/ca.key` an sekirite (li pa janm kite sèvè a); avan 825 jou yo fini, relanse script la.

### B. Let's Encrypt (domèn piblik, pò 80 ouvè sou entènèt)

```bash
sh certs/self-signed.sh pos.mdmarket.ht        # yon premye sètifika pou Nginx ka demare
docker compose up -d
docker compose --profile letsencrypt run --rm certbot certonly --webroot -w /var/www/certbot \
  -d pos.mdmarket.ht --email <email magazen an> --agree-tos --no-eff-email
```

Apre sa nan `.env`: `SERVER_NAME=pos.mdmarket.ht`, `SSL_CERT=/etc/letsencrypt/live/pos.mdmarket.ht/fullchain.pem`,
`SSL_KEY=/etc/letsencrypt/live/pos.mdmarket.ht/privkey.pem`, epi `docker compose up -d web`.
Renouvèlman (crontab sèvè a, chak jou):

```
17 3 * * * cd /chemen/mdmarket-pos/docker && docker compose --profile letsencrypt run --rm certbot renew -q && docker compose exec web nginx -s reload
```

## 3. Sovgad ak restorasyon

Sèvis `backup` la fè yon `pg_dump` (fòma *custom*) chak jou (`BACKUP_CRON`, pa defo 2:30 lè magazen an) epi
yon fwa lè l demare. Chak fichye verifye (`pg_restore --list`) epi li gen yon `.sha256`.

```
backups/
  daily/mdmarket-20261208-023000.dump (+ .sha256)    14 dènye jou   (BACKUP_KEEP_DAILY)
  weekly/…                                            8 semèn        (BACKUP_KEEP_WEEKLY)
  monthly/…                                           12 mwa         (BACKUP_KEEP_MONTHLY)
  last-success · last-error                           eta pou aplikasyon an
```

- **Eta a nan aplikasyon an**: *Paramèt* ak *Journal* (admin, pwopriyetè) montre yon ba vèt (dènye sovgad
  < 36 è), jòn (twò ansyen, oswa poko janm fèt), wouj (dènye a echwe) oswa gri (sovgad pa konfigire sou API a).
- **Kopi deyò** (rekòmande: yon sèvè ki boule pa dwe pran sovgad yo avè l): `BACKUP_PATH` sou yon lòt disk,
  ak/oswa `BACKUP_HOOK`, yon kòmand ki resevwa chemen fichye a, egz. `rclone copy "$1" remote:mdmarket/` oswa
  `scp "$1" sovgad@lot-sevè:/mdmarket/`.
- **Sovgad touswit**: `docker compose exec backup sh /opt/backup/backup.sh`.

### Retabli

```bash
docker compose stop api                       # pa gen kès k ap ekri pandan sa
ls backups/daily/
docker compose exec backup sh /opt/backup/restore.sh /backups/daily/mdmarket-20261208-023000.dump
#   tape RETABLI pou konfime (oswa --yes nan yon script)
docker compose start api
```

Restorasyon an fèt nan yon sèl tranzaksyon (si l rate, baz la rete jan l te ye a). Apre sa
`after-restore.sql` bay done sinkwonize yo yon nouvo vèsyon, pou kès yo (ki te deja pi lwen nan sekans lan)
resevwa katalòg ak stock retabli a nan pwochen sinkwonizasyon an. Vant ki te fèt sou yon kès apre sovgad la
epi ki poko te monte ap monte nòmalman. Vant ki te deja monte apre sovgad la pèdi: konpare ak resi yo.

**Fè yon tès restorasyon chak mwa** sou yon lòt machin: yon sovgad ki pa janm teste se pa yon sovgad.

## 4. San Docker (sèvè Linux dirèk)

1. Node.js 24 ak PostgreSQL 17. Kreye baz la: `createuser -P mdmarket && createdb -O mdmarket mdmarket`.
2. `npm ci && npm run build:client`.
3. Sèvis systemd `/etc/systemd/system/mdmarket-api.service`:

   ```ini
   [Unit]
   Description=MD Market POS API
   After=network.target postgresql.service

   [Service]
   User=mdmarket
   WorkingDirectory=/opt/mdmarket-pos/apps/api
   EnvironmentFile=/etc/mdmarket/api.env
   ExecStart=/usr/bin/node src/server.ts
   Restart=always

   [Install]
   WantedBy=multi-user.target
   ```

   `api.env`: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `TRUST_PROXY=true`, `HOST=127.0.0.1`,
   `CORS_ORIGINS=app://mdmarket,https://localhost,capacitor://localhost`, `BACKUP_STATUS_DIR=/srv/mdmarket-backups`.
4. Nginx: kopye `docker/nginx/default.conf.template` ak `security-headers.conf`; ranplase `${SERVER_NAME}`,
   `${SSL_CERT}`, `${SSL_KEY}`, mete `root` sou `apps/client/dist` ak `proxy_pass http://127.0.0.1:3000`.
5. Sovgad: `crontab -e` pou itilizatè `postgres` oswa `mdmarket`:

   ```
   30 2 * * * PGDATABASE=mdmarket BACKUP_DIR=/srv/mdmarket-backups sh /opt/mdmarket-pos/docker/backup/backup.sh
   ```

## 5. Kès yo

Chak kès se yon "aparèy" (Jesyon → *Aparèy*, admin). Premye fwa, ekran konfigirasyon an mande swa yon admin
(kreye yon nouvo kès), swa id + sekrè yon kès ki egziste deja.

| Platfòm | Enstalasyon | Adrès sèvè |
|---|---|---|
| Navigatè (Chrome/Edge rekòmande) | Ouvri `https://<sèvè a>` | Kite l vid (menm adrès ak paj la) |
| Windows 10/11 | `MD-Market-POS-0.1.0-win-x64.zip`: dekonprese l (egz. `C:\MD Market POS`), lanse `MD Market POS.exe`, mete yon chouchou sou biwo a. Enstalatè NSIS: `npm run dist:win` **sou Windows** | Obligatwa, `https://…` |
| Linux (Debian, Ubuntu, Parrot) | `sudo apt install ./MD-Market-POS-0.1.0-amd64.deb`, answit chèche *MD Market POS* nan meni an (kòmand: `mdmarket-pos`). Pou retire l: `sudo apt remove mdmarket-pos` | Obligatwa |
| Lòt Linux | `MD-Market-POS-0.1.0-x86_64.AppImage`: `chmod +x` epi lanse l | Obligatwa |
| Android 8+ | APK la (gade [apps/mobile/README.md](../apps/mobile/README.md)) | Obligatwa, `https://` sèlman |

- Aplikasyon Windows/Linux la ka louvri an mòd kiosk (ekran plen, pa ka fèmen fasilman):
  `"MD Market POS.exe" --kiosk` oswa varyab `MDMARKET_KIOSK=1`. F11 = ekran plen.
- Windows SmartScreen ka avèti paske aplikasyon an pa siyen: *Plus d'infos → Exécuter quand même*. Pou retire
  avètisman an, fòk ou achte yon sètifika siyati kòd.
- `CORS_ORIGINS` sou sèvè a dwe gen orijin aplikasyon yo: `app://mdmarket` (Windows/Linux) ak
  `https://localhost` (Android). Se sa ki la pa defo nan `docker-compose.yml`.

### Pwoteksyon done sou kès la

Sekrè aparèy la, PIN yo ak kontak kliyan yo chifre sou kès la (SPEC §10.1). Jesyon → *Aparèy* montre nivo a:
vèt = kle a pwoteje pa sistèm nan, jòn = fèb.

- **Windows**: kle a lye ak **kont Windows** ki lanse aplikasyon an (DPAPI). Itilize yon sèl kont pou kès la.
  Si w kopye dosye aplikasyon an sou yon lòt òdinatè oswa yon lòt kont, kès la pa ka li sekrè li ankò.
- **Linux**: fòk gen yon trouso kle (GNOME Keyring oswa KWallet) ki louvri lè sesyon an louvri. San sa,
  pwoteksyon an fèb (`basic_text`). Sou KDE, aktive KWallet (Paramèt sistèm → KWallet). Si se GNOME Keyring ki
  la, lanse aplikasyon an ak `--password-store=gnome-libsecret` (pa teste sou machin devlopman an). Lè trouso
  kle a reponn, pwochen demaraj la vlope kle a ankò, endikatè a vin vèt.
- **Navigatè**: toujou fèb. Pou yon kès ki rete nan magazen an, pito aplikasyon Windows oswa Android la.
- **Si kle a pèdi**, kès la louvri sou ekran konfigirasyon an ak yon mesaj jòn, ID aparèy la deja ranpli.
  Nan Jesyon → *Aparèy*, chwazi kès la → *Nouvo sekrè*, epi antre sekrè a sou kès la. Vant ki poko voye yo
  pa pèdi: y ap pati apre koneksyon an. Itilizatè ak kliyan yo telechaje ankò otomatikman.

## 6. Enprimant resi ak tiwa

Konfigire sou chak kès: bouton enprimant lan (ikòn enprimant) nan ba anlè a (kesye ka wè l; sèlman manadjè ka louvri tiwa a pou tès).
Resi a enprime poukont li apre chak vant/retou/peman kredi sou yon enprimant tèmik; si li echwe, bouton
enprimant lan vin wouj epi vant lan pa bloke. Papye 80 mm (48 karaktè) oswa 58 mm (32).

| Koneksyon | Navigatè | Windows / Linux (aplikasyon) | Android | Nòt |
|---|---|---|---|---|
| Dyalòg enprime | wi | wi | wi | Nenpòt enprimant; kesye a peze *Enprime*; pa gen tiwa |
| Enprimant enstale | | wi | | Windows: enprimant ki nan *Périphériques et imprimantes* (pilòt "Generic / Text Only" ase). Linux: yon fil CUPS |
| Rezo (IP), pò 9100 | | wi | wi | Bay enprimant lan yon IP fiks nan routè a |
| Bluetooth | | | wi | Asosye l nan paramèt Android anvan |
| USB dirèk (WebUSB) | Chrome/Edge | | | Windows: fòk ou ranplase pilòt la ak WinUSB (Zadig); pito "Enprimant enstale" nan aplikasyon an |
| Pò seri / COM | Chrome/Edge | | | Adaptè USB-seri, oswa Bluetooth asosye kòm pò COM sou Windows |

- **Tiwa lajan**: konekte l nan pò RJ11 enprimant lan; li louvri lè vant lan gen lajan kach (ESC p).
- **Aksan**: si `è`, `ò` parèt mal, chanje *Karaktè*: PC850 (pi souvan), PC858, WPC1252, oswa *San aksan*.
- **Linux, fil CUPS "raw"**: `lpinfo -v` pou jwenn adrès USB la, apre sa
  `sudo lpadmin -p TERMAL -E -v 'usb://…' -m raw` (CUPS avèti ke fil "raw" yo ap disparèt nan yon vèsyon
  fiti; si sa rive, itilize rezo oswa USB dirèk).
- Pa gen enprimant fizik ki te teste pandan devlopman an: yon fo enprimant rezo te resevwa tikè yo (tèks, aksan
  CP850, koupe, tiwa). Fè yon *Enprime yon tès* sou chak modèl anvan premye jou a.

## 7. Tcheklis anvan premye jou a

- [ ] `.env`: modpas long, `JWT_SECRET` ≥ 32 karaktè, `ADMIN_PASSWORD` retire apre premye demaraj
- [ ] HTTPS mache sou chak kès (pa gen avètisman sètifika)
- [ ] Ba sovgad la vèt nan *Paramèt*; yon kopi deyò (BACKUP_HOOK oswa lòt disk); yon tès restorasyon fèt
- [ ] Chak kès gen pwòp prefiks li (K1, K2…) epi li ka vann san entènèt (koupe Wi-Fi a pou teste)
- [ ] Enprimant: tès enpresyon, aksan, koupe, tiwa
- [ ] Kont seed yo (`mdmarket123`, PIN `1234`) **pa egziste** sou baz pwodiksyon an

## 8. Railway (sèvè sou entènèt)

Se yon lòt fason pou mete sèvè a sou pye, san Docker sou yon machin ou jere: Railway bati menm Dockerfile yo
epi li bay HTTPS la. Pwojè a gen 3 sèvis:

| Sèvis | Sa l ye | Varyab |
|---|---|---|
| `Postgres` | Modèl PostgreSQL Railway (vèsyon 18), sovgad otomatik chak jou ak chak semèn | — |
| `api` | `docker/api.Dockerfile`, pa gen domèn piblik | `RAILWAY_DOCKERFILE_PATH=docker/api.Dockerfile`, `NODE_ENV=production`, `HOST=::`, `PORT=3000`, `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET` (`openssl rand -base64 48`), `TRUST_PROXY=true`, `CORS_ORIGINS=app://mdmarket,https://localhost,capacitor://localhost` |
| `web` | `docker/web.Dockerfile` ak modèl Nginx Railway la (HTTP sou `$PORT`, HTTPS la fèt pa Railway) | `RAILWAY_DOCKERFILE_PATH=docker/web.Dockerfile`, `NGINX_TEMPLATE=railway.conf.template`, `PORT=8080`, `API_UPSTREAM=http://api.railway.internal:3000`, `NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1` |

Navigatè a wè sèlman `web`: Nginx sèvi kliyan an epi l voye `/api` ak `/health` bay `api` sou rezo prive
Railway la. Sou kès yo, "Adrès sèvè a" se domèn `web` la (`https://<non>.up.railway.app` oswa domèn pa w).

- **Premye administratè**: mete `ADMIN_EMAIL` ak `ADMIN_PASSWORD` sou `api` anvan premye deplwaman an, apre sa
  **efase `ADMIN_PASSWORD`** (`railway variable delete ADMIN_PASSWORD --service api`).
- **Mete yon nouvo vèsyon** (nan rasin depo a, apre `railway link`):

  ```bash
  railway up --service api --ci -m "deskripsyon"
  railway up --service web --ci -m "deskripsyon"
  ```

- **Jounal**: `railway logs --service api`. **Sovgad**: onglè *Backups* sèvis `Postgres` la nan tablo Railway la.
- Ba sovgad la nan *Paramèt* rete "pa konfigire" sou Railway: se Railway ki fè sovgad yo, pa script `backup` la.
