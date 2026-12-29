/*
 * Jellyfin TV-sáv - könnyű kiemelt sáv régi TV-böngészőkhöz (webOS, Tizen),
 * plusz: filmháttér a részletes oldalon, szervernév és könyvtárak a fejlécben,
 * kényelmesebb léptetés a távirányítóval.
 * Csak TV-nézetben fut. Szándékosan ES5: régi motoron is el kell indulnia.
 */
(function () {
    'use strict';
    if (window.__tvSav) { return; }
    window.__tvSav = true;

    // ---- Beállítások ----
    var KINEZET = 'classic';          // 'classic': teljes képernyős kép | 'kartya': lekerekített sáv
    var FILMEK_SZAMA = 8;             // ennyi cím forog, mindegyiknek külön pontja van
    var VALTAS_MP = 12;               // ennyi másodpercenként vált
    var SZUNET_GOMBNYOMAS_UTAN_MP = 25; // gombnyomás után ennyi ideig nem vált magától
    var UJ_LISTA_PERC = 30;           // ennyi idő után új véletlen lista
    var CSAK_MEG_NEM_NEZETT = true;
    var ELOZETES = true;              // előzetes lejátszása a háttérben
    var ELOZETES_KESLELTETES_MP = 3;  // ennyi ideig a kép látszik, csak utána indul
    var ELOZETES_NYUGALOM_MP = 3;     // gombnyomás után ennyi nyugalom kell, hogy induljon
    var ELOZETES_LEGFELJEBB_MP = 60;  // ennyi után továbblép a következő filmre
    var ELOZETES_HANGGAL = true;      // hanggal induljon (a hangszóró gomb állása felülírja)
    var ELOZETES_HANGERO = 50;        // 0-100
    var ELOZETES_UZENET = false;      // ha nem indul az előzetes, a sáv sarkában kiírja az okát

    var INDITO_FUGGONY = true;        // induláskor eltakarja a félkész képernyőt
    var INDITO_LEGFELJEBB_MP = 15;    // ennyi után mindenképp elhúzódik

    var lista = [], index = 0, el = null, reszek = {}, elsoRajz = true;
    var listaIdeje = 0, listaFelhasznalo = '', toltes = false;
    var utolsoValtas = 0, utolsoGomb = 0, elsoReteg = true;
    var elozetes = null, elozetesHibak = 0, hangos = hangEmlek();

    function hangEmlek() {
        try {
            var m = window.localStorage.getItem('tvsav-hang');
            if (m) { return m === 'be'; }
        } catch (e) { /* tárhely nélkül is megy */ }
        return ELOZETES_HANGGAL;
    }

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
        var classic = KINEZET === 'classic';
        el = uj('div', 'tvsav' + (classic ? ' tvsav-classic' : ''));
        reszek.retegek = [uj('div', 'tvsav-kep', el), uj('div', 'tvsav-kep', el)];
        reszek.video = uj('div', 'tvsav-video', el);
        uj('div', 'tvsav-arnyek', el);
        var t = uj('div', 'tvsav-tartalom', el);
        reszek.logo = uj('img', 'tvsav-logo', t);
        reszek.logo.alt = '';
        reszek.cim = uj('div', 'tvsav-cim', t);
        reszek.adatok = uj('div', 'tvsav-adatok', t);
        reszek.mufaj = classic ? uj('div', 'tvsav-adatok tvsav-mufaj', t) : null;
        reszek.leiras = uj('div', 'tvsav-leiras', t);
        reszek.logo.addEventListener('error', function () { logoHelyettCim(); });

        var g = uj('div', 'tvsav-gombok', el);
        reszek.lejatszas = gomb('tvsav-fo', 'play_arrow', 'Lejátszás', g, lejatszas);
        reszek.lejatszasSzoveg = uj('span', 'tvsav-szoveg', reszek.lejatszas);
        var info = gomb('', 'info', 'Részletek', g, reszletek);
        if (classic) { g.insertBefore(info, reszek.lejatszas); }
        reszek.kedvenc = gomb('', 'favorite_border', 'Kedvenc', g, kedvenc);

        reszek.hang = gomb('tvsav-hang', hangos ? 'volume_up' : 'volume_off', 'Előzetes hangja', g, hangValt);

        var l = uj('div', 'tvsav-lepteto', el);
        gomb('', 'chevron_left', 'Előző', l, function () { lep(-1); });
        gomb('', 'chevron_right', 'Következő', l, function () { lep(1); });
        reszek.pontok = uj('div', 'tvsav-pontok', el);
        reszek.uzenet = uj('div', 'tvsav-uzenet', el);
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

    // Mikor lenne vége, ha most indulna (vagy folytatódna)
    function vege(f) {
        var hatra = f.RunTimeTicks - ((f.UserData && f.UserData.PlaybackPositionTicks) || 0);
        var d = new Date(Date.now() + hatra / 10000), p = d.getMinutes();
        return d.getHours() + ':' + (p < 10 ? '0' : '') + p;
    }

    function rajzol() {
        var f = lista[index], sorszam = index;
        if (!f || !el) { return; }
        elozetesLeall();
        reszek.uzenet.textContent = '';

        // Háttérkép: csak betöltés után úszik át, így nem villan
        var url = kepCim(f.Id, 'Backdrop/0', f.BackdropImageTags[0], KINEZET === 'classic' ? 1920 : 1280);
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
        var adatok = [], ev = f.ProductionYear ? String(f.ProductionYear) : '', film = f.Type === 'Movie' && f.RunTimeTicks;
        var pont = f.CommunityRating ? '★ ' + f.CommunityRating.toFixed(1) : '';
        if (KINEZET === 'classic') {
            adatok = [pont, ev, f.OfficialRating, film ? 'Vége: ' + vege(f) : ''];
            reszek.mufaj.textContent = '';
            (f.Genres || []).slice(0, 3).forEach(function (m) { uj('span', '', reszek.mufaj).textContent = m; });
        } else {
            adatok = [ev, pont, film ? perc(f.RunTimeTicks) : '', (f.Genres || []).slice(0, 2).join(' · '), f.OfficialRating];
        }
        adatok.forEach(function (a) { if (a) { uj('span', '', reszek.adatok).textContent = a; } });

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
            SortBy: 'Random', Limit: FILMEK_SZAMA * 5, Fields: 'Overview,Genres,RemoteTrailers,LocalTrailerCount',
            EnableImageTypes: 'Backdrop,Logo', ImageTypeLimit: 1
        };
        if (CSAK_MEG_NEM_NEZETT) { q.Filters = 'IsUnplayed'; }
        api().getItems(uid, q).then(function (r) {
            toltes = false;
            listaIdeje = Date.now();
            listaFelhasznalo = uid;
            var jo = ((r && r.Items) || []).filter(function (f) {
                return f.BackdropImageTags && f.BackdropImageTags.length;
            });
            // Előre azok, amelyeknek van előzetese; a többi csak akkor kell, ha kevés az ilyen
            if (ELOZETES) {
                jo = jo.filter(vanElozetes).concat(jo.filter(function (f) { return !vanElozetes(f); }));
            }
            lista = jo.slice(0, FILMEK_SZAMA);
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
    // Amit a tulajdonosa nem enged máshol lejátszani (100/101/150), azt megjegyezzük, és nem próbáljuk újra
    var tiltott = [];
    try { tiltott = JSON.parse(window.localStorage.getItem('tvsav-tiltott')) || []; } catch (x) { tiltott = []; }

    function tiltottLett(id) {
        tiltott.push(id);
        tiltott = tiltott.slice(-300);
        try { window.localStorage.setItem('tvsav-tiltott', JSON.stringify(tiltott)); } catch (x) { /* nem baj */ }
    }

    function youtubeAzonositok(f) {
        var t = f.RemoteTrailers || [], ki = [];
        for (var i = 0; i < t.length; i++) {
            var m = /(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})/.exec((t[i] && t[i].Url) || '');
            if (m && ki.indexOf(m[1]) < 0 && tiltott.indexOf(m[1]) < 0) { ki.push(m[1]); }
        }
        return ki;
    }

    function vanElozetes(f) { return f.LocalTrailerCount > 0 || youtubeAzonositok(f).length > 0; }

    function elozetesIndit(f) {
        var e = { film: f, kezdet: Date.now(), megy: false, nemitva: !hangos, idk: youtubeAzonositok(f), allj: null, hang: null };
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
        v.muted = !hangos;
        v.volume = ELOZETES_HANGERO / 100;
        v.setAttribute('playsinline', '');
        v.addEventListener('playing', function () { elozetesMegy(e); });
        v.addEventListener('ended', function () { elozetesVege(e); });
        v.addEventListener('error', function () {
            if (elozetes !== e) { return; }
            e.allj();
            youtubeElozetes(e);
        });
        e.hang = function (be) { v.muted = !be; if (v.paused) { indit(); } };
        e.allj = function () { v.pause(); v.removeAttribute('src'); v.load(); reszek.video.textContent = ''; };
        // Ha a böngésző nem enged hanggal indítani, némítva próbáljuk
        function indit() {
            var p = v.play();
            if (p && p.catch) {
                p.catch(function () { if (elozetes === e && !v.muted) { e.nemitva = true; v.muted = true; indit(); hangIkon(); } });
            }
        }
        v.src = api().getUrl('Videos/' + t.Id + '/stream', { static: true, ApiKey: api().accessToken() });
        reszek.video.appendChild(v);
        indit();
    }

    // A Jellyfin oldala tiltja, hogy a böngésző elárulja, honnan jön a kérés, a YouTube viszont
    // enélkül nem játszik le (153-as hiba). Csak a szerver címét adjuk át, az oldalt nem.
    function hivatkozoEngedes() {
        var regi = document.querySelectorAll('meta[name="referrer"]');
        if (regi.length === 1 && regi[0].content === 'origin') { return; }
        for (var i = 0; i < regi.length; i++) { regi[i].parentNode.removeChild(regi[i]); }
        var m = document.createElement('meta');
        m.name = 'referrer';
        m.content = 'origin';
        document.head.appendChild(m);
    }

    // A YouTube hivatalos lejátszója, ugyanaz, amit a Jellyfin az Előzetes gombhoz használ
    function youtubeBetolt(kesz, hiba) {
        if (window.YT && window.YT.Player) { kesz(); return; }
        var sz = document.createElement('script'), varas = 0;
        sz.src = 'https://www.youtube.com/iframe_api';
        sz.onerror = function () { varas = 1000; hiba('a YouTube nem érhető el'); };
        document.head.appendChild(sz);
        (function figyelYT() {
            if (varas >= 1000) { return; }
            if (window.YT && window.YT.Player) { kesz(); return; }
            if (++varas > 150) { varas = 1000; hiba('a YouTube lejátszója nem töltött be'); return; }
            setTimeout(figyelYT, 200);
        })();
    }

    function youtubeElozetes(e) {
        var id = e.idk.shift(), lejatszo = null, allapot = null;
        if (!id) { elozetesHiba(e, e.hiba || 'ehhez a filmhez nincs', true); return; }

        function hiv(nev, ertek) {
            try { if (lejatszo && lejatszo[nev]) { lejatszo[nev](ertek); } } catch (x) { /* már bezárult */ }
        }
        function nemitvaIndit() {
            e.nemitva = true;
            hiv('mute');
            hiv('playVideo');
            hangIkon();
        }
        e.hang = function (be) {
            if (be) { hiv('unMute'); hiv('setVolume', ELOZETES_HANGERO); } else { hiv('mute'); }
        };
        e.allj = function () { hiv('destroy'); reszek.video.textContent = ''; };
        e.reszlet = function () { return 'nem indult el (állapot: ' + allapot + ')'; };

        youtubeBetolt(function () {
            if (elozetes !== e) { return; }
            try {
                lejatszo = new window.YT.Player(uj('div', '', reszek.video), {
                    width: '100%', height: '100%', videoId: id,
                    playerVars: {
                        autoplay: 1, mute: e.nemitva ? 1 : 0, controls: 0, disablekb: 1, fs: 0,
                        iv_load_policy: 3, playsinline: 1, rel: 0, origin: window.location.origin
                    },
                    events: {
                        onReady: function () {
                            if (elozetes !== e) { return; }
                            allapot = 'kész';
                            var k = lejatszo.getIframe && lejatszo.getIframe();
                            if (k) { k.setAttribute('tabindex', '-1'); }
                            e.hang(!e.nemitva);
                            hiv('playVideo');
                            // Ha a TV hanggal nem engedi elindulni, némítva megy tovább
                            if (!e.nemitva) {
                                setTimeout(function () {
                                    if (elozetes === e && !e.megy && allapot !== 3) { nemitvaIndit(); }
                                }, 4000);
                            }
                        },
                        onStateChange: function (v) {
                            if (elozetes !== e) { return; }
                            allapot = v.data;
                            if (v.data === 1) { elozetesMegy(e); }
                            if (v.data === 0) { elozetesVege(e); }
                            if (v.data === 2 && !e.nemitva) { nemitvaIndit(); }
                        },
                        onError: function (v) {
                            if (elozetes !== e) { return; }
                            if (v.data === 100 || v.data === 101 || v.data === 150) {
                                tiltottLett(id);
                                e.tiltva = (e.tiltva || 0) + 1;
                                e.hiba = 'a tulajdonosa nem engedi itt lejátszani (' + v.data + ', ' + e.tiltva + ' db)';
                            } else {
                                e.hiba = 'YouTube-hiba ' + v.data;
                            }
                            e.allj();
                            youtubeElozetes(e); // jöhet a film következő előzetese
                        }
                    }
                });
            } catch (x) {
                elozetesHiba(e, 'YouTube: ' + x.message);
            }
        }, function (ok) { elozetesHiba(e, ok); });
    }

    function elozetesMegy(e) {
        if (elozetes !== e || e.megy) { return; }
        e.megy = true;
        e.kezdet = Date.now();
        elozetesHibak = 0;
        reszek.uzenet.textContent = '';
        reszek.video.classList.add('latszik');
        el.classList.add('elozetes-megy');
        hangIkon();
    }

    function elozetesVege(e) {
        if (elozetes !== e || !e.megy) { return; }
        e.film.nincsElozetes = true; // ebben a körben ne induljon újra
        if (lista.length > 1 && Date.now() - utolsoGomb > SZUNET_GOMBNYOMAS_UTAN_MP * 1000) { lep(1); } else { elozetesLeall(); }
    }

    // Öt egymás utáni hiba után a TV nyilván nem bírja: marad az állókép
    function elozetesHiba(e, ok, filmHibaja) {
        if (elozetes !== e) { return; }
        e.film.nincsElozetes = true;
        if (!filmHibaja) { elozetesHibak++; }
        elozetesLeall();
        console.warn('TV-sáv előzetes: ' + ok);
        if (elozetesHibak >= 5) { ELOZETES = false; }
        if (ELOZETES_UZENET) { reszek.uzenet.textContent = 'Előzetes: ' + ok; }
        // Ha csak ennél a filmnél nem ment, pár másodperc múlva jöhet a következő
        if (e.tiltva && lista.length > 1) { utolsoValtas = Date.now() - (VALTAS_MP - 4) * 1000; }
    }

    function elozetesLeall() {
        var e = elozetes;
        if (!e) { return; }
        elozetes = null;
        if (e.allj) { e.allj(); }
        reszek.video.textContent = '';
        reszek.video.classList.remove('latszik');
        if (document.activeElement === reszek.hang) { reszek.lejatszas.focus(); }
        el.classList.remove('elozetes-megy');
    }

    function hangIkon() {
        var szol = hangos && !(elozetes && elozetes.nemitva);
        reszek.hang.firstChild.className = 'material-icons ' + (szol ? 'volume_up' : 'volume_off');
    }

    function hangValt() {
        if (!(hangos && elozetes && elozetes.nemitva)) {
            hangos = !hangos;
            try { window.localStorage.setItem('tvsav-hang', hangos ? 'be' : 'ki'); } catch (x) { /* nem baj */ }
        }
        if (elozetes && elozetes.megy) {
            elozetes.nemitva = !hangos;
            elozetes.hang(hangos);
        }
        hangIkon();
    }

    // Gombnyomás után a böngésző már engedi a hangot: ha csak emiatt néma, visszakapcsoljuk
    function hangGombnyomasra() {
        var e = elozetes;
        if (e && e.megy && e.nemitva && hangos && !e.probalta) {
            e.probalta = true;
            e.nemitva = false;
            setTimeout(function () { if (elozetes === e && !e.nemitva) { e.hang(true); hangIkon(); } }, 50);
        }
    }

    function kartyanAll() { return !!szulo(document.activeElement, 'card'); }

    // Igazat ad, ha épp előzetes megy vagy tölt, ilyenkor nem váltunk filmet
    function elozetesFigyel(most, latszik) {
        // Ha a sorok között lépkedsz, a TV minden erejét a léptetés kapja
        if (!latszik || kartyanAll()) { elozetesLeall(); return false; }
        var e = elozetes;
        if (e) {
            if (!e.megy && most - e.kezdet > 40000) { elozetesHiba(e, e.reszlet ? e.reszlet() : 'nem indult el'); return false; }
            if (e.megy && most - e.kezdet > ELOZETES_LEGFELJEBB_MP * 1000) { elozetesVege(e); }
            return true;
        }
        var f = lista[index];
        if (!ELOZETES || !f || f.nincsElozetes || most - utolsoValtas <= ELOZETES_KESLELTETES_MP * 1000 ||
            most - utolsoGomb <= ELOZETES_NYUGALOM_MP * 1000) { return false; }
        if (!vanElozetes(f)) {
            f.nincsElozetes = true;
            if (ELOZETES_UZENET) { reszek.uzenet.textContent = 'Előzetes: ehhez a filmhez nincs megadva'; }
            return false;
        }
        elozetesIndit(f);
        return true;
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

    // ---- Részletes oldal: a leírás helye és az adatsorok léptetése ----
    function lathatoAdatlap() {
        var mind = document.querySelectorAll('#itemDetailPage');
        for (var i = 0; i < mind.length; i++) {
            if (mind[i].getClientRects().length) { return mind[i]; }
        }
        return null;
    }

    function adatlapFigyel() {
        var lap = /^#\/details/.test(window.location.hash) ? lathatoAdatlap() : null;
        if (!lap) { return; }

        // A leírás mindig a poszter alatt kezdődjön (sorozatnál nincs, ami lejjebb tolja)
        var poszter = lap.querySelector('.detailImageContainer.hide-mobile .cardImageContainer');
        var leiras = lap.querySelector('.detailSectionContent');
        if (poszter && leiras) {
            var pd = poszter.getBoundingClientRect(), ld = leiras.getBoundingClientRect();
            if (pd.height && ld.width) {
                var margo = parseFloat(window.getComputedStyle(leiras).marginTop) || 0;
                var kell = Math.max(0, Math.round(pd.bottom + window.innerWidth * 0.004 - (ld.top - margo)));
                if (Math.abs(kell - margo) > 2) { leiras.style.setProperty('margin-top', kell + 'px', 'important'); }
            }
        }

        // Rendező, stúdiók, műfajok: az egész sor egy megálló, OK-ra lehet belépni.
        // A "focusable" osztályt a Jellyfin léptetője is ismeri: kívülről a sorra áll, nem a linkekre.
        var sorok = lap.querySelectorAll('.itemDetailsGroup .detailsGroupItem');
        for (var i = 0; i < sorok.length; i++) {
            if (!sorok[i].classList.contains('focusable') && sorok[i].querySelector('a')) {
                sorok[i].classList.add('focusable');
                sorok[i].setAttribute('tabindex', '0');
            }
        }
    }

    function adatlapHamarosan() {
        [60, 250, 600, 1500].forEach(function (ms) { setTimeout(function () { if (tvNezet()) { adatlapFigyel(); } }, ms); });
    }

    function szulo(e, osztaly) {
        while (e && e.classList) {
            if (e.classList.contains(osztaly)) { return e; }
            e = e.parentNode;
        }
        return null;
    }

    var utolsoOk = 0;

    // Igazat ad, ha a gombnyomást itt elintéztük
    function sorGomb(kod, ismetles) {
        var aktiv = document.activeElement, sor = szulo(aktiv, 'detailsGroupItem');
        if (!sor || !sor.classList.contains('focusable')) { return false; }
        var linkek = sor.querySelectorAll('a');
        if (kod === 13) {
            // Nyomva tartott OK ne nyissa meg rögtön az első linket
            var gyors = Date.now() - utolsoOk < 300;
            utolsoOk = Date.now();
            if (ismetles || gyors) { return true; }
            if (aktiv !== sor) { return false; }
            if (linkek.length === 1) { linkek[0].click(); } else if (linkek.length) { linkek[0].focus(); }
            return true;
        }
        if (aktiv === sor) { return kod === 37 || kod === 39; }
        if (kod === 37 || kod === 39) {
            var cel = linkek[Array.prototype.indexOf.call(linkek, aktiv) + (kod === 39 ? 1 : -1)];
            if (cel) { cel.focus(); }
            return true;
        }
        // Vissza gomb (LG 461, Samsung 10009, Esc, Backspace): kilép a sorból, nem az oldalról
        if (kod === 461 || kod === 10009 || kod === 27 || kod === 8) { sor.focus(); return true; }
        return false;
    }

    // Rács széle: balra/jobbra ne ugorjon ki a rácsból
    function racsSzele(kod) {
        if (kod !== 37 && kod !== 39) { return false; }
        var kartya = szulo(document.activeElement, 'card');
        var racs = kartya && szulo(kartya, 'itemsContainer');
        if (!racs || !racs.classList.contains('vertical-wrap')) { return false; }
        var szomszed = kod === 39 ? kartya.nextElementSibling : kartya.previousElementSibling;
        if (!szomszed || !szomszed.classList.contains('card')) { return true; }
        return Math.abs(szomszed.offsetTop - kartya.offsetTop) > kartya.offsetHeight / 2;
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

    // A képek elmosott előnézetét TV-n nem érdemes kiszámolni. Ha a Megjelenítésben te állítottad be, úgy marad.
    var elonezetKi = '';
    function elonezetFigyel(uid) {
        if (!uid || elonezetKi === uid) { return; }
        elonezetKi = uid;
        try {
            if (window.localStorage.getItem(uid + '-blurhash') === null) { window.localStorage.setItem(uid + '-blurhash', 'false'); }
        } catch (e) { /* nélküle is megy */ }
    }

    // ---- Életciklus: másodpercenként egy olcsó ellenőrzés ----
    function figyel() {
        if (!tvNezet() || document.hidden) { elozetesLeall(); return; }
        elonezetFigyel(felhasznalo());
        hatterFigyel();
        hivatkozoEngedes();
        nevFigyel();
        fulekFigyel();
        adatlapFigyel();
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
        if (elozetes && !(document.activeElement === reszek.hang && e.keyCode === 13)) { hangGombnyomasra(); }
        if (tvNezet() && (sorGomb(e.keyCode, e.repeat) || racsSzele(e.keyCode))) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        var irany = e.keyCode === 37 ? -1 : e.keyCode === 39 ? 1 : 0;
        if (!irany || !el || !el.contains(document.activeElement)) { return; }
        var gombok = Array.prototype.filter.call(el.querySelectorAll('.tvsav-gomb'), function (b) { return b.offsetWidth > 0; });
        var hol = gombok.indexOf(document.activeElement);
        e.preventDefault();
        e.stopImmediatePropagation();
        if (hol > -1 && gombok[hol + irany]) { gombok[hol + irany].focus(); }
    }, true);
    document.addEventListener('viewbeforehide', elozetesLeall);
    document.addEventListener('viewshow', adatlapHamarosan);
    window.addEventListener('hashchange', function () { if (tvNezet()) { hatterFigyel(); } });
    document.addEventListener('visibilitychange', function () { if (document.hidden) { elozetesLeall(); } });
    document.addEventListener('viewshow', function () { setTimeout(figyel, 50); });
    // Csak az a sor kap saját grafikus réteget, amelyikben épp lépkedsz
    var aktivSor = null;
    document.addEventListener('focusin', function (e) {
        if (!tvNezet()) { return; }
        var sor = szulo(e.target, 'scrollSlider');
        if (sor === aktivSor) { return; }
        if (aktivSor) { aktivSor.classList.remove('tvsav-aktiv'); }
        if (sor) { sor.classList.add('tvsav-aktiv'); }
        aktivSor = sor;
    }, true);
    // Ha a sávra lépsz vissza, az oldal teteje látszódjon
    document.addEventListener('focusin', function (e) {
        if (el && el.contains(e.target)) { setTimeout(function () { window.scrollTo(0, 0); }, 0); }
        // Előbb kerüljön a kijelölés a képernyőre, a lejátszó bezárása ráér utána
        if (elozetes && kartyanAll()) { setTimeout(function () { if (kartyanAll()) { elozetesLeall(); } }, 120); }
    });
    setInterval(figyel, 1000);

    // ---- Indítófüggöny: a félkész, átrendeződő képernyő helyett a szerver neve látszik ----
    function tvEszkoz() {
        if (tvNezet()) { return true; }
        try {
            var mentett = window.localStorage.getItem('layout');
            if (mentett) { return mentett === 'tv'; }
        } catch (e) { /* marad a böngésző neve */ }
        return /web0s|webos|netcast|tizen|smart-?tv/i.test(window.navigator.userAgent);
    }

    function mentettNev() {
        try { return JSON.parse(window.localStorage.getItem('jellyfin_credentials')).Servers[0].Name || ''; } catch (e) { return ''; }
    }

    function temaKesz() {
        var st = window.getComputedStyle(document.documentElement);
        if (!st.getPropertyValue('--tvsav-kesz') || !st.getPropertyValue('--rounding-circle')) { return false; }
        var b = document.fonts;
        return !b || (b.status === 'loaded' && b.check('24px "Material Icons"'));
    }

    function oldalKesz() {
        if (!felhasznalo() || !/^#\/home/.test(window.location.hash)) {
            // Belépés vagy más oldal: elég, ha a Jellyfin már kirajzolta
            var lapok = document.querySelectorAll('.page:not(.hide)');
            for (var i = 0; i < lapok.length; i++) {
                if (lapok[i].getClientRects().length && !/^#?\/?$/.test(window.location.hash)) { return true; }
            }
            return false;
        }
        var hely = szekciok();
        if (!hely || !hely.querySelector('.card') || !szerverNev || !konyvtarak) { return false; }
        if (konyvtarak.length && !document.querySelector('.skinHeader .tvsav-ful')) { return false; }
        if (listaFelhasznalo !== felhasznalo()) { return false; }
        return !lista.length || !!(el && el.parentNode && el.querySelector('.tvsav-kep.latszik'));
    }

    function fuggony() {
        var f = document.createElement('div'), kezdet = Date.now(), keszOta = 0;
        f.id = 'tvsav-fuggony';
        // A stílusa itt van, mert a CSS-fájl előtt kell megjelennie
        f.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;background:#142038;color:#FF6B66;' +
            'display:-webkit-flex;display:flex;-webkit-align-items:center;align-items:center;-webkit-justify-content:center;justify-content:center;' +
            'font:bold 4vw Arial,Helvetica,sans-serif;opacity:1;transition:opacity 0.35s linear';
        f.textContent = mentettNev();
        document.body.appendChild(f);

        var ora = setInterval(function () {
            var most = Date.now();
            if (tvNezet()) { figyel(); }
            if (szerverNev && f.textContent !== szerverNev) { f.textContent = szerverNev; }
            var kesz = false;
            try { kesz = temaKesz() && oldalKesz(); } catch (e) { /* majd a következő körben */ }
            if (!kesz) { keszOta = 0; } else if (!keszOta) { keszOta = most; }
            // Fél másodpercig már semmi ne változzon, a fókusz is a helyére kerüljön
            if ((keszOta && most - keszOta > 600) || most - kezdet > INDITO_LEGFELJEBB_MP * 1000) {
                clearInterval(ora);
                f.style.opacity = '0';
                setTimeout(function () { if (f.parentNode) { f.parentNode.removeChild(f); } }, 450);
            }
        }, 150);
    }

    if (INDITO_FUGGONY && tvEszkoz()) { fuggony(); }
})();

/*
 * Media Bar gépen és telefonon: közös alapbeállítások és megbízhatóbb előzetesek.
 * TV-nézetben nem fut. Aki a fogaskeréknél mást állít be, annak a sajátja marad.
 */
(function () {
    'use strict';
    if (window.__mediaBarAlap) { return; }
    window.__mediaBarAlap = true;

    // ---- Alapbeállítások (ugyanaz, mint a Slideshow panelen) ----
    var ALAP = {
        layout: 'classic',                          // classic | marquee | plate
        maxMovies: 25, maxSeries: 25,               // Even mix: fele film, fele sorozat
        libraries: ['Filmek', 'Sorozatok'],
        shuffleInterval: 5000,                      // Slide duration, ezredmásodperc
        slideAnimationEnabled: true,                // Motion effects
        syncPageBackdrop: false,
        pauseOnHover: true,
        enableTrailers: true,
        allowTrailersOnTouch: true,                 // Trailers on phones
        trailerVolume: 75,
        trailerCaptions: false,
        trailerLibraries: ['Filmek', 'Sorozatok'],
        rememberOrderForSession: true,              // Resume where I left off
        respectDataSaver: false                     // true: adattakarékos módban nincs előzetes
    };
    // Ha ezt megemeled, minden eszközön egyszer felülírja a korábban mentett beállításokat
    var ALAP_VERZIO = 2;
    var TAR = 'mediabar.config', TAR_ALAP = 'mediabar.alap', TAR_TILTOTT = 'tvsav-tiltott';
    var LEGFELJEBB_VAR_MS = 8000;                   // ennyit várunk, hogy egy előzetes elinduljon

    function olvas(kulcs) {
        try { return JSON.parse(window.localStorage.getItem(kulcs)); } catch (e) { return null; }
    }
    function ir(kulcs, ertek) {
        try { window.localStorage.setItem(kulcs, JSON.stringify(ertek)); } catch (e) { /* nem baj */ }
    }
    function azonos(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

    function tv() {
        try { if (window.localStorage.getItem('layout') === 'tv') { return true; } } catch (e) { /* marad az osztály */ }
        return document.documentElement.classList.contains('layout-tv');
    }

    function alapok(sp) {
        var S = sp.STATE.slideshow, mentett = olvas(TAR) || {}, elozo = olvas(TAR_ALAP) || {}, uj = {}, van = false;
        var felulir = (elozo.verzio || 1) < ALAP_VERZIO, tarolt = { verzio: ALAP_VERZIO };
        for (var k in ALAP) {
            // Csak azt állítjuk, amit a felhasználó még nem írt át
            tarolt[k] = ALAP[k];
            if (felulir || !(k in mentett) || (k in elozo && azonos(mentett[k], elozo[k]))) {
                if (!azonos(mentett[k], ALAP[k])) { uj[k] = ALAP[k]; van = true; }
            }
        }
        ir(TAR_ALAP, tarolt);
        if (!van) { return; }
        for (var m in uj) { mentett[m] = uj[m]; }
        if (!mentett.__v) { mentett.__v = 1; }
        ir(TAR, mentett);
        if (!S.hasInitialized) { sp.applyConfig(uj, { label: 'alap' }); return; }
        // Már épül a sáv: megvárjuk, és egyszer újrarajzoltatjuk
        var ora = setInterval(function () {
            if (S.isBootstrapping) { return; }
            clearInterval(ora);
            sp.setConfig(uj);
        }, 100);
    }

    function elozetesek(sp) {
        var S = sp.STATE.slideshow, M = sp.SlideshowManager, C = sp.SlideCreator;
        var valaszt = C.selectTrailerVideoId, indit = M.startTrailer, hiba = M.onPlayerError;
        var kiprobalt = {}, elindult = null, varas = 0;
        var tiltott = olvas(TAR_TILTOTT);
        if (!Array.isArray(tiltott)) { tiltott = []; }

        if (sp.CONFIG.trailerPlaybackWatchdogMs < LEGFELJEBB_VAR_MS) { sp.CONFIG.trailerPlaybackWatchdogMs = LEGFELJEBB_VAR_MS; }

        function szurt(lista, nemKell) {
            return (Array.isArray(lista) ? lista : []).filter(function (t) {
                var m = /(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})/.exec((t && t.Url) || '');
                return m && tiltott.indexOf(m[1]) < 0 && nemKell.indexOf(m[1]) < 0;
            });
        }
        function mostani(itemId) { return S.itemIds[S.currentSlideIndex] === itemId; }

        // A tudottan letiltott előzetest már ki sem választja
        C.selectTrailerVideoId = function (lista) { return valaszt.call(C, szurt(lista, [])); };

        M.startTrailer = function (index, itemId, folytat) {
            var p = S.players[itemId];
            if (!S.slideVideoIds[itemId]) { folytat(); return; } // közben kiderült, hogy egyik sem játszható
            if (S.currentSlideIndex === index && !S.isPaused && S.slideVideoIds[itemId] &&
                !(p && typeof p.playVideo === 'function') && varas * 300 < LEGFELJEBB_VAR_MS) {
                // A YouTube lejátszója még töltődik: a dia megvárja
                varas++;
                if (S.slideInterval) { S.slideInterval.stop(); }
                S.trailerStartTimer = setTimeout(function () { M.startTrailer(index, itemId, folytat); }, 300);
                return;
            }
            varas = 0;
            elindult = itemId;
            S.trailerWatchdog = null;
            indit.call(M, index, itemId, folytat);
            // Amíg indul, ne lapozzon tovább; ha nem indul el, az őridő folytatja a váltást
            if (S.trailerWatchdog && !S.isVideoPlaying && S.slideInterval) { S.slideInterval.stop(); }
        };

        function kovetkezo(itemId, kod) {
            var film = S.loadedItems[itemId], p = S.players[itemId], volt = kiprobalt[itemId] || (kiprobalt[itemId] = []);
            var id = S.slideVideoIds[itemId];
            if (id && volt.indexOf(id) < 0) { volt.push(id); }
            if (id && (kod === 100 || kod === 101 || kod === 150) && tiltott.indexOf(id) < 0) {
                tiltott.push(id);
                tiltott = tiltott.slice(-300);
                ir(TAR_TILTOTT, tiltott);
            }
            var uj = film && valaszt.call(C, szurt(film.RemoteTrailers, volt));
            if (!uj || !p || p.isLocal || typeof p.loadVideoById !== 'function') { return false; }
            S.slideVideoIds[itemId] = uj;
            if (!mostani(itemId) || elindult !== itemId) { p.cueVideoById(uj); return true; }
            if (S.slideInterval) { S.slideInterval.stop(); }
            if (S.isMuted) { p.mute(); } else { p.unMute(); p.setVolume(sp.CONFIG.trailerVolume); }
            p.loadVideoById(uj);
            clearTimeout(S.trailerWatchdog);
            S.trailerWatchdog = setTimeout(function () {
                if (mostani(itemId) && !S.isVideoPlaying) { M.resumeAfterTrailer(itemId); }
            }, LEGFELJEBB_VAR_MS);
            return true;
        }

        M.onPlayerError = function (e, itemId, kontener) {
            // Egy már lecserélt lejátszó késve érkező hibája nem számít
            if (e && e.target && e.target !== S.players[itemId]) { return; }
            if (kovetkezo(itemId, e && e.data)) { return; }
            hiba.call(M, e, itemId, kontener);
        };

        // Ami még a javítás betöltése előtt bukott el
        Object.keys(S.players).forEach(function (itemId) {
            var film = S.loadedItems[itemId];
            if (S.slideVideoIds[itemId] !== null || !film) { return; }
            S.slideVideoIds[itemId] = valaszt.call(C, film.RemoteTrailers);
            if (mostani(itemId)) { elindult = itemId; }
            if (!kovetkezo(itemId, 150)) { S.slideVideoIds[itemId] = null; }
        });
    }

    // A Media Bar 6.1.3-ban nem indul el az automatikus lapozás (a 6.1.4-ben már igen, ott ez nem fut)
    function Idozito(hivas, koz) {
        this.callback = hivas; this.interval = koz; this.remaining = koz;
        this.timerId = null; this.resumeId = null; this.startedAt = null;
    }
    Idozito.prototype = {
        torol: function () { clearInterval(this.timerId); clearTimeout(this.resumeId); this.timerId = this.resumeId = null; },
        stop: function () { this.torol(); this.remaining = this.interval; this.startedAt = null; return this; },
        start: function () {
            if (this.timerId || this.resumeId) { return this; }
            this.startedAt = Date.now(); this.remaining = this.interval;
            this.timerId = setInterval(this.callback, this.interval);
            return this;
        },
        pause: function () {
            if (!this.timerId && !this.resumeId) { return this; }
            var eltelt = Date.now() - this.startedAt;
            this.torol();
            this.remaining = Math.max(0, this.interval - (eltelt % this.interval));
            return this;
        },
        resume: function () {
            var t = this;
            if (t.timerId || t.resumeId) { return t; }
            if (t.remaining >= t.interval) { return t.start(); }
            t.startedAt = Date.now() - (t.interval - t.remaining);
            t.resumeId = setTimeout(function () { t.resumeId = null; t.start(); t.callback(); }, t.remaining);
            return t;
        },
        restart: function () { return this.stop().start(); }
    };

    function lapozas(sp) {
        var S = sp.STATE.slideshow, M = sp.SlideshowManager;
        if (M.ensureSlideTimer) { return; }
        setInterval(function () {
            if (S.slideInterval || !S.hasInitialized || S.isBootstrapping || S.itemIds.length < 2) { return; }
            S.slideInterval = new Idozito(function () {
                if (!S.isPaused && !S.isVideoPlaying && sp.VisibilityObserver.wasVisible) { M.nextSlide(); }
            }, sp.CONFIG.shuffleInterval);
            if (!S.isPaused && !S.isVideoPlaying && !S.hoverHeld && !document.hidden && sp.VisibilityObserver.wasVisible) { S.slideInterval.start(); }
        }, 500);
    }

    var proba = 0, ora = setInterval(function () {
        var sp = window.slideshowPure;
        if (tv() || ++proba > 300) { clearInterval(ora); return; }
        if (!sp || !sp.STATE || !sp.SlideshowManager || !sp.SlideCreator) { return; }
        clearInterval(ora);
        try { elozetesek(sp); } catch (e) { console.warn('Media Bar előzetesek:', e); }
        try { lapozas(sp); } catch (e3) { console.warn('Media Bar lapozás:', e3); }
        try { alapok(sp); } catch (e2) { console.warn('Media Bar alapbeállítások:', e2); }
    }, 50);
})();

/* A főoldal saját sorai külön fájlban vannak, ugyanabból a mappából töltjük be */
(function () {
    'use strict';
    var en = document.currentScript;
    if (window.__zsFooldalKer || !en || !/tv-sav\.js/.test(en.src)) { return; }
    window.__zsFooldalKer = true;
    var s = document.createElement('script');
    s.src = en.src.replace(/tv-sav\.js/, 'fooldal.js');
    s.async = true;
    document.head.appendChild(s);
})();
