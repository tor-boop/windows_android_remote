# Testipenkki

Puhelimeen asennettava web-sovellus (PWA), jolla testataan sivustoja, web-sovelluksia, pelejä ja näkymiä
eri laitekokoissa. Sovellus toimii missä tahansa verkossa (mobiilidata, toinen wifi), ja vain sinä pääset
sisään omilla tunnuksillasi.

## Ominaisuudet

- **Kirjautuminen** (Supabase Auth, sähköposti + salasana). Rekisteröityminen on pois päältä, joten tunnukset luodaan vain käsin.
- **Projektit**:
  - *URL-osoite*: mikä tahansa julkinen sivu tai oma kehityspalvelin.
  - *Omat tiedostot*: lataa HTML/JS/CSS/kuvat tai **.zip** (esim. pelin build-kansio). Tiedostot tallentuvat yksityiseen
    tallennustilaan, ja niitä pääsee lukemaan vain sisäänkirjautuneena.
- **Laiteesikatselu**: iPhone, Pixel, Galaxy, Fold, iPad, kannettava ja FHD-työpöytä sekä oma koko. Näkymän voi kääntää vaaka-asentoon, ja se skaalautuu ruutuun.
- **Konsoli ja FPS-mittari** omille tiedostoprojekteille: `console.log/warn/error` ja kaatumiset näkyvät sovelluksessa.
- **Koko näyttö**, uudelleenlataus ja kohteen avaus omaan välilehteen.
- **Pikatesti**: avaa URL ilman tallentamista.

## Käyttöönotto (kerran)

### 1. Supabase
1. Luo projekti osoitteessa [supabase.com](https://supabase.com) (ilmainen taso riittää) tai käytä olemassa olevaa.
2. **SQL Editor** → aja tiedosto [`supabase/schema.sql`](supabase/schema.sql).
3. **Authentication → Sign In / Providers**: ota **Allow new users to sign up** pois päältä.
4. **Authentication → Users → Add user**: luo oma käyttäjä (sähköposti ja vahva salasana, *Auto confirm*).
5. **Project Settings → API**: kopioi *Project URL* ja *Publishable key* (tai *anon key*) tiedostoon [`config.js`](config.js).

### 2. Julkaisu GitHub Pagesiin
1. Repo → **Settings → Pages → Source: GitHub Actions**.
2. Jokainen push `main`-haaraan julkaisee sovelluksen automaattisesti (`.github/workflows/pages.yml`).
   Osoite on muotoa `https://<käyttäjä>.github.io/windows_android_remote/`.

> GitHub Pages yksityisestä reposta vaatii GitHub Pro -tilauksen. Vaihtoehdot ovat repon muuttaminen julkiseksi
> (koodissa ei ole salaisuuksia, sillä data on suojattu kirjautumisella) tai repon kytkeminen ilmaiseen
> **Cloudflare Pagesiin** tai **Netlifyyn**. Build-komentoa ei tarvita, ja julkaisukansio on repon juuri.

### 3. Puhelimeen
Avaa osoite Chromessa → valikko → **Lisää aloitusnäyttöön / Asenna sovellus**. Sovellus aukeaa jatkossa omana ikkunanaan.

## Sovellus: 🌡 Lämpötilat

Näyttää tietokoneen lämpötilat, kuormat, tuulettimet ja tehot puhelimessa reaaliajassa (päivitys 5 s välein)
sekä historian 15 min – 24 h ajalta (data säilyy 3 vrk). Löytyy Testipenkin etusivulta kohdasta **Sovellukset**,
tai suoraan `…/apps/lampotilat/`.

```
Windows-kone                          Supabase                     Puhelin
LibreHardwareMonitor ─► agentti ─► tb_ingest (laiteavain) ─► readings ─► Lämpötilat-sovellus
 (localhost:8085)     (PowerShell)                          (RLS: vain sinä)
```

**Asennus tietokoneelle (kerran):**
1. Lataa [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases), pura se pysyvään
   paikkaan (esim. `C:\LibreHardwareMonitor`), avaa se kerran ja valitse **Options → Remote Web Server → Run**. Sulje ohjelma.
2. Puhelimessa: Testipenkki → Lämpötilat → **+ Lisää tietokone** ja kopioi laiteavain.
3. Tietokoneella PowerShell repon kansiossa `agent\windows`:
   ```
   powershell -ExecutionPolicy Bypass -File .\asenna.ps1
   ```
   Hyväksy järjestelmänvalvojan oikeudet (**ainoa kerta**) ja liitä laiteavain.

Asennus rekisteröi LibreHardwareMonitorin ja agentin käynnistymään **Windowsin mukana SYSTEM-tilillä**:
- ei UAC-kyselyitä eikä muita hyväksyntöjä asennuksen jälkeen
- toimii heti käynnistyksestä, myös ennen sisäänkirjautumista (esim. Windows Updaten uudelleenkäynnistyksen jälkeen)
- käynnistyy uudelleen minuutissa, jos kaatuu
- lepotila voidaan estää verkkovirralla (asennus kysyy)

Ohjelmat pyörivät näkymättöminä taustalla, eikä LibreHardwareMonitoria tarvitse eikä kannata avata itse
(kaksi kopiota kilpailisi samasta portista). Tiedostot: `C:\ProgramData\Testipenkki\agentti`
(laiteavain vain SYSTEMin ja järjestelmänvalvojien luettavissa, loki `agentti.log`).
Poisto: `powershell -ExecutionPolicy Bypass -File .\asenna.ps1 -Poista`.
Laitteen poisto sovelluksesta mitätöi avaimen heti.

Raja-arvot (°C, varoitus / kriittinen): CPU 80/95, GPU 80/90, levyt 55/70 – muutettavissa `apps/lampotilat/lampotilat.js` (`LIMITS`).

## Uuden sovelluksen lisääminen

1. Tee kansio `apps/<nimi>/` (index.html + js). Kirjautuminen toimii automaattisesti, kun käytät
   `../../config.js` ja `../../vendor/supabase.mjs` (sama istunto kuin Testipenkissä).
2. Lisää sovellus `APPS`-listaan tiedostossa `app.js`.
3. Tarvittavat taulut: `supabase/`-kansioon uusi SQL-tiedosto, RLS aina päälle.

## Tietoturva

- Sovelluksen kuori (HTML/JS) on julkinen, mutta kaikki data (projektit, tiedostot) on suojattu RLS-säännöillä:
  ilman kirjautumista ei näe mitään. Julkinen avain `config.js`:ssä on tarkoitettu julkiseksi.
- Kun rekisteröityminen on pois päältä, kukaan muu ei voi luoda tunnuksia.
- Omat tiedostoprojektit ajetaan samassa originissa kuin sovellus, jotta konsoli ja moniosaiset pelit toimivat.
  Lataa siksi vain omaa tai luotettavaa koodia.
- Uloskirjautuminen tyhjentää laitteelta välimuistiin ladatut projektitiedostot.

## Rajoitukset

- Monet isot sivustot (esim. Google, pankit) estävät upottamisen iframeen (`X-Frame-Options`). Avaa ne silloin ↗-napilla.
- Konsoli ja FPS toimivat vain omille tiedostoprojekteille. Ulkopuolisten sivujen sisältöä selain ei päästä lukemaan.
- Oma kehityspalvelin (esim. kotikoneen `localhost`) ei näy toisesta verkosta sellaisenaan. Käytä tunnelia,
  esim. `cloudflared tunnel --url http://localhost:5173`, ja testaa saatua https-osoitetta.

## Rakenne

```
index.html, styles.css, app.js   käyttöliittymä
sw.js                            offline-kuori + omien tiedostojen tarjoilu (/sandbox/…)
config.js                        Supabase-asetukset
vendor/                          supabase-js 2.119.2, JSZip 3.10.1 (paikallisesti, ei CDN-riippuvuutta)
apps/lampotilat/                 lämpötilasovellus
agent/windows/                   lämpötila-agentti + asennus (Windows)
supabase/schema.sql              tietokanta, RLS ja tallennustila
supabase/lampotilat.sql          lämpötilasovelluksen taulut ja funktiot
.github/workflows/pages.yml      automaattinen julkaisu
```
