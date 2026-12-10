## Telepítési és indítási útmutató

### Előfeltételek

Az alkalmazás helyi futtatásához Node.js 24.15.0 vagy újabb 24-es verzió, pnpm 10.30.1 és Docker szükséges. Az MP4-konvertáláshoz H.264-támogatású FFmpeg kell. A mobilklienshez Flutter, valamint Android SDK és emulátor vagy Xcode és iOS-szimulátor szükséges.

### 1. A függőségek és az adatbázis telepítése

A következő parancsokat a repository gyökérkönyvtárából kell végrehajtani.

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
cp -n apps/api/.env.sample apps/api/.env
```

A PostgreSQL és Redis példányok Docker segítségével indíthatók:

```sh
docker run -d --name relay-postgres \
  -p 127.0.0.1:5432:5432 \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=relay postgres:17

docker run -d --name relay-redis \
  -p 127.0.0.1:6379:6379 redis:7-alpine
```

Ha az 5432-es vagy a 6379-es port foglalt, válassz másik hostportot, és módosítsd a `POSTGRES_URL`, illetve a `REDIS_PORT` értékét az `apps/api/.env` fájlban.

A PostgreSQL elindulását követően végrehajthatók az adatbázis-migrációk és a böngészős végrehajtáshoz szükséges Chromium telepítése:

```sh
until docker exec relay-postgres pg_isready -h 127.0.0.1 -U postgres -d relay; do
  sleep 1
done
(cd apps/api && node --env-file=.env node_modules/db-migrate/bin/db-migrate up -e dev)
pnpm worker:install
```

Linuxon a Chromium rendszerfüggőségeinek telepítésére is szükség lehet:

```sh
pnpm --dir apps/api exec playwright install --with-deps chromium
```

### 2. A szerver konfigurálása

A bejelentkezéshez létre kell hozni egy GitHub OAuth Appot, amelynek visszahívási URL-je:

`http://localhost:3000/api/sessions/callback`

A kapott kliensazonosítót és titkot az `apps/api/.env` fájl `GITHUB_OAUTH_CLIENT_ID` és `GITHUB_OAUTH_CLIENT_SECRET` változóiban kell megadni.

Az alapértelmezett AI-modellhez indítsd el az Ollamát az `ollama serve` paranccsal, ha még nem fut. Másik terminálban töltsd le a modellt.

```sh
ollama pull qwen3:8b
```

Ha az első modellhívás időtúllépést jelez, emeld az `AI_REQUEST_TIMEOUT_SECONDS` értékét, például `120`-ra.

Más OpenAI-kompatibilis szolgáltató használatához az `AI_BASE_URL`, `AI_MODEL` és `AI_API_KEY` környezeti változókat kell módosítani.

### 3. Az alkalmazás indítása

A szerver és a webes kliens külön terminálból indítható:

```sh
pnpm start:api
```

```sh
pnpm start:web
```

A webes felület a `http://localhost:4200` címen érhető el.

### 4. A mobilos kliens indítása

Indítsd el az emulátort vagy szimulátort, majd telepítsd a függőségeket.

```sh
pnpm install:mobile
```

Android-emulátoron a helyi OAuth-visszahíváshoz futtasd az Android SDK `adb` parancsát.

```sh
adb reverse tcp:3000 tcp:3000
```

```sh
pnpm start:mobile
```

### 5. A GitHub-integráció konfigurálása

A GitHub-integráció használatához létre kell hozni egy GitHub Appot, majd az `apps/api/.env` fájlban meg kell adni a `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` és `GITHUB_WEBHOOK_SECRET` változókat.

A GitHub App számára a következő jogosultságok szükségesek:

- Issues: Read and write
- Pull requests: Read (PR-ellenőrzéshez)
- Contents: Read (PR-ellenőrzéshez)
- Members: Read (szervezeti telepítés esetén)

A webhookok fogadásához az API-nak nyilvánosan elérhető HTTPS-címmel kell rendelkeznie. A GitHub App az `issue_comment` eseményeket az `/api/github/webhooks` végpontra továbbítja. A telepítési visszahívás útvonala `/api/github/installations/callback`.

A konfiguráció befejezését követően az alkalmazás workspace-beállításaiban kapcsolható össze a GitHub App telepítése, a repository és a hozzá tartozó tesztkörnyezet.
