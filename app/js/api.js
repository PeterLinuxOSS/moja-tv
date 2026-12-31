'use strict';
(function () {
    var base = location.protocol === 'file:' || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://127.0.0.1:8391' : '';

    window.apiBase = base;
    window.onApiFail = null; // (name, error, milliseconds), for the log

    window.api = function (name, body) {
        var asked = Date.now();
        return new Promise(function (resolve, reject) {
            var x = new XMLHttpRequest();
            function fail(code, message) {
                var e = new Error(message || code);
                e.code = code;
                if (onApiFail && name !== 'note' && name !== 'ping' && name.indexOf('remote')) onApiFail(name, e, Date.now() - asked);
                reject(e);
            }
            x.open('POST', base + '/api/' + name);
            x.setRequestHeader('Content-Type', 'application/json');
            x.setRequestHeader('X-Moja-TV', '1');
            x.timeout = name === 'ads' ? 300000 : name === 'login' ? 60000 : 30000;
            x.onload = function () {
                var r;
                try {
                    r = JSON.parse(x.responseText);
                } catch (e) {
                    return fail('SERVICE');
                }
                if (r.error) fail(r.error, r.message);
                else {
                    if (r.url && r.url.charAt(0) === '/') r.url = base + r.url;
                    resolve(r);
                }
            };
            x.onerror = function () { fail('SERVICE'); };
            x.ontimeout = function () { fail('NET'); };
            x.send(JSON.stringify(body || {}));
        });
    };

    // Starts the background part and waits until it answers.
    window.startService = function () {
        if (window.tizen && tizen.application) {
            try {
                var pkg = tizen.application.getCurrentApplication().appInfo.packageId;
                tizen.application.launchAppControl(
                    new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'),
                    pkg + '.Service', function () {}, function () {});
            } catch (e) { /* the wait below reports it */ }
        }
        var tries = 0;
        function again() { return new Promise(function (r) { setTimeout(r, 500); }).then(ask); }
        function ask() {
            return api('ping').catch(function (e) {
                if (++tries > 40) throw e;
                return again();
            }).then(function (r) {
                if (r.version === update.version) return r;
                if (++tries > 40) throw new Error('service ' + r.version);
                return update.match(r.version).then(again, again);
            });
        }
        return ask();
    };
})();
