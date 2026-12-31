'use strict';
// The screen side of the remote control from Home Assistant: tells the service what is on and does what comes back.
(function () {
    // options: load, save, api, state() -> what is on now, channels() -> the list for the other side,
    // act(name, value) -> a reason why it cannot be done, or nothing, onChange() when the code or the pairing changed
    window.createRemote = function (o) {
        var kept = o.load('remote', null);
        if (!kept || !kept.id) {
            kept = { id: '', keys: [] };
            [].forEach.call(crypto.getRandomValues(new Uint8Array(8)), function (x) { kept.id += ('0' + x.toString(16)).slice(-2); });
        }
        var run = 0; // the loop of an older start ends by itself
        var on = false;
        var sent = null, sentChannels = null;
        var asking = false; // for the code
        var r = { none: false, code: null, address: null };

        r.paired = function () { return kept.keys.length > 0; };

        r.start = function () {
            if (on || r.none) return;
            on = true;
            sent = sentChannels = null;
            loop(++run);
        };

        r.stop = function () {
            if (!on) return;
            on = false;
            run++;
            r.pair(false);
            o.api('remote', { stop: true }).catch(function () {});
        };

        r.forget = function () {
            kept.keys = [];
            o.save('remote', kept);
        };

        r.pair = function (show) {
            show = !!show && on;
            if (show === asking) return;
            asking = show;
            r.code = null;
            tell();
        };

        // One after another: a late answer must not leave a code on the screen that is no longer good.
        var telling = Promise.resolve();
        function tell() {
            telling = telling.then(function () {
                var show = asking;
                return o.api('remotePair', { on: show }).then(function (x) {
                    if (!asking || !show) return;
                    r.code = x.code;
                    r.address = x.address;
                    o.onChange();
                });
            }).catch(function () { asking = false; });
        }

        // Called often: it speaks only when something is different.
        r.push = function () {
            if (!on) return Promise.resolve();
            var s = o.state();
            var list = o.channels();
            var a = {}, b = {};
            for (var k in s) if (k !== 'at') a[k] = s[k];
            for (k in sent || {}) if (k !== 'at' && k !== 'when') b[k] = sent[k];
            // The place in the programme moves by itself; only a jump is news.
            var place = sent && s.at && sent.at ? s.at - sent.at - (s.state === 'playing' ? Date.now() - sent.when : 0) : s.at !== (sent && sent.at) ? 1e9 : 0;
            if (sent && JSON.stringify(a) === JSON.stringify(b) && Math.abs(place) < 3000 && list === sentChannels) return Promise.resolve();
            var body = { state: s };
            if (list !== sentChannels) body.channels = list.map(function (c) { return { id: c.id, number: c.number, name: c.name, logo: c.logo }; });
            sent = JSON.parse(JSON.stringify(s));
            sent.when = Date.now();
            sentChannels = list;
            return o.api('remoteShow', body).catch(function (e) {
                sent = sentChannels = null;
                throw e;
            });
        };

        function loop(mine) {
            if (mine !== run) return;
            o.api('remote', { id: kept.id, keys: kept.keys }).then(function (x) {
                if (mine !== run) return;
                if (x.none) {
                    r.none = true;
                    on = false;
                    return;
                }
                if (x.paired) {
                    kept.keys = [x.paired];
                    o.save('remote', kept);
                    asking = false;
                    r.code = null;
                    o.onChange(true);
                } else if (asking && r.code && x.code !== r.code) {
                    // Another one after too many wrong tries, or none: the service has started anew.
                    r.code = x.code || null;
                    if (!r.code) tell();
                    o.onChange();
                }
                if (x.refused) o.onRefused();
                (x.commands || []).forEach(function (c) {
                    var why;
                    try {
                        why = o.act(c.do, c.value);
                    } catch (e) {
                        why = 'V appke nastala chyba.';
                        setTimeout(function () { throw e; }); // into the log
                    }
                    o.api('remoteDone', { id: c.id, error: why || undefined }).catch(function () {});
                });
                if (x.needs) sent = sentChannels = null;
                return r.push().then(function () { loop(mine); });
            }).catch(function () {
                sent = sentChannels = null;
                setTimeout(loop, 5000, mine);
            });
        }
        return r;
    };
})();
