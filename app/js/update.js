'use strict';
// New versions: downloads them in the background, the service checks the signature, start.js opens them next time.
(function () {
    var FROM = 'https://peterlinuxoss.github.io/moja-tv/update/';
    var own = document.querySelector('meta[name=version]').content;

    function kept() {
        try {
            return JSON.parse(localStorage.getItem('update'));
        } catch (e) {
            return null;
        }
    }
    function newer(a, b) {
        a = a.split('.');
        b = b.split('.');
        for (var i = 0; i < 3; i++) if (a[i] !== b[i]) return Number(a[i]) > Number(b[i]);
        return false;
    }
    function get(name) {
        return new Promise(function (resolve, reject) {
            var x = new XMLHttpRequest();
            x.open('GET', FROM + name);
            x.timeout = 60000;
            x.onload = function () { x.status === 200 ? resolve(x.responseText) : reject(new Error('status ' + x.status)); };
            x.onerror = x.ontimeout = function () { reject(new Error('not reached')); };
            x.send();
        });
    }

    window.update = {
        version: own,
        // Waiting for the next start.
        ready: function () {
            var k = kept();
            return k && newer(k.version, own) ? k.version : null;
        },
        // Resolves with the version that has just been made ready, if any.
        look: function () {
            return get('version.txt').then(function (v) {
                v = v.trim();
                if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, own) || v === update.ready() || v === localStorage.getItem('update-bad')) return null;
                return get('app.json').then(function (text) {
                    var b = JSON.parse(text);
                    return api('update', { text: b.text, signature: b.signature }).then(function (r) {
                        // Half of a file or an older one behind a cache.
                        if (!newer(r.version, own)) return null;
                        localStorage.setItem('update', JSON.stringify({ version: r.version, text: b.text, signature: b.signature }));
                        localStorage.removeItem('update-tries');
                        return r.version;
                    });
                });
            });
        },
        // There is a picture, or nothing the version could be blamed for.
        fine: function () { localStorage.removeItem('update-tries'); },
        // The service has to be of the same version as the screen. running: what it says.
        match: function (running) {
            if (running === own) return Promise.resolve();
            var k = kept();
            var ours = k && k.version === own;
            return api('update', ours ? { text: k.text, signature: k.signature, run: true } : { back: true });
        },
        // This version cannot run here.
        giveUp: function () {
            var k = kept();
            if (!k || k.version !== own) return false;
            localStorage.setItem('update-tries', '3');
            location.replace('start.html');
            return true;
        }
    };
})();
