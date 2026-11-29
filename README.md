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
supabase/schema.sql              tietokanta, RLS ja tallennustila
.github/workflows/pages.yml      automaattinen julkaisu
```
