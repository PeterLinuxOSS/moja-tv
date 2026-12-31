'use strict';
// Reads the answers of the TV platform. They are JavaScript, but they are parsed
// here as data and never executed.

function Parser(text) {
    this.s = text;
    this.i = 0;
    this.vars = {};
}

Parser.prototype.fail = function (what) {
    throw new Error('unreadable answer: ' + what + ' at ' + this.i);
};

Parser.prototype.ws = function () {
    while (this.i < this.s.length && /\s/.test(this.s.charAt(this.i))) this.i++;
};

Parser.prototype.eat = function (c) {
    this.ws();
    if (this.s.charAt(this.i) !== c) return false;
    this.i++;
    return true;
};

Parser.prototype.need = function (c) {
    if (!this.eat(c)) this.fail('expected ' + c);
};

Parser.prototype.word = function () {
    this.ws();
    var m = /^[A-Za-z_$][\w$]*/.exec(this.s.substr(this.i, 200));
    if (!m) this.fail('expected a name');
    this.i += m[0].length;
    return m[0];
};

Parser.prototype.string = function () {
    var quote = this.s.charAt(this.i++);
    var out = '';
    for (;;) {
        if (this.i >= this.s.length) this.fail('unfinished text');
        var c = this.s.charAt(this.i++);
        if (c === quote) return out;
        if (c !== '\\') {
            out += c;
            continue;
        }
        c = this.s.charAt(this.i++);
        if (c === 'u' || c === 'x') {
            var n = c === 'u' ? 4 : 2;
            out += String.fromCharCode(parseInt(this.s.substr(this.i, n), 16));
            this.i += n;
        } else {
            var map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
            out += map.hasOwnProperty(c) ? map[c] : c;
        }
    }
};

Parser.prototype.value = function () {
    this.ws();
    var c = this.s.charAt(this.i);
    if (c === '"' || c === "'") return this.string();
    if (c === '[') {
        this.i++;
        var list = [];
        if (this.eat(']')) return list;
        do list.push(this.value()); while (this.eat(','));
        this.need(']');
        return list;
    }
    if (c === '{') {
        this.i++;
        var o = Object.create(null);
        if (this.eat('}')) return o;
        do {
            this.ws();
            var q = this.s.charAt(this.i);
            var key = q === '"' || q === "'" ? this.string() : /\d/.test(q) ? String(this.number()) : this.word();
            this.need(':');
            o[key] = this.value();
        } while (this.eat(','));
        this.need('}');
        return o;
    }
    if (/[-\d.]/.test(c)) return this.number();
    var w = this.word();
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null' || w === 'undefined') return null;
    if (w === 'NaN') return null;
    if (w === 'new') {
        if (this.word() !== 'Date') this.fail('unknown type');
        this.need('(');
        var t = this.number();
        this.need(')');
        return t; // a date stays a number of milliseconds
    }
    if (Object.prototype.hasOwnProperty.call(this.vars, w)) return this.vars[w];
    this.fail('unknown name ' + w);
};

Parser.prototype.number = function () {
    this.ws();
    var m = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.s.substr(this.i, 40));
    if (!m) this.fail('expected a number');
    this.i += m[0].length;
    return Number(m[0]);
};

// Shared objects come first as "var s0={};s0.name=...;s1[0]=...;".
Parser.prototype.statements = function (end) {
    while (this.ws(), this.i < end) {
        var name = this.word();
        if (name === 'var') {
            do {
                name = this.word();
                this.need('=');
                this.vars[name] = this.value();
            } while (this.eat(','));
        } else {
            var target = this.vars[name];
            if (!target) this.fail('unknown name ' + name);
            var key;
            if (this.eat('[')) {
                key = this.value();
                this.need(']');
            } else {
                this.need('.');
                key = this.word();
            }
            this.need('=');
            target[key] = this.value();
        }
        this.need(';');
    }
};

function parseReply(text) {
    var bad = /dwr\.engine\.remote\.handle(?:Batch)?Exception\(/.exec(text);
    var good = /dwr\.engine\.remote\.handleCallback\(/.exec(text);
    var hit = bad && (!good || bad.index < good.index) ? bad : good;
    if (!hit) throw new Error('not an answer of the TV platform');
    var p = new Parser(text);
    var head = /var dwr=window\.dwr\._\[\d+\];/.exec(text);
    if (head && head.index < hit.index) {
        p.i = head.index + head[0].length;
        p.statements(hit.index);
    }
    p.i = hit.index + hit[0].length;
    if (hit === good) {
        p.value();
        p.need(',');
        p.value();
        p.need(',');
        return { data: p.value() };
    }
    var error = null;
    do {
        var v = p.value();
        if (v && typeof v === 'object') error = v;
    } while (p.eat(','));
    error = error || {};
    return { error: { type: String(error.javaClassName || error.name || ''), message: String(error.message || '') } };
}

function param(v) {
    if (v === null || v === undefined) return 'null:null';
    if (typeof v === 'number') return 'number:' + v;
    if (typeof v === 'boolean') return 'boolean:' + v;
    return 'string:' + encodeURIComponent(v);
}

function buildCall(script, method, args, scriptSessionId, batch) {
    var lines = ['callCount=1', 'nextReverseAjaxIndex=0', 'c0-scriptName=' + script, 'c0-methodName=' + method, 'c0-id=0'];
    var extra = 0;
    args.forEach(function (a, i) {
        if (!Array.isArray(a)) return lines.push('c0-param' + i + '=' + param(a));
        var refs = a.map(function (item) {
            extra++;
            lines.push('c0-e' + extra + '=' + param(item));
            return 'reference:c0-e' + extra;
        });
        lines.push('c0-param' + i + '=array:[' + refs.join(',') + ']');
    });
    lines.push('batchId=' + batch, 'instanceId=0', 'page=%2Fpctv%2F', 'scriptSessionId=' + scriptSessionId, '');
    return lines.join('\n');
}

module.exports = { parseReply: parseReply, buildCall: buildCall };
