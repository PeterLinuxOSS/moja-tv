'use strict';
// What the viewer can set. Kept on the TV.
(function () {
    var LIST = [
        { id: 'quality', name: 'Kvalita obrazu', values: [['best', 'Najlepšia'], ['auto', 'Podľa internetu']], about: 'Najlepšia drží vždy najostrejší obraz. Ak sa ti často načítava, skús „Podľa internetu“: televízor si obraz zhorší sám, keď linka nestíha.' },
        { id: 'step', name: 'Krok pretáčania', values: [[10, '10 s'], [30, '30 s'], [60, '1 min']], about: 'O koľko sa posunie obraz po jednom stlačení ◀ alebo ▶. Keď tlačidlo podržíš, kroky sa zväčšujú samy.' },
        { id: 'ads', name: 'Reklamy v archíve', values: [[true, 'Vyznačiť'], [false, 'Nevyznačovať']], about: 'Červené pásma na časovej osi a tlačidlo na pretočenie reklamy. Časy si appka prečíta zo spoločného servera. Čo na ňom chýba, nájde televízor podľa zvuku; pri prvých filmoch na to stiahne navyše asi 500 MB, neskôr menej.' },
        { id: 'finder', name: 'Reklamy hľadá', values: [['shared', 'Spoločný server'], ['home', 'Počítač doma'], ['tv', 'Televízor']], about: 'Spoločný server má reklamy populárnych staníc hneď. Čo na ňom chýba, sa nájde doma. Server nevie, čo pozeráš: appka si berie celý deň všetkých staníc naraz.' },
        { id: 'idle', name: 'Vypnúť, keď nikto nepozerá', values: [[0, 'Nikdy'], [2, '2 h'], [4, '4 h'], [8, '8 h']], about: 'Ak tak dlho nestlačíš žiadne tlačidlo, appka sa spýta, či ešte pozeráš. Bez odpovede prehrávanie zastaví.' },
        { id: 'remote', name: 'Home Assistant', values: [[false, 'Vypnutý'], [true, 'Zapnutý']], about: 'Televízor sa dá ovládať z Home Assistanta v domácej sieti: kanál, pauza, reklamy. Zapni to a pridaj v ňom integráciu Moja TV.' },
        { id: 'update', name: 'Automatická aktualizácia', values: [[true, 'Zapnutá'], [false, 'Vypnutá']], about: 'Novú verziu si appka stiahne sama a zapne ju pri ďalšom otvorení. Pri pozeraní ťa nevyruší.' },
        { id: 'log', name: 'Denník na hľadanie chýb', values: [[true, 'Zapnutý'], [false, 'Vypnutý']], about: 'Výpadky, chyby a posledné tlačidlá sa posielajú na počítač doma. Chyby, verzia, typ televízora a IP adresa aj do prehľadu televízorov. Heslo ani e-mail nie.' },
        { id: 'report', name: 'Hlásenie chýb', values: [[true, 'Zapnuté'], [false, 'Vypnuté']], about: 'Raz za deň pošle autorovi verziu, typ televízora a IP adresu. Pri chybe aj chybu, názov stanice a posledné tlačidlá. E-mail ani heslo nie. Po dvoch týždňoch sa to zmaže.' }
    ];

    window.createSettings = function (load, save) {
        var kept = load('settings', {});
        var now = { list: LIST };
        LIST.forEach(function (s) {
            var known = s.values.some(function (v) { return v[0] === kept[s.id]; });
            now[s.id] = known ? kept[s.id] : s.values[0][0];
        });
        function find(id) { return LIST.filter(function (x) { return x.id === id; })[0]; }
        // What this TV does not have is not offered.
        now.only = function (id, allowed) {
            var s = find(id);
            s.values = s.values.filter(function (v) { return allowed.indexOf(v[0]) >= 0; });
            if (allowed.indexOf(now[id]) < 0) now[id] = s.values[0][0];
        };
        now.next = function (id) {
            var s = find(id);
            var at = s.values.map(function (v) { return v[0]; }).indexOf(now[id]);
            now[id] = kept[id] = s.values[(at + 1) % s.values.length][0];
            save('settings', kept);
        };
        return now;
    };
})();
