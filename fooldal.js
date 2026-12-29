/*
 * Jellyfin főoldal - saját sorok minden eszközre: gyűjtemények, műfajok, ajánlás
 * a látottak alapján, top 10, rövid filmek, évtizedek, stúdiók. A tv-sav.js tölti be.
 * Szándékosan ES5: a TV régi böngészőmotorján is el kell indulnia.
 */
(function () {
    'use strict';
    if (window.__zsFooldal) { return; }
    window.__zsFooldal = true;

    // ---- Beállítások ----
    // A sorok sorrendje; amit nem kérsz, azt vedd ki a listából
    var SOROK = ['gyujtemenyek', 'mufajok', 'mertlattad', 'legjobbak', 'mufajsor1', 'rovidek',
        'mufajsor2', 'evtizedek', 'ujra', 'mufajsor3', 'studiok'];
    var ELE = ['Űr'];                 // ezeknek a könyvtáraknak a sora elé kerül minden
    var KIHAGYOTT = ['Űr'];           // ezeknek a tartalma nem szerepel a sorokban
    var LEGALABB = 4;                 // ennél kevesebb címmel nem jelenik meg egy sor
    var ROVID_PERC = 100;             // eddig számít rövidnek egy film
    var UJRA_PONT = 7;                // ennyi pont felett ajánlja újranézésre
    var LEGFELJEBB = 20;              // ennyi kártya egy sorban
    var FRISSITES_PERC = 5;           // ennyi idő után kéri le újra az adatokat
    var TV_FRISSITES_PERC = 30;       // ugyanez TV-n, mert ott drágább (lejátszás után mindig frissít)
    var TV_ELORE = 2;                 // TV-n ennyi sorral előre épít, a többit csak ha odaérsz

    var SZINEK_SZAMA = 6;             // a csempék színei a fooldal.css elején vannak (zsf-szin0 … zsf-szin5)
    var adat = null, adatIdeje = 0, adatKi = '', kero = null;
    var valasztott = {};              // melyik sorban mi van kinyitva, pl. { mufajok: azonosító }

    function api() { return window.ApiClient; }
    function ki() { try { return api().getCurrentUserId() || ''; } catch (e) { return ''; } }
    function tv() { return document.documentElement.classList.contains('layout-tv'); }
    function esc(s) {
        return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function lekeres(ut, p) { return api().getJSON(api().getUrl(ut, p)); }
    function tomb(v) { return (v && v.Items) || []; }

    // ---- Adatok: könyvtáranként egy kérés, a sorokat ebből számoljuk ----
    function betolt() {
        var u = ki();
        if (adat && adatKi === u && Date.now() - adatIdeje < (tv() ? TV_FRISSITES_PERC : FRISSITES_PERC) * 60000) { return Promise.resolve(adat); }
        if (kero && adatKi === u) { return kero; }
        adatKi = u;
        kero = lekeres('Users/' + u + '/Views').then(function (v) {
            var nezetek = tomb(v).filter(function (n) {
                return (n.CollectionType === 'movies' || n.CollectionType === 'tvshows') && KIHAGYOTT.indexOf(n.Name) < 0;
            });
            if (!nezetek.length) { return { cimek: [], gyujt: [], studioKep: {} }; }
            var keresek = nezetek.map(function (n) {
                return lekeres('Users/' + u + '/Items', {
                    ParentId: n.Id, Recursive: true, IncludeItemTypes: n.CollectionType === 'movies' ? 'Movie' : 'Series',
                    Fields: 'Genres,Studios,PrimaryImageAspectRatio', ImageTypeLimit: 1,
                    EnableImageTypes: 'Primary,Backdrop,Thumb', EnableTotalRecordCount: false, Limit: 1000
                });
            });
            // Ezek nélkül is megy a többi sor
            keresek.push(lekeres('Users/' + u + '/Items', {
                Recursive: true, IncludeItemTypes: 'BoxSet', SortBy: 'SortName', Fields: 'ChildCount,RecursiveItemCount',
                ImageTypeLimit: 1, EnableImageTypes: 'Primary,Backdrop', Limit: 60
            }).catch(function () { return null; }));
            keresek.push(lekeres('Studios', {
                UserId: u, IncludeItemTypes: 'Movie,Series', Recursive: true, EnableImageTypes: 'Thumb,Primary', Limit: 1000
            }).catch(function () { return null; }));
            return Promise.all(keresek).then(function (r) {
                var st = {}, gy = tomb(r[r.length - 2]), cimek = [], volt = {};
                tomb(r[r.length - 1]).forEach(function (s) { st[s.Id] = s; });
                r.slice(0, -2).forEach(function (x) {
                    tomb(x).forEach(function (c) { if (!volt[c.Id]) { volt[c.Id] = 1; cimek.push(c); } });
                });
                var a = { cimek: cimek, gyujt: gy, studioKep: st }, minta = mintaFilm(cimek);
                if (!minta) { return a; }
                return lekeres('Items/' + minta.Id + '/Similar', { UserId: u, Limit: 40 }).then(function (h) {
                    a.minta = minta;
                    a.hasonlo = tomb(h).map(function (x) { return x.Id; });
                    return a;
                }, function () { return a; });
            });
        }).then(function (a) {
            adat = a; adatIdeje = Date.now(); kero = null;
            return a;
        }, function (e) { kero = null; throw e; });
        return kero;
    }

    // ---- Segédek ----
    // A három legutóbb megnézett cím közül a napi
    function mintaFilm(cimek) {
        var l = cimek.filter(function (c) { return nezett(c) && c.UserData.LastPlayedDate; }).sort(function (a, b) {
            return a.UserData.LastPlayedDate < b.UserData.LastPlayedDate ? 1 : -1;
        }).slice(0, 3);
        return napiKever(l)[0] || null;
    }
    function evtizedNev(e) {
        return (e < 2000 ? String(e).slice(2) : e) + ([20, 30, 60, 80].indexOf(e % 100) < 0 ? '-es' : '-as') + ' évek';
    }
    // A jövőbeli évszám hibás adat (például a Blade Runner 2099 címéből), azt nem számoljuk
    function evtized(c) {
        var ev = c.ProductionYear;
        if (ev > new Date().getFullYear() + 2) { ev = c.PremiereDate ? parseInt(c.PremiereDate, 10) : 0; }
        return ev && ev <= new Date().getFullYear() + 2 ? Math.floor(ev / 10) * 10 : 0;
    }
    function kep(id, tipus, tag, szel) {
        return api().getUrl('Items/' + id + '/Images/' + tipus, { fillWidth: szel, quality: 90, tag: tag });
    }
    function hatterKep(c, szel) {
        if (c.BackdropImageTags && c.BackdropImageTags.length) { return kep(c.Id, 'Backdrop/0', c.BackdropImageTags[0], szel); }
        if (c.ImageTags && c.ImageTags.Thumb) { return kep(c.Id, 'Thumb', c.ImageTags.Thumb, szel); }
        return '';
    }
    function nezett(c) { return !!(c.UserData && c.UserData.Played); }

    // Egész nap ugyanaz a sorrend, másnap más
    function napiKever(lista) {
        var mag = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000) % 100000 + 7, l = lista.slice();
        for (var i = l.length - 1; i > 0; i--) {
            mag = (mag * 9301 + 49297) % 233280;
            var j = Math.floor(mag / 233280 * (i + 1)), t = l[i];
            l[i] = l[j]; l[j] = t;
        }
        return l;
    }

    function csoportok(cimek, mezo) {
        var m = {}, l = [];
        cimek.forEach(function (c) {
            (c[mezo] || []).forEach(function (g) {
                if (!g.Id || !g.Name) { return; }
                if (!m[g.Id]) { m[g.Id] = { Id: g.Id, Name: g.Name, cimek: [] }; l.push(m[g.Id]); }
                if (m[g.Id].cimek.indexOf(c) < 0) { m[g.Id].cimek.push(c); }
            });
        });
        return l.sort(function (a, b) { return b.cimek.length - a.cimek.length || (a.Name < b.Name ? -1 : 1); });
    }

    // ---- Kártyák: a Jellyfin kártyaszerkezete, így a kijelölés és a léptetés is a megszokott ----
    function kartya(o) {
        var sid = api().serverId(), t = tv();
        var nev = 'class="card show-focus itemAction zsf-kartya ' + o.osztaly + '" data-action="' + (o.muvelet || 'link') + '" data-id="' + esc(o.id) +
            '" data-serverid="' + esc(sid) + '" data-type="' + o.tipus + '" data-isfolder="true" aria-label="' + esc(o.nev) + '"';
        var ut = o.tipus === 'Genre' ? '#/list?genreId=' + o.id : (o.tipus === 'Studio' ? '#/list?studioId=' + o.id : '#/details?id=' + o.id);
        t = t || o.muvelet === 'none';
        return (t ? '<button type="button" ' + nev + '>' : '<a href="' + ut + '&amp;serverId=' + esc(sid) + '" ' + nev + '>') +
            '<div class="cardBox' + (o.doboz || '') + '"><div class="cardScalable"><div class="zsf-belso">' + o.belso + '</div></div>' + (o.alatta || '') + '</div>' +
            (t ? '</button>' : '</a>');
    }
    function lusta(osztaly, url) {
        return '<div class="' + osztaly + (url ? ' lazy" data-src="' + esc(url) + '"' : '"') + '></div>';
    }

    function csempe(o, i) {
        return kartya({
            osztaly: 'overflowBackdropCard zsf-csempe zsf-szin' + (i % SZINEK_SZAMA) + ' ' + (o.osztaly || ''), id: o.id, tipus: o.tipus, nev: o.nev, muvelet: o.muvelet,
            belso: lusta('zsf-kep', o.kep) +
                '<div class="zsf-arny"></div>' +
                '<div class="zsf-szoveg"><div class="zsf-nev">' + esc(o.nev) + '</div><div class="zsf-al">' + o.db + ' cím</div></div>'
        });
    }
    function mufajKartya(m, i) { return csempe({ id: m.Id, tipus: 'Genre', nev: m.Name, kep: m.kep, db: m.cimek.length }, i); }
    function evtizedKartya(e, i) {
        return csempe({ id: 'e' + e.ev, tipus: 'Evtized', muvelet: 'none', nev: evtizedNev(e.ev), kep: e.kep, db: e.cimek.length, osztaly: 'zsf-evtized' }, i);
    }

    function studioKartya(s) {
        var kepek = s.kepek || {}, url = kepek.Thumb ? kep(s.Id, 'Thumb', kepek.Thumb, 400) : (kepek.Primary ? kep(s.Id, 'Primary', kepek.Primary, 400) : '');
        return kartya({
            osztaly: 'zsf-studio' + (url ? '' : ' zsf-nincskep'), id: s.Id, tipus: 'Studio', nev: s.Name,
            belso: url ? lusta('zsf-kep', url) : '<div class="zsf-szoveg"><div class="zsf-nev">' + esc(s.Name) + '</div></div>',
            alatta: '<div class="cardText cardTextCentered cardText-first">' + (url ? esc(s.Name) : s.cimek.length + ' cím') + '</div>'
        });
    }

    function legjobbKartya(c, i) {
        return kartya({
            osztaly: 'zsf-top' + (i > 8 ? ' zsf-top10' : ''), id: c.Id, tipus: c.Type, nev: (i + 1) + '. ' + c.Name,
            belso: '<div class="zsf-szam">' + (i + 1) + '</div>' +
                lusta('zsf-poszter', c.ImageTags && c.ImageTags.Primary ? kep(c.Id, 'Primary', c.ImageTags.Primary, 300) : ''),
            alatta: '<div class="cardText cardTextCentered cardText-first">' + esc(c.Name) + '</div>' +
                '<div class="cardText cardTextCentered cardText-secondary">★ ' + (Math.round(c.CommunityRating * 10) / 10).toFixed(1).replace('.', ',') + (nezett(c) ? ' · megnézve' : '') + '</div>'
        });
    }

    // ---- A sorok tartalma ----
    // Minden csempe más képet kap, amíg futja
    function kepetValaszt(csop, hasznalt) {
        var jo = napiKever(csop.cimek).filter(function (c) { return hatterKep(c, 1); });
        var c = jo.filter(function (y) { return !hasznalt[y.Id]; })[0] || jo[0];
        if (c) { hasznalt[c.Id] = 1; }
        csop.kep = c ? hatterKep(c, 500) : '';
    }

    // Egy adathalmazból elég egyszer kiszámolni, minden sor ugyanezt használja
    function sorok(a) {
        if (!a.sorok) { a.sorok = sorokSzamol(a); }
        return a.sorok;
    }

    function sorokSzamol(a) {
        var ki = [], cimek = a.cimek, volt = {}, mufajok = csoportok(cimek, 'GenreItems');
        var napiMufajok = napiKever(mufajok.filter(function (x) { return x.cimek.length >= LEGALABB; }));
        function sor(kulcs, cim, elemek, tobbi) {
            if (elemek.length < ((tobbi && tobbi.legalabb) || LEGALABB)) { return; }
            var o = { kulcs: kulcs, cim: cim, elemek: elemek.slice(0, LEGFELJEBB) };
            for (var k in tobbi || {}) { o[k] = tobbi[k]; }
            ki.push(o);
        }
        // Előre, amit még nem láttál, és ami ma még nem szerepelt másik sorban
        function frissElol(l) {
            var r = napiKever(l).map(function (c, i) { return { c: c, r: (volt[c.Id] ? 2 : 0) + (nezett(c) ? 1 : 0), i: i }; })
                .sort(function (p, q) { return p.r - q.r || p.i - q.i; }).map(function (p) { return p.c; }).slice(0, LEGFELJEBB);
            r.forEach(function (c) { volt[c.Id] = 1; });
            return r;
        }
        var film = cimek.filter(function (c) { return c.Type === 'Movie'; });
        var tartalom = {
            gyujtemenyek: function () { sor('gyujtemenyek', 'Gyűjtemények', a.gyujt, { legalabb: 1 }); },
            mufajok: function () {
                var h = {}, m = mufajok.filter(function (x) { return x.cimek.length > 1; }).slice(0, LEGFELJEBB);
                m.forEach(function (x) { kepetValaszt(x, h); });
                sor('mufajok', 'Műfajok', m, { html: mufajKartya, legalabb: 2 });
            },
            mertlattad: function () {
                if (!a.minta) { return; }
                var l = (a.hasonlo || []).map(function (id) { return cimek.filter(function (c) { return c.Id === id; })[0]; })
                    .filter(function (c) { return c && !nezett(c); });
                sor('mertlattad', 'Mert láttad: ' + a.minta.Name, l);
            },
            legjobbak: function () {
                var t = cimek.filter(function (c) { return c.CommunityRating; })
                    .sort(function (x, y) { return y.CommunityRating - x.CommunityRating; }).slice(0, 10);
                sor('legjobbak', 'Top ' + t.length, t, { html: legjobbKartya });
            },
            rovidek: function () {
                sor('rovidek', 'Rövid esti filmek', napiKever(film.filter(function (c) {
                    return !nezett(c) && c.RunTimeTicks && c.RunTimeTicks < ROVID_PERC * 600000000;
                })));
            },
            evtizedek: function () {
                var m = {}, l = [], h = {};
                cimek.forEach(function (c) {
                    var e = evtized(c);
                    if (!e) { return; }
                    if (!m[e]) { m[e] = { ev: e, cimek: [] }; l.push(m[e]); }
                    m[e].cimek.push(c);
                });
                l.sort(function (x, y) { return y.ev - x.ev; });
                l.forEach(function (x) { kepetValaszt(x, h); });
                if (l.length < 2) { return; }
                // Itt egy évtized mindig nyitva indul
                if (!('evtizedek' in valasztott)) { valasztott.evtizedek = 'e' + napiKever(l)[0].ev; }
                sor('evtizedek', 'Évtizedek', l, { html: evtizedKartya, legalabb: 2 });
            },
            ujra: function () {
                sor('ujra', 'Nézd újra', napiKever(film.filter(function (c) { return nezett(c) && c.CommunityRating >= UJRA_PONT; })));
            },
            studiok: function () {
                var st = csoportok(cimek, 'Studios');
                st.forEach(function (x) { x.kepek = (a.studioKep[x.Id] || {}).ImageTags || {}; });
                sor('studiok', 'Stúdiók', st.filter(function (x) { return x.cimek.length > 1 || x.kepek.Thumb || x.kepek.Primary; }), { html: studioKartya, legalabb: 3 });
            }
        };
        SOROK.forEach(function (s) {
            var n = /^mufajsor(\d+)$/.exec(s), x = n && napiMufajok[n[1] - 1];
            if (x) { sor(s, x.Name, frissElol(x.cimek), { link: '#/list?genreId=' + x.Id + '&serverId=' + api().serverId() }); }
            if (tartalom[s]) { tartalom[s](); }
        });
        return ki;
    }

    // ---- Kinyíló sorok: egy kártyára kattintva alatta jönnek a címei ----
    var NYITHATO = {
        gyujtemenyek: function (a, id) {
            var g = a.gyujt.filter(function (x) { return x.Id === id; })[0];
            if (!g) { return null; }
            if (!g.tagok) {
                g.tagok = lekeres('Users/' + ki() + '/Items', {
                    ParentId: id, Fields: 'PrimaryImageAspectRatio', ImageTypeLimit: 1, EnableImageTypes: 'Primary,Backdrop,Thumb',
                    SortBy: 'PremiereDate,ProductionYear,SortName'
                }).then(tomb, function () { g.tagok = null; return []; });
            }
            return { cim: g.Name, elemek: g.tagok, tipus: 'BoxSet' };
        },
        mufajok: function (a, id) { return csoportTartalom(a, 'GenreItems', id, 'Genre'); },
        studiok: function (a, id) { return csoportTartalom(a, 'Studios', id, 'Studio'); },
        evtizedek: function (a, id) {
            var l = a.cimek.filter(function (c) { return 'e' + evtized(c) === id; });
            return l.length ? { cim: evtizedNev(parseInt(id.slice(1), 10)), elemek: napiKever(l) } : null;
        }
    };
    function csoportTartalom(a, mezo, id, tipus) {
        var g = csoportok(a.cimek, mezo).filter(function (x) { return x.Id === id; })[0];
        if (!g) { return null; }
        // Előre, amit még nem láttál
        var l = napiKever(g.cimek);
        return { cim: g.Name, elemek: l.filter(function (c) { return !nezett(c); }).concat(l.filter(nezett)), tipus: tipus };
    }

    function osszesKartya(id, tipus, db) {
        return kartya({
            osztaly: 'overflowPortraitCard zsf-osszes', id: id, tipus: tipus, nev: 'Összes megnyitása', doboz: ' cardBox-bottompadded',
            belso: '<div class="zsf-szoveg"><span class="material-icons arrow_forward" aria-hidden="true"></span><div class="zsf-nev">Összes</div>' +
                '<div class="zsf-al">' + db + ' cím</div></div>'
        });
    }

    // A sor és az alatta lévő együtt férjen a képernyőre, de a kattintott kártya se csússzon ki
    function odagorget(kartyaEl, also) {
        if (also.classList.contains('hide')) { return; }
        var d = Math.min(also.getBoundingClientRect().bottom - window.innerHeight + 24, kartyaEl.getBoundingClientRect().top - 90);
        if (d <= 0) { return; }
        try { window.scrollBy({ top: d, behavior: 'smooth' }); } catch (e) { window.scrollBy(0, d); }
    }

    function nyithatova(sec, s, nativ) {
        var also = document.createElement('div');
        also.className = 'verticalSection hide zsf-sor zsf-alsor';
        also.setAttribute('data-sor', s.kulcs);
        also.innerHTML = '<div class="sectionTitleContainer sectionTitleContainer-cards padded-left"><h2 class="sectionTitle sectionTitle-cards"></h2></div>' + GORGETO;
        sec.parentNode.insertBefore(also, sec.nextSibling);
        var tar = sec.querySelector('.itemsContainer'), alTar = also.querySelector('.itemsContainer'), mutatott = null, kattintott = null;

        function jelol() {
            var k = tar.querySelectorAll('.card');
            for (var i = 0; i < k.length; i++) {
                var v = k[i].getAttribute('data-id') === valasztott[s.kulcs];
                k[i].classList.toggle('zsf-valasztott', v);
            }
            sec.classList.toggle('zsf-nyitva', !!valasztott[s.kulcs]);
        }
        function frissit() { if (alTar.resume) { alTar.resume({ refresh: true }); } }

        tar.afterRefresh = jelol;
        alTar.parentContainer = also;
        alTar.fetchData = function () {
            var id = valasztott[s.kulcs];
            mutatott = null;
            if (!id) { return Promise.resolve([]); }
            return betolt().then(function (a) {
                var t = NYITHATO[s.kulcs](a, id);
                if (!t) { return []; }
                return Promise.resolve(t.elemek).then(function (l) {
                    // Közben mást választott: a friss kérés majd kirajzolja
                    if (valasztott[s.kulcs] !== id) { return []; }
                    also.querySelector('.sectionTitle').textContent = t.cim;
                    mutatott = { id: id, tipus: t.tipus, db: l.length };
                    return t.tipus ? l.slice(0, LEGFELJEBB) : l.slice(0, 60);
                });
            }, function () { return []; });
        };
        alTar.getItemsHtml = function (l) {
            return nativ(l) + (l.length && mutatott && mutatott.tipus ? osszesKartya(mutatott.id, mutatott.tipus, mutatott.db) : '');
        };
        alTar.afterRefresh = function () {
            if (kattintott) { var k = kattintott; kattintott = null; setTimeout(function () { odagorget(k, also); }, 60); }
        };

        sec.addEventListener('click', function (e) {
            var k = e.target.closest('.card'), m = e.target.closest('[data-action]');
            // A kártyán lévő lejátszás, kedvenc és menü gomb a régi módon működik
            if (!k || e.ctrlKey || e.metaKey || (m && m !== k && m.getAttribute('data-action') !== 'link')) { return; }
            e.preventDefault(); e.stopPropagation();
            var id = k.getAttribute('data-id');
            valasztott[s.kulcs] = valasztott[s.kulcs] === id ? null : id;
            kattintott = valasztott[s.kulcs] ? k : null;
            jelol();
            var g = also.querySelector('.emby-scroller');
            if (g && g.scrollToBeginning) { g.scrollToBeginning(); }
            frissit();
        }, true);
        setTimeout(function () { jelol(); frissit(); }, 0);
    }

    // ---- Beillesztés ----
    var GORGETO = '<div is="emby-scroller" class="padded-top-focusscale padded-bottom-focusscale" data-centerfocus="true">' +
        '<div is="emby-itemscontainer" class="itemsContainer scrollSlider focuscontainer-x"></div></div>';

    function lathatoFooldal() {
        var l = document.querySelectorAll('.homeSectionsContainer');
        for (var i = 0; i < l.length; i++) { if (l[i].getClientRects().length) { return l[i]; } }
        return null;
    }

    // A Jellyfin film- vagy sorozatsorának kártyaépítője
    function nativEpito(fo) {
        var l = fo.querySelectorAll('.verticalSection .itemsContainer');
        for (var i = 0; i < l.length; i++) {
            if (typeof l[i].getItemsHtml === 'function' && l[i].querySelector('.overflowPortraitCard')) { return l[i].getItemsHtml; }
        }
        return null;
    }

    function helye(fo) {
        var cimek = fo.querySelectorAll('.sectionTitle');
        for (var i = 0; i < cimek.length; i++) {
            if (cimek[i].closest('.zsf-sorok')) { continue; }
            for (var j = 0; j < ELE.length; j++) {
                var sz = cimek[i].textContent, k = sz.lastIndexOf(ELE[j]);
                if (k > 0 && k + ELE[j].length >= sz.length - 2) { return cimek[i].closest('.verticalSection'); }
            }
        }
        return null;
    }

    function sorEpit(szulo, s) {
        var sec = document.createElement('div');
        sec.className = 'verticalSection hide zsf-sor zsf-' + s.kulcs;
        var cim = '<h2 class="sectionTitle sectionTitle-cards">' + esc(s.cim) + '</h2>';
        sec.innerHTML = '<div class="sectionTitleContainer sectionTitleContainer-cards padded-left' + (s.link && !tv() ? ' zsf-linkes' : '') + '">' +
            (s.link && !tv() ? '<a is="emby-linkbutton" href="' + esc(s.link) + '" class="more button-flat button-flat-mini sectionTitleTextButton">' + cim +
                '<span class="material-icons chevron_right" aria-hidden="true"></span></a>' : cim) + '</div>' +
            GORGETO;
        szulo.appendChild(sec);
        return sec;
    }

    function sorBe(doboz, s, nativ) {
        var sec = sorEpit(doboz, s), tar = sec.querySelector('.itemsContainer');
        tar.parentContainer = sec;
        tar.getItemsHtml = s.html ? function (l) { return l.map(s.html).join(''); } : nativ;
        // Visszatéréskor a Jellyfin újrakéri a sort: ilyenkor a friss adatból számoljuk
        tar.fetchData = function () {
            return betolt().then(function (b) {
                var uj = sorok(b).filter(function (x) { return x.kulcs === s.kulcs; })[0];
                if (uj) { sec.querySelector('.sectionTitle').textContent = uj.cim; }
                return uj ? uj.elemek : [];
            }, function () { return s.elemek; });
        };
        setTimeout(function () { if (tar.resume) { tar.resume({ refresh: true }); } }, 0);
        if (NYITHATO[s.kulcs] && nativ) { nyithatova(sec, s, nativ); }
    }

    // TV-n a sorok egyesével, lépkedés közben készülnek el. Amíg nincs kész mind, az utánuk
    // következő sorok (Űr) rejtve maradnak, így nem ugrik el semmi a kurzor alól.
    function tvSorok(fo, doboz, l, nativ) {
        var kesz = 0, cel = 0, megy = false;
        function epitKovetkezo() {
            megy = false;
            if (!document.documentElement.contains(doboz)) { document.removeEventListener('focusin', lepett); return; }
            if (kesz < l.length && kesz < cel) { sorBe(doboz, l[kesz++], nativ); }
            if (kesz >= l.length) { fo.classList.remove('zsf-epul'); document.removeEventListener('focusin', lepett); return; }
            indit();
        }
        function indit() { if (!megy && kesz < cel) { megy = true; setTimeout(epitKovetkezo, 60); } }
        function lepett(e) {
            var sec = e.target.closest && e.target.closest('.zsf-sor');
            if (!sec || !doboz.contains(sec)) { return; }
            for (var i = 0; i < kesz; i++) {
                if (l[i].kulcs === sec.getAttribute('data-sor') || sec.classList.contains('zsf-' + l[i].kulcs)) { cel = Math.max(cel, i + 1 + TV_ELORE); }
            }
            indit();
        }
        fo.classList.add('zsf-epul');
        document.addEventListener('focusin', lepett);
        cel = TV_ELORE;
        indit();
    }

    function epit(fo) {
        var doboz = document.createElement('div'), u = ki();
        doboz.className = 'zsf-sorok';
        doboz.setAttribute('data-ki', u);
        var elott = helye(fo);
        if (elott) { elott.parentNode.insertBefore(doboz, elott); } else { fo.appendChild(doboz); }

        betolt().then(function (a) {
            if (!doboz.parentNode || ki() !== u) { return; }
            var nativ = nativEpito(fo);
            var l = sorok(a).filter(function (s) { return s.html || nativ; });
            if (!tv()) { l.forEach(function (s) { sorBe(doboz, s, nativ); }); return; }
            tvSorok(fo, doboz, l, nativ);
        }, function (e) {
            console.warn('Főoldal sorai:', e);
            // Egy perc múlva újra próbálja
            setTimeout(function () { if (doboz.parentNode) { doboz.parentNode.removeChild(doboz); } }, 60000);
        });
    }

    setInterval(function () {
        if (!/^#\/home/.test(window.location.hash) || !api() || !ki()) { return; }
        // TV-n előbb a látható rész legyen kész, a lentebbi sorok csak utána jönnek
        if (document.getElementById('tvsav-fuggony')) { return; }
        var fo = lathatoFooldal();
        if (!fo) { return; }
        var van = fo.querySelector('.zsf-sorok');
        if (van) {
            if (van.getAttribute('data-ki') !== ki()) { van.parentNode.removeChild(van); }
            return;
        }
        // Megvárjuk, amíg a Jellyfin legalább egy film- vagy sorozatsora kész
        if (!nativEpito(fo)) { return; }
        epit(fo);
    }, 400);

    // Lejátszás után a megnézett állapot is legyen friss
    window.addEventListener('hashchange', function () {
        if (/^#\/video/.test(window.location.hash)) { adatIdeje = 0; }
    });
})();
