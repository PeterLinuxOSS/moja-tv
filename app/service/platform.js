'use strict';
var url = require('url');
var querystring = require('querystring');
var dwr = require('./dwr');
var web = require('./web');

var FORM = 'application/x-www-form-urlencoded';
var failure = web.failure;

function decode(s) {
    return s.replace(/&#x([0-9a-f]+);/gi, function (m, h) {
        return String.fromCharCode(parseInt(h, 16));
    }).replace(/&#(\d+);/g, function (m, d) {
        return String.fromCharCode(Number(d));
    }).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function attr(tag, name) {
    var m = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i').exec(tag);
    return m ? decode(m[2] !== undefined ? m[2] : m[3]) : null;
}

function forms(html) {
    return (html.match(/<form[\s\S]*?<\/form>/gi) || []).map(function (f) {
        var tag = /^<form[^>]*>/i.exec(f)[0];
        var fields = {};
        var password = null;
        var user = null;
        (f.match(/<input[^>]*>/gi) || []).forEach(function (i) {
            var name = attr(i, 'name');
            var type = (attr(i, 'type') || 'text').toLowerCase();
            if (!name) return;
            if (type === 'password') password = name;
            else if (type === 'email' || type === 'text') user = user || name;
            else if (type === 'hidden') fields[name] = attr(i, 'value') || '';
        });
        return { action: attr(tag, 'action') || '', post: /post/i.test(attr(tag, 'method') || ''), id: attr(tag, 'id'), name: attr(tag, 'name'), fields: fields, user: user, password: password };
    });
}

function Platform(options) {
    this.base = options.base; // e.g. https://tv.flexitv.sk
    this.web = new web.Web(options);
    this.model = options.model || 'Tizen 5';
    this.host = url.parse(this.base).hostname;
    this.account = null; // kept in memory only
    this.batch = 0;
    this.dwrId = null;
    this.loggingIn = null;
    this.channelsCache = null;
    this.sessions = {};
    this.again = {};
}

Platform.prototype.raw = function (script, method, args) {
    var self = this;
    var id = this.dwrId ? this.dwrId + '/' + this.pageId : '';
    var body = dwr.buildCall(script, method, args, id, this.batch++);
    return this.web.open(this.base + '/pctv/dwr/call/plaincall/' + script + '.' + method + '.dwr', body, 'text/plain').then(function (res) {
        if (res.status >= 500 || res.status === 429) throw failure('SERVER', 'HTTP ' + res.status);
        var reply;
        try {
            reply = dwr.parseReply(res.text);
        } catch (e) {
            // The platform answers with its login page once the session is over.
            if (/hauth|<html/i.test(res.text)) throw failure('AUTH', 'signed out');
            throw failure('SERVER', e.message);
        }
        if (!reply.error) return reply.data;
        var text = reply.error.type + ' ' + reply.error.message;
        if (/missing_authority|AccessDenied|NoAuthenticatedClient|Session timed out|SecurityException|not.?logged/i.test(text)) throw failure('AUTH', text);
        throw failure('SERVER', text);
    });
};

Platform.prototype.prepare = function () {
    var self = this;
    if (this.dwrId) return Promise.resolve();
    return this.raw('__System', 'generateId', []).then(function (id) {
        if (typeof id !== 'string' || !id) throw failure('SERVER', 'no page id');
        self.dwrId = id;
        self.pageId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 11);
        self.web.setCookie(self.host, 'DWRSESSIONID=' + id + '; path=/pctv');
    });
};

// serial names this TV to the platform; it has to stay the same, or each sign-in would be a new device.
Platform.prototype.login = function (username, password, serial) {
    var self = this;
    this.web.clear();
    this.dwrId = null;
    this.channelsCache = null;

    function step(res, sent, hops) {
        var u = url.parse(res.url);
        if (res.status >= 500) throw failure('SERVER', 'HTTP ' + res.status);
        if (hops > 6) throw failure('SERVER', 'the sign-in does not end');
        var list = forms(res.text);
        var form;
        if (u.hostname === self.host && u.pathname.indexOf('/pctv') === 0) {
            // Back from the account page: the platform's own page now sends one more form by itself.
            form = list.filter(function (f) { return f.id === 'hauth-continue-form'; })[0];
            if (!form) {
                if (list.some(function (f) { return f.id === 'hauth-login-form'; })) throw failure('SERVER', 'the platform did not accept the sign-in');
                return null;
            }
            if (form.name === 'login') {
                form.fields.serial = serial;
                form.fields.model = self.model;
            }
            var base = /<base[^>]*>/i.exec(res.text);
            var from = url.resolve(res.url, base && attr(base[0], 'href') || '');
            return self.web.open(url.resolve(from, form.action), querystring.stringify(form.fields), FORM).then(function (next) {
                return step(next, sent, hops + 1);
            });
        }
        form = list.filter(function (f) { return f.password; })[0];
        if (form) {
            if (sent) throw failure('BADLOGIN', 'wrong name or password');
            if (!form.post) throw failure('SERVER', 'unexpected sign-in form');
            form.fields[form.user || 'username'] = username;
            form.fields[form.password] = password;
            sent = true;
        } else {
            form = list.filter(function (f) { return f.post && Object.keys(f.fields).length && !f.user; })[0];
            if (!form) throw failure('SERVER', 'unknown sign-in page');
        }
        // Only to the provider's own addresses: Web refuses every other host.
        return self.web.open(url.resolve(res.url, form.action), querystring.stringify(form.fields), FORM).then(function (next) {
            return step(next, sent, hops + 1);
        });
    }

    return this.web.open(this.base + '/pctv/').then(function (res) {
        var start = forms(res.text).filter(function (f) { return f.id === 'hauth-login-form'; })[0];
        if (!start) throw failure('SERVER', 'the sign-in form is missing');
        return self.web.open(url.resolve(res.url, start.action), querystring.stringify(start.fields), FORM);
    }).then(function (res) {
        return step(res, false, 1);
    }).then(function () {
        return self.prepare();
    }).then(function () {
        return self.raw('CentreServer', 'getChannels', ['TV', null]);
    }).then(function (list) {
        if (!Array.isArray(list) || !list.length) throw failure('AUTH', 'no channels for this account');
        self.account = { username: username, password: password, serial: serial };
        self.channelsCache = list;
        self.signedInAt = Date.now();
    });
};

// One sign-in at a time, however many calls find the session over.
Platform.prototype.renew = function () {
    var self = this;
    if (!this.account) return Promise.reject(failure('AUTH', 'not signed in'));
    if (!this.loggingIn) {
        var end = function () { self.loggingIn = null; };
        this.loggingIn = this.login(this.account.username, this.account.password, this.account.serial);
        this.loggingIn.then(end, end);
    }
    return this.loggingIn;
};

Platform.prototype.call = function (method, args) {
    var self = this;
    if (!this.account) return Promise.reject(failure('AUTH', 'not signed in'));
    return this.prepare().then(function () {
        return self.raw('CentreServer', method, args);
    }).catch(function (e) {
        if (e.code !== 'AUTH') throw e;
        return self.renew().then(function () {
            return self.raw('CentreServer', method, args);
        });
    });
};

Platform.prototype.logout = function () {
    this.account = null;
    this.channelsCache = null;
    var self = this;
    var out = this.dwrId ? this.raw('CentreServer', 'logout', []).catch(function () {}) : Promise.resolve();
    return out.then(function () {
        self.web.clear();
        self.dwrId = null;
    });
};

var ADULT = /erotick/i;

Platform.prototype.channels = function () {
    var self = this;
    return Promise.all([
        this.channelsCache ? Promise.resolve(this.channelsCache) : this.call('getChannels', ['TV', null]),
        this.call('getChannelCategories', []).catch(function () { return []; })
    ]).then(function (r) {
        self.channelsCache = null;
        var adult = r[1].filter(function (c) { return ADULT.test(c.name); }).map(function (c) { return c.id; });
        var list = r[0].filter(function (c) {
            return !c.hidden && !(c.categories || []).some(function (id) { return adult.indexOf(id) >= 0; });
        }).map(function (c) {
            return {
                id: c.id, number: c.number, name: c.name, epg: c.EPGId, categories: c.categories || [],
                days: c.catchupStatus === 'DISABLED' ? 0 : c.catchupDays || 0, // of archive
                logo: c.logo ? self.base + '/pctv/resources/images/channels/16x9/' + encodeURIComponent(c.logo) + '?width=160' : null
            };
        });
        return {
            channels: list,
            categories: r[1].filter(function (c) { return adult.indexOf(c.id) < 0; }).sort(function (a, b) {
                return a.orderIndex - b.orderIndex;
            }).map(function (c) { return { id: c.id, name: c.name }; })
        };
    });
};

Platform.prototype.programs = function (ids) {
    return this.call('getProgramsForOffsetInterval', [ids.map(String), Date.now(), 0, 1]).then(function (list) {
        var out = {};
        (Array.isArray(list) ? list : []).forEach(function (p) {
            (out[p.EPGChannelId] = out[p.EPGChannelId] || []).push({ title: p.title, start: p.start, stop: p.stop, about: (p.description || '').slice(0, 400) });
        });
        Object.keys(out).forEach(function (k) {
            out[k].sort(function (a, b) { return a.start - b.start; });
        });
        return out;
    });
};

// Only one stream may be open. One that could not be ended during an outage is ended now,
// or it would count as another viewer of the account until it runs out.
Platform.prototype.endOthers = function () {
    var self = this;
    return Promise.all(Object.keys(this.sessions).map(function (id) {
        return self.expire(id).catch(function () {});
    }));
};

Platform.prototype.session = function (channelId) {
    var self = this;
    return this.endOthers().then(function () {
        return self.call('createTVSession', [channelId, null]);
    }).then(function (s) {
        if (!s || !s.playbackUrl) throw failure('CHANNEL', 'the channel is not available');
        self.sessions[s.id] = true;
        return { id: s.id, url: s.playbackUrl, end: s.end, now: Date.now() };
    });
};

// The programme that was on at the given time. aside: the one being watched plays on until this one is ready.
Platform.prototype.archive = function (channelId, at, aside) {
    var self = this;
    var rec;
    return (aside ? Promise.resolve() : this.endOthers()).then(function () {
        return self.call('getRecordingOnChannelAtTime', [channelId, at]);
    }).then(function (r) {
        if (!r || !r.id) throw failure('NOARCHIVE', 'not in the archive');
        rec = r;
        return self.call('createRecordingSession', [r.id]);
    }).then(function (s) {
        if (!s || !s.playbackUrl) throw failure('NOARCHIVE', 'not in the archive');
        self.sessions[s.id] = true;
        return {
            id: s.id, url: s.playbackUrl, end: s.end, now: Date.now(),
            start: s.recordingStart || rec.startTime, stop: s.recordingEnd || rec.stopTime,
            place: s.bookmark > 0 ? s.bookmark : 0,
            // The server still sends skipForwardAllowed: false for new recordings of some stations.
            // TeatrO allowed this app to skip there as well, as in its own TV app (January 2027).
            skip: true, grace: s.skipForwardGracePeriodSeconds || 0,
            free: s.skipForwardAgeLimitHours || 0, pause: s.maxPauseDuration || 0
        };
    });
};

// A recording for the ad finder only: { url, start, stop }. It ends with done() and is not the one being watched.
Platform.prototype.borrow = function (channelId, at) {
    var self = this;
    return this.call('getRecordingOnChannelAtTime', [channelId, at]).then(function (r) {
        if (!r || !r.id) throw failure('NOARCHIVE', 'not in the archive');
        return self.call('createRecordingSession', [r.id]).then(function (s) {
            if (!s || !s.playbackUrl) throw failure('NOARCHIVE', 'not in the archive');
            return {
                url: s.playbackUrl, start: s.recordingStart || r.startTime, stop: s.recordingEnd || r.stopTime,
                done: function () { return self.expire(s.id).catch(function () {}); }
            };
        });
    });
};

Platform.prototype.day = function (epg, from, to) {
    return this.call('getProgramsForTimeInterval', [[String(epg)], from, to]).then(function (list) {
        return (Array.isArray(list) ? list : []).map(function (p) {
            return { title: p.title, start: p.start, stop: p.stop, about: (p.description || '').slice(0, 400), blocked: p.catchupAllowed === false };
        }).sort(function (a, b) { return a.start - b.start; });
    });
};

Platform.prototype.extend = function (id, ms) {
    return this.call('extendSession', [id, ms, null]).then(function (end) {
        return { end: end };
    });
};

// place: where the viewer left the recording, in milliseconds from its start; the platform remembers it.
Platform.prototype.expire = function (id, place) {
    var self = this;
    delete this.sessions[id];
    return this.call('expireSession', [id, place >= 0 ? place : -1]).then(function () {
        return {};
    }, function (e) {
        if (e.code === 'NET') {
            self.sessions[id] = true;
            clearTimeout(self.again[id]); // one timer for one session, however often it is tried
            self.again[id] = setTimeout(function () { // the line may be back, and the viewer may not switch for hours
                delete self.again[id];
                if (self.sessions[id]) self.expire(id, place).catch(function () {});
            }, 5000);
        }
        throw e;
    });
};

module.exports = { Platform: Platform, forms: forms };
