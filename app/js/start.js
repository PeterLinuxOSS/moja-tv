'use strict';
// The first thing that runs: opens the app from the package, or the newer one that update.js has kept.
// This file cannot be updated without installing, so it does only what it must.
(function () {
    var PACKAGE = '1.9.4';
    var NAME = 'Moja TV'; // a build may have a name of its own

    function newer(a, b) {
        a = a.split('.');
        b = b.split('.');
        for (var i = 0; i < 3; i++) if (a[i] !== b[i]) return Number(a[i]) > Number(b[i]);
        return false;
    }

    function page() {
        var kept = JSON.parse(localStorage.getItem('update') || 'null');
        if (!kept) return;
        var tries = Number(localStorage.getItem('update-tries')) || 0;
        // Never got as far as a picture: this version is not for this TV.
        if (tries >= 3) localStorage.setItem('update-bad', kept.version);
        if (tries >= 3 || !newer(kept.version, PACKAGE)) {
            localStorage.removeItem('update');
            localStorage.removeItem('update-tries');
            return;
        }
        localStorage.setItem('update-tries', String(tries + 1));
        return JSON.parse(kept.text).page.replace(new RegExp('(integráciu )?Moja' + ' TV', 'g'), function (all, integration) { return integration ? all : NAME; });
    }

    window.onload = function () {
        var text;
        try {
            text = page();
        } catch (e) {
            localStorage.removeItem('update');
        }
        if (!text) return location.replace('index.html');
        document.open();
        document.write(text);
        document.close();
    };
})();
