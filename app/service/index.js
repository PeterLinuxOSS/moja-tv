'use strict';
// Starts the service (main.js), the one from the package or a newer one that the screen part has downloaded.
// Only what is signed with the key of the author is run: update.pem is its public half.
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');

var NAME = 'Moja TV'; // a build may have a name of its own
var own = require('./main');
var now = own;
var given; // options of the tests
var server = null;

function newer(a, b) {
    a = a.split('.');
    b = b.split('.');
    for (var i = 0; i < 3; i++) if (a[i] !== b[i]) return Number(a[i]) > Number(b[i]);
    return false;
}

function fail(message) {
    var e = new Error(message);
    e.code = 'UPDATE';
    return e;
}

// What is inside, or an error.
function open(text, signature) {
    var key = given && given.updateKey || fs.readFileSync(path.join(__dirname, 'update.pem'), 'utf8');
    if (!crypto.createVerify('RSA-SHA256').update(text, 'utf8').verify(key, signature, 'base64')) throw fail('not signed by the author');
    var b = JSON.parse(text);
    if (!/^\d+\.\d+\.\d+$/.test(b.version) || !newer(b.version, own.version)) throw fail('not newer');
    return b;
}

function named(text) { return text.split('Moja' + ' TV').join(NAME); }

// Modules from the text of an update. Files it does not bring are taken from the package.
function load(files) {
    var ready = {};
    var reading = Object.create(fs);
    reading.readFileSync = function (name) {
        var short = path.basename(String(name));
        return files.hasOwnProperty(short) ? named(files[short]) : fs.readFileSync.apply(fs, arguments);
    };
    function need(name) {
        if (name === 'fs') return reading;
        if (name.charAt(0) !== '.') return require(name);
        var file = path.basename(name, '.js') + '.js';
        if (!files.hasOwnProperty(file)) throw fail('no ' + file);
        if (!ready[file]) {
            var m = ready[file] = { exports: {} };
            vm.runInThisContext('(function (exports, require, module, __filename, __dirname) {' + named(files[file]) + '\n})', { filename: 'update/' + file })
                .call(m.exports, m.exports, need, m, path.join(__dirname, file), __dirname);
        }
        return ready[file].exports;
    }
    return need('./main');
}

function change(next) {
    // The answer goes out first.
    setTimeout(function () {
        now.stop();
        // The port is free only a moment later.
        setTimeout(function () {
            try {
                now = next;
                server = now.start(given, update);
            } catch (e) {
                now = own;
                server = now.start(given, update);
            }
        }, 200);
    }, 100);
}

// { text, signature }: is it good? With run it is started as well. { back: true }: the one from the package again.
function update(b) {
    if (b.back) {
        if (now !== own) change(own);
        return { version: own.version };
    }
    var inside = open(String(b.text || ''), String(b.signature || ''));
    var next = load(inside.service);
    if (next.version !== inside.version || typeof next.start !== 'function') throw fail('versions differ');
    if (b.run && now.version !== next.version) change(next);
    return { version: inside.version };
}

function start(options) {
    given = options;
    server = now.start(given, update);
    return server;
}

module.exports.onStart = function () { start(); };
module.exports.onRequest = function () { start(); };
module.exports.onStop = function () { now.stop(); };
module.exports.onExit = module.exports.onStop;
module.exports.start = start;
module.exports.current = function () { return server; };
