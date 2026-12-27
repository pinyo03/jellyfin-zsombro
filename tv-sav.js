/*
 * Jellyfin TV-sáv - könnyű kiemelt sáv régi TV-böngészőkhöz (webOS, Tizen),
 * plusz: filmháttér a részletes oldalon, szervernév és könyvtárak a fejlécben.
 * Csak TV-nézetben fut. Szándékosan ES5: régi motoron is el kell indulnia.
 */
(function () {
    'use strict';
    if (window.__tvSav) { return; }
    window.__tvSav = true;

    // ---- Beállítások ----
    var FILMEK_SZAMA = 8;             // ennyi cím forog, mindegyiknek külön pontja van
    var VALTAS_MP = 12;               // ennyi másodpercenként vált
    var SZUNET_GOMBNYOMAS_UTAN_MP = 25; // gombnyomás után ennyi ideig nem vált magától
    var UJ_LISTA_PERC = 30;           // ennyi idő után új véletlen lista
    var CSAK_MEG_NEM_NEZETT = true;
    var ELOZETES = true;              // előzetes lejátszása a háttérben (némítva indul)
    var ELOZETES_KESLELTETES_MP = 3;  // ennyi ideig a kép látszik, csak utána indul
    var ELOZETES_LEGFELJEBB_MP = 60;  // ennyi után továbblép a következő filmre
    var ELOZETES_HANGERO = 60;        // 0-100, ha bekapcsolod a hangot

    var lista = [], index = 0, el = null, reszek = {}, elsoRajz = true;
    var listaIdeje = 0, listaFelhasznalo = '', toltes = false;
    var utolsoValtas = 0, utolsoGomb = 0, elsoReteg = true;
    var elozetes = null, elozetesHibak = 0, hangos = false;

    function tvNezet() { return document.documentElement.classList.contains('layout-tv'); }
    function api() { return window.ApiClient; }
    function felhasznalo() {
        try { return api() && api().isLoggedIn() ? api().getCurrentUserId() : ''; } catch (e) { return ''; }
    }

    // A látható kezdőlap szekciói (a Jellyfin több oldalt is a DOM-ban tart)
    function szekciok() {
        var mind = document.querySelectorAll('.homeSectionsContainer');
        for (var i = 0; i < mind.length; i++) {
            if (mind[i].offsetParent || mind[i].getClientRects().length) { return mind[i]; }
        }
        return null;
    }

    function uj(tag, osztaly, szulo) {
        var e = document.createElement(tag);
        if (osztaly) { e.className = osztaly; }
        if (szulo) { szulo.appendChild(e); }
        return e;
    }

    function gomb(osztaly, ikon, felirat, szulo, kattintas) {
        var b = uj('button', 'tvsav-gomb ' + osztaly, szulo);
        b.type = 'button';
        b.setAttribute('aria-label', felirat);
        var i = uj('span', 'material-icons ' + ikon, b);
        i.setAttribute('aria-hidden', 'true');
        b.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            kattintas(b);
        });
        return b;
    }

    function epit() {
        el = uj('div', 'tvsav');
        reszek.retegek = [uj('div', 'tvsav-kep', el), uj('div', 'tvsav-kep', el)];
        reszek.video = uj('div', 'tvsav-video', el);
        uj('div', 'tvsav-arnyek', el);
        var t = uj('div', 'tvsav-tartalom', el);
        reszek.logo = uj('img', 'tvsav-logo', t);
        reszek.logo.alt = '';
        reszek.cim = uj('div', 'tvsav-cim', t);
        reszek.adatok = uj('div', 'tvsav-adatok', t);
        reszek.leiras = uj('div', 'tvsav-leiras', t);
        reszek.logo.addEventListener('error', function () { logoHelyettCim(); });

        var g = uj('div', 'tvsav-gombok', el);
        reszek.lejatszas = gomb('tvsav-fo', 'play_arrow', 'Lejátszás', g, lejatszas);
        reszek.lejatszasSzoveg = uj('span', 'tvsav-szoveg', reszek.lejatszas);
        gomb('', 'info', 'Részletek', g, reszletek);
        reszek.kedvenc = gomb('', 'favorite_border', 'Kedvenc', g, kedvenc);

        reszek.hang = gomb('tvsav-hang', 'volume_off', 'Előzetes hangja', g, hangValt);

        var l = uj('div', 'tvsav-lepteto', el);
        gomb('', 'chevron_left', 'Előző', l, function () { lep(-1); });
        gomb('', 'chevron_right', 'Következő', l, function () { lep(1); });
        reszek.pontok = uj('div', 'tvsav-pontok', el);
    }

    function logoHelyettCim() {
        reszek.logo.style.display = 'none';
        reszek.cim.style.display = '';
    }

    function kepCim(id, tipus, tag, szelesseg) {
        return api().getUrl('Items/' + id + '/Images/' + tipus, { tag: tag, maxWidth: szelesseg, quality: 85 });
    }

    function perc(ticks) {
        var p = Math.round(ticks / 600000000);
        return p >= 60 ? Math.floor(p / 60) + ' ó ' + (p % 60) + ' p' : p + ' perc';
    }

    function rajzol() {
        var f = lista[index], sorszam = index;
        if (!f || !el) { return; }
        elozetesLeall();

        // Háttérkép: csak betöltés után úszik át, így nem villan
        var url = kepCim(f.Id, 'Backdrop/0', f.BackdropImageTags[0], 1280);
        var kep = new Image();
        kep.onload = function () {
            if (sorszam !== index || lista[index] !== f) { return; }
            var be = reszek.retegek[elsoReteg ? 0 : 1], ki = reszek.retegek[elsoReteg ? 1 : 0];
            be.style.backgroundImage = 'url("' + url + '")';
            be.classList.add('latszik');
            ki.classList.remove('latszik');
            elsoReteg = !elsoReteg;
        };
        kep.src = url;

        reszek.cim.textContent = f.Name;
        if (f.ImageTags && f.ImageTags.Logo) {
            reszek.logo.style.display = '';
            reszek.cim.style.display = 'none';
            reszek.logo.src = kepCim(f.Id, 'Logo', f.ImageTags.Logo, 700);
        } else {
            logoHelyettCim();
        }

        reszek.adatok.textContent = '';
        var adatok = [];
        if (f.ProductionYear) { adatok.push(String(f.ProductionYear)); }
        if (f.CommunityRating) { adatok.push('★ ' + f.CommunityRating.toFixed(1)); }
        if (f.Type === 'Movie' && f.RunTimeTicks) { adatok.push(perc(f.RunTimeTicks)); }
        if (f.Genres && f.Genres.length) { adatok.push(f.Genres.slice(0, 2).join(' · ')); }
        if (f.OfficialRating) { adatok.push(f.OfficialRating); }
        adatok.forEach(function (a) { uj('span', '', reszek.adatok).textContent = a; });

        reszek.leiras.textContent = f.Overview || '';
        reszek.lejatszasSzoveg.textContent =
            f.UserData && f.UserData.PlaybackPositionTicks > 0 ? 'Folytatás' : 'Lejátszás';
        kedvencIkon(f);

        var pontok = reszek.pontok.children;
        for (var i = 0; i < pontok.length; i++) {
            pontok[i].className = i === index ? 'tvsav-pont aktiv' : 'tvsav-pont';
        }
        utolsoValtas = Date.now();
    }

    function kedvencIkon(f) {
        var k = !!(f.UserData && f.UserData.IsFavorite);
        reszek.kedvenc.firstChild.className = 'material-icons ' + (k ? 'favorite' : 'favorite_border');
        reszek.kedvenc.classList.toggle('be', k);
    }

    function lep(irany) {
        if (!lista.length) { return; }
        index = (index + irany + lista.length) % lista.length;
        lista[index].nincsElozetes = false;
        rajzol();
    }

    // ---- Gombok ----
    function reszletek() {
        var f = lista[index];
        if (f) { window.location.hash = '#/details?id=' + f.Id + '&serverId=' + f.ServerId; }
    }

    function kedvenc() {
        var f = lista[index];
        if (!f) { return; }
        var ujErtek = !(f.UserData && f.UserData.IsFavorite);
        api().updateFavoriteStatus(felhasznalo(), f.Id, ujErtek).then(function () {
            f.UserData = f.UserData || {};
            f.UserData.IsFavorite = ujErtek;
            if (lista[index] === f) { kedvencIkon(f); }
        }, function () { console.warn('TV-sáv: a kedvenc mentése nem sikerült'); });
    }

    function lejatszas() {
        var f = lista[index];
        if (!f) { return; }
        var honnan = window.location.hash;
        elozetesLeall(); // a TV-nek egyszerre csak egy videóra van ereje
        utolsoValtas = Date.now();

        lejatszandoAzonosito(f).then(function (cel) {
            return api().getSessions({ deviceId: api().deviceId() }).then(function (s) {
                if (!s || !s.length) { throw new Error('nincs munkamenet'); }
                var p = { playCommand: 'PlayNow', itemIds: cel.id };
                if (cel.pozicio > 0) { p.startPositionTicks = cel.pozicio; }
                return api().ajax({ type: 'POST', url: api().getUrl('Sessions/' + s[0].Id + '/Playing', p) });
            });
        }).then(function () {
            // Ha a lejátszás mégsem indul el, legalább a film oldala nyíljon meg
            setTimeout(function () {
                if (window.location.hash === honnan && !document.querySelector('.videoPlayerContainer')) { reszletek(); }
            }, 6000);
        }, function (hiba) {
            console.warn('TV-sáv: a lejátszás nem indult', hiba);
            reszletek();
        });
    }

    // Sorozatnál a soron következő epizód indul
    function lejatszandoAzonosito(f) {
        var sajat = { id: f.Id, pozicio: (f.UserData && f.UserData.PlaybackPositionTicks) || 0 };
        if (f.Type !== 'Series') { return Promise.resolve(sajat); }
        return api().getJSON(api().getUrl('Shows/NextUp', { UserId: felhasznalo(), SeriesId: f.Id, Limit: 1 }))
            .then(function (r) {
                var e = r && r.Items && r.Items[0];
                return e ? { id: e.Id, pozicio: (e.UserData && e.UserData.PlaybackPositionTicks) || 0 } : sajat;
            }, function () { return sajat; });
    }

    // ---- Lista ----
    function betolt(uid) {
        toltes = true;
        var q = {
            IncludeItemTypes: 'Movie,Series', Recursive: true, ImageTypes: 'Backdrop', HasOverview: true,
            SortBy: 'Random', Limit: FILMEK_SZAMA, Fields: 'Overview,Genres,RemoteTrailers,LocalTrailerCount',
            EnableImageTypes: 'Backdrop,Logo', ImageTypeLimit: 1
        };
        if (CSAK_MEG_NEM_NEZETT) { q.Filters = 'IsUnplayed'; }
        api().getItems(uid, q).then(function (r) {
            toltes = false;
            listaIdeje = Date.now();
            listaFelhasznalo = uid;
            lista = ((r && r.Items) || []).filter(function (f) {
                return f.BackdropImageTags && f.BackdropImageTags.length;
            });
            index = 0;
            if (!el) { epit(); }
            reszek.pontok.textContent = '';
            if (lista.length > 1) { lista.forEach(function () { uj('span', 'tvsav-pont', reszek.pontok); }); }
            rajzol();
            figyel();
        }, function (hiba) {
            toltes = false;
            listaIdeje = Date.now();
            listaFelhasznalo = uid;
            console.warn('TV-sáv: a filmlista nem töltődött be', hiba);
        });
    }

    // ---- Előzetes ----
    function youtubeAzonosito(f) {
        var t = f.RemoteTrailers || [];
        for (var i = 0; i < t.length; i++) {
            var m = /(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})/.exec((t[i] && t[i].Url) || '');
            if (m) { return m[1]; }
        }
        return '';
    }

    function elozetesIndit(f) {
        var e = { film: f, kezdet: Date.now(), megy: false, elem: null };
        elozetes = e;
        if (f.LocalTrailerCount > 0) {
            api().getLocalTrailers(felhasznalo(), f.Id).then(function (r) {
                if (elozetes !== e) { return; }
                var t = r && (r.Items || r)[0];
                if (t) { helyiElozetes(e, t); } else { youtubeElozetes(e); }
            }, function () { if (elozetes === e) { youtubeElozetes(e); } });
        } else {
            youtubeElozetes(e);
        }
    }

    function helyiElozetes(e, t) {
        var v = document.createElement('video');
        v.muted = true;
        v.autoplay = true;
        v.setAttribute('playsinline', '');
        v.addEventListener('playing', function () { elozetesMegy(e); });
        v.addEventListener('ended', function () { elozetesVege(e); });
        v.addEventListener('error', function () {
            if (elozetes !== e) { return; }
            reszek.video.textContent = '';
            youtubeElozetes(e);
        });
        v.src = api().getUrl('Videos/' + t.Id + '/stream', { static: true, ApiKey: api().accessToken() });
        e.elem = v;
        e.hang = function (be) { v.volume = ELOZETES_HANGERO / 100; v.muted = !be; };
        reszek.video.appendChild(v);
        var p = v.play();
        if (p && p.catch) { p.catch(function () { /* az error esemény vagy az időkorlát kezeli */ }); }
    }

    function youtubeElozetes(e) {
        var id = youtubeAzonosito(e.film);
        if (!id) { e.film.nincsElozetes = true; elozetesLeall(); return; }
        var k = document.createElement('iframe');
        var cim = 'https://www.youtube.com/embed/' + id + '?enablejsapi=1&autoplay=1&mute=1&controls=0&disablekb=1' +
            '&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0';
        if (/^http/.test(window.location.origin)) { cim += '&origin=' + encodeURIComponent(window.location.origin); }
        k.setAttribute('allow', 'autoplay; encrypted-media');
        k.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        k.setAttribute('tabindex', '-1');
        k.setAttribute('aria-hidden', 'true');
        function kuld(uzenet) {
            if (k.contentWindow) { k.contentWindow.postMessage(JSON.stringify(uzenet), 'https://www.youtube.com'); }
        }
        function parancs(nev, adat) { kuld({ event: 'command', func: nev, args: adat || [] }); }
        // A lejátszó csak akkor válaszol, ha már betöltött, ezért addig ismételjük a bejelentkezést
        var valaszolt = false;
        function bejelentkezik() {
            if (elozetes !== e || valaszolt) { return; }
            kuld({ event: 'listening', id: 'tvsav', channel: 'widget' });
            parancs('addEventListener', ['onStateChange']);
            parancs('addEventListener', ['onError']);
            setTimeout(bejelentkezik, 500);
        }
        k.addEventListener('load', bejelentkezik);
        e.uzenet = function (m) {
            if (m.source !== k.contentWindow || typeof m.data !== 'string') { return; }
            var d;
            try { d = JSON.parse(m.data); } catch (x) { return; }
            valaszolt = true;
            if (d.event === 'onError') { elozetesHiba(e); return; }
            var allapot = d.event === 'onStateChange' ? d.info : d.info && d.info.playerState;
            if (allapot === 1) { elozetesMegy(e); }
            if (allapot === 0) { elozetesVege(e); }
        };
        window.addEventListener('message', e.uzenet);
        e.elem = k;
        e.hang = function (be) {
            if (be) { parancs('setVolume', [ELOZETES_HANGERO]); }
            parancs(be ? 'unMute' : 'mute');
        };
        k.src = cim;
        reszek.video.appendChild(k);
    }

    function elozetesMegy(e) {
        if (elozetes !== e || e.megy) { return; }
        e.megy = true;
        e.kezdet = Date.now();
        elozetesHibak = 0;
        reszek.video.classList.add('latszik');
        el.classList.add('elozetes-megy');
        if (hangos) { e.hang(true); }
    }

    function elozetesVege(e) {
        if (elozetes !== e || !e.megy) { return; }
        e.film.nincsElozetes = true; // ebben a körben ne induljon újra
        if (lista.length > 1 && Date.now() - utolsoGomb > SZUNET_GOMBNYOMAS_UTAN_MP * 1000) { lep(1); } else { elozetesLeall(); }
    }

    // Három egymás utáni hiba után a TV nyilván nem bírja: marad az állókép
    function elozetesHiba(e) {
        if (elozetes !== e) { return; }
        e.film.nincsElozetes = true;
        elozetesHibak++;
        if (elozetesHibak >= 3) { ELOZETES = false; console.warn('TV-sáv: az előzetesek nem indulnak, kikapcsolva'); }
        elozetesLeall();
    }

    function elozetesLeall() {
        var e = elozetes;
        if (!e) { return; }
        elozetes = null;
        if (e.uzenet) { window.removeEventListener('message', e.uzenet); }
        if (e.elem && e.elem.tagName === 'VIDEO') { e.elem.pause(); e.elem.removeAttribute('src'); e.elem.load(); }
        reszek.video.textContent = '';
        reszek.video.classList.remove('latszik');
        if (document.activeElement === reszek.hang) { reszek.lejatszas.focus(); }
        el.classList.remove('elozetes-megy');
    }

    function hangValt() {
        hangos = !hangos;
        reszek.hang.firstChild.className = 'material-icons ' + (hangos ? 'volume_up' : 'volume_off');
        if (elozetes && elozetes.megy) { elozetes.hang(hangos); }
    }

    // Igazat ad, ha épp előzetes megy vagy tölt, ilyenkor nem váltunk filmet
    function elozetesFigyel(most, latszik) {
        if (!latszik) { elozetesLeall(); return false; }
        var e = elozetes;
        if (e) {
            if (!e.megy && most - e.kezdet > 12000) { elozetesHiba(e); return false; }
            if (e.megy && most - e.kezdet > ELOZETES_LEGFELJEBB_MP * 1000) { elozetesVege(e); }
            return true;
        }
        var f = lista[index];
        if (ELOZETES && f && !f.nincsElozetes && (f.LocalTrailerCount > 0 || youtubeAzonosito(f)) &&
            most - utolsoValtas > ELOZETES_KESLELTETES_MP * 1000) {
            elozetesIndit(f);
            return true;
        }
        return false;
    }

    // ---- Háttér a film oldalán ----
    var hatter = null, hatterId = '';

    function hatterFigyel() {
        var talalat = /^#\/details\?(?:.*&)?id=([0-9a-f-]+)/i.exec(window.location.hash);
        var id = talalat && felhasznalo() ? talalat[1] : '';
        if (id === hatterId) { return; }
        hatterId = id;
        if (hatter) { hatter.classList.remove('latszik'); }
        if (!id) { return; }
        api().getItem(felhasznalo(), id).then(function (f) {
            var url = hatterCim(f);
            if (!url || hatterId !== id) { return; }
            var kep = new Image();
            kep.onload = function () {
                if (hatterId !== id) { return; }
                if (!hatter) {
                    hatter = uj('div', 'tvsav-hatter');
                    uj('div', '', hatter);
                    var elott = document.querySelector('.backgroundContainer');
                    elott.parentNode.insertBefore(hatter, elott.nextSibling);
                }
                hatter.firstChild.style.backgroundImage = 'url("' + url + '")';
                hatter.classList.add('latszik');
            };
            kep.src = url;
        }, function () { /* háttér nélkül is használható az oldal */ });
    }

    function hatterCim(f) {
        if (f.BackdropImageTags && f.BackdropImageTags.length) {
            return kepCim(f.Id, 'Backdrop/0', f.BackdropImageTags[0], 1280);
        }
        if (f.ParentBackdropItemId && f.ParentBackdropImageTags && f.ParentBackdropImageTags.length) {
            return kepCim(f.ParentBackdropItemId, 'Backdrop/0', f.ParentBackdropImageTags[0], 1280);
        }
        // Nincs háttérképe: a poszter pici változata felnagyítva, magától elmosódik
        if (f.ImageTags && f.ImageTags.Primary && f.Type !== 'Person') { return kepCim(f.Id, 'Primary', f.ImageTags.Primary, 24); }
        return '';
    }

    // ---- Fejléc: szervernév és könyvtárak ----
    var szerverNev = '', nevKeres = false, konyvtarak = null, konyvtarFelhasznalo = '';

    function nevFigyel() {
        if (!szerverNev) {
            if (!nevKeres && api()) {
                nevKeres = true;
                api().getPublicSystemInfo().then(function (i) { szerverNev = i.ServerName || 'Jellyfin'; nevFigyel(); },
                    function () { nevKeres = false; });
            }
            return;
        }
        var c = document.querySelector('.skinHeader .pageTitleWithDefaultLogo');
        if (c && c.textContent !== szerverNev) { c.textContent = szerverNev; }
    }

    function fulekFigyel() {
        var uid = felhasznalo();
        if (!uid || !/^#\/home/.test(window.location.hash)) { return; }
        if (konyvtarFelhasznalo !== uid) {
            konyvtarFelhasznalo = uid;
            konyvtarak = null;
            api().getUserViews({}, uid).then(function (v) { konyvtarak = v.Items || []; fulekFigyel(); },
                function () { konyvtarFelhasznalo = ''; });
            return;
        }
        var sin = document.querySelector('.skinHeader .headerTabs .emby-tabs-slider');
        if (!konyvtarak || !sin || sin.querySelector('.tvsav-ful')) { return; }
        konyvtarak.forEach(function (k) {
            var b = uj('button', 'emby-tab-button emby-button show-focus tvsav-ful', sin);
            b.type = 'button';
            uj('div', 'emby-button-foreground', b).textContent = k.Name;
            b.addEventListener('click', function (e) {
                e.stopPropagation(); // ne a Jellyfin fülváltója kezelje
                if (window.Emby && window.Emby.Page && window.Emby.Page.showItem) {
                    window.Emby.Page.showItem(k);
                } else {
                    window.location.hash = '#/list?parentId=' + k.Id + '&serverId=' + k.ServerId;
                }
            });
        });
    }

    // ---- Életciklus: másodpercenként egy olcsó ellenőrzés ----
    function figyel() {
        if (!tvNezet() || document.hidden) { elozetesLeall(); return; }
        hatterFigyel();
        nevFigyel();
        fulekFigyel();
        var hely = szekciok(), uid = hely ? felhasznalo() : '';
        if (!hely || !uid) { elozetesLeall(); return; }

        var lejart = Date.now() - listaIdeje > UJ_LISTA_PERC * 60000;
        if (!toltes && (uid !== listaFelhasznalo || (lejart && !(el && el.contains(document.activeElement))))) {
            if (uid !== listaFelhasznalo && el && el.parentNode) { el.parentNode.removeChild(el); }
            betolt(uid);
            return;
        }
        if (!el || !lista.length || uid !== listaFelhasznalo) { return; }

        if (el.nextSibling !== hely) {
            hely.parentNode.insertBefore(el, hely);
        }
        if (elsoRajz) {
            elsoRajz = false;
            // Induláskor a sáv kapja a fókuszt, hogy látszódjon, de csak ha még nem nyúltál a távirányítóhoz
            if (!utolsoGomb) { setTimeout(function () { if (!utolsoGomb) { fokusz(); } }, 400); }
        }
        var most = Date.now(), doboz = el.getBoundingClientRect();
        var foglalt = elozetesFigyel(most, doboz.bottom > doboz.height / 2);
        if (!foglalt && lista.length > 1 && most - utolsoValtas > VALTAS_MP * 1000 &&
            most - utolsoGomb > SZUNET_GOMBNYOMAS_UTAN_MP * 1000 && doboz.bottom > 0) {
            lep(1);
        }
    }

    function fokusz() {
        try { reszek.lejatszas.focus({ preventScroll: true }); } catch (e) { reszek.lejatszas.focus(); }
        window.scrollTo(0, 0);
    }

    // Balra/jobbra a sáv gombjai között lépkedünk; fel/le marad a Jellyfiné
    document.addEventListener('keydown', function (e) {
        utolsoGomb = Date.now();
        var irany = e.keyCode === 37 ? -1 : e.keyCode === 39 ? 1 : 0;
        if (!irany || !el || !el.contains(document.activeElement)) { return; }
        var gombok = Array.prototype.filter.call(el.querySelectorAll('.tvsav-gomb'), function (b) { return b.offsetWidth > 0; });
        var hol = gombok.indexOf(document.activeElement);
        e.preventDefault();
        e.stopImmediatePropagation();
        if (hol > -1 && gombok[hol + irany]) { gombok[hol + irany].focus(); }
    }, true);
    document.addEventListener('viewbeforehide', elozetesLeall);
    window.addEventListener('hashchange', function () { if (tvNezet()) { hatterFigyel(); } });
    document.addEventListener('visibilitychange', function () { if (document.hidden) { elozetesLeall(); } });
    document.addEventListener('viewshow', function () { setTimeout(figyel, 50); });
    // Ha a sávra lépsz vissza, az oldal teteje látszódjon
    document.addEventListener('focusin', function (e) {
        if (el && el.contains(e.target)) { setTimeout(function () { window.scrollTo(0, 0); }, 0); }
    });
    setInterval(figyel, 1000);
})();
