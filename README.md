# jellyfin-zsombro

A saját Jellyfinem (12.4) kinézete és egy könnyű TV-s sáv.

| Fájl | Mit csinál |
|---|---|
| `zsombro.css` | Színek, belépőoldal, Media Bar javítások. A [Zombie](https://github.com/MakD/zombie-release) témára épül, azt rögzített verzióval tölti be. |
| `tv-sav.css` | A TV-s sáv stílusa, a `zsombro.css` tölti be. |
| `tv-sav.js` | A TV-s sáv előzetesekkel, a film hátterével, a szerver nevével és a könyvtárakkal a fejlécben, valamint a távirányítós léptetés javításaival. Ez a rész csak TV-nézetben fut, régi böngészőmotoron is (Chrome 79-en tesztelve). A fájl végén lévő második rész gépen és telefonon a Media Bar alapbeállításait adja, és megbízhatóbbá teszi az előzeteseit. |
| `fooldal.js`, `fooldal.css` | A főoldal saját sorai minden eszközön: gyűjtemények, műfajok, „Mert láttad”, top 10, rövid filmek, évtizedek, nézd újra, stúdiók. A `tv-sav.js` és a `zsombro.css` tölti be őket, külön bekötni nem kell. |

## Beállítás

**Kinézet → Egyéni CSS-kód** (csak ez az egy sor):

```css
@import url("https://cdn.jsdelivr.net/gh/pinyo03/jellyfin-zsombro@v1.6.4/zsombro.css");
```

**JavaScript Injector** plugin → új script → Script URL:

```
https://cdn.jsdelivr.net/gh/pinyo03/jellyfin-zsombro@v1.6.4/tv-sav.js
```

Az „Allow external script URLs” legyen bekapcsolva.

## Frissítés

1. Módosítás, commit, majd új címke: `git tag v1.6.5 && git push --tags`
2. A Jellyfinben mindkét címben átírni a verziót.

Már kiadott címkét ne mozgass: a jsDelivr a régi tartalmat tárolja hozzá.

## A sáv beállításai

A `tv-sav.js` elején: kinézet (`KINEZET`: `classic` teljes képernyős, `kartya` lekerekített sáv), filmek száma, váltási idő, csak a még nem nézett címek, előzetesek (be/ki, késleltetés, leghosszabb idő, hangerő).

Az előzetes a filmhez tárolt helyi videóból vagy a YouTube-ról jön, hanggal indul (ha a TV ezt nem engedi, némítva, és az első gombnyomásra szólal meg). Ha egy előzetes nem indul, a sáv a következőt próbálja; az okát az `ELOZETES_UZENET = true` sorral lehet kiíratni.

## Gyorsítás TV-n

TV-nézetben a kártyák nem kapnak külön grafikus réteget, a képek beúszás és elmosott előnézet nélkül jönnek, a főoldal sorai pedig lépkedés közben épülnek (`TV_ELORE` a `fooldal.js` elején). Az előzetes csak akkor megy, ha a kurzor a sávon vagy a fejlécben áll, és `ELOZETES_NYUGALOM_MP` ideje nem volt gombnyomás.

## A Media Bar alapbeállításai (gép, telefon)

A `tv-sav.js` végén, az `ALAP` blokkban. Mindenki ezt kapja, amíg a fogaskeréknél mást nem állít be. A „Reset to server defaults” után az oldalt újra kell tölteni.

## A főoldal sorai

A `fooldal.js` elején: a `SOROK` listában a sorok sorrendje (amit kiveszel, az nem jelenik meg), alatta az, hogy melyik könyvtár sora elé kerüljenek, hány cím kell egy sorhoz, és hány perctől nem számít rövidnek egy film. A műfajsorok és az ajánlások naponta változnak.

A gyűjtemények, műfajok, évtizedek és stúdiók kártyáira kattintva alatta nyílnak ki a címeik, újabb kattintásra bezárul. A teljes oldalukat a sor végén az „Összes” kártya nyitja meg. Ha az `ALAP_VERZIO` számát megemeled, minden eszközön egyszer felülírja a korábban mentett beállításokat.
