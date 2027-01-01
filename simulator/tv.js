// Runs inside the app: the parts of a Samsung TV that the app can notice. The picture itself is played by the browser.
(function () {
    if (window.tizen) return;
    var away = false;
    var hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
    Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return away || hidden.call(document); } });
    window.tizen = {
        application: {
            getCurrentApplication: function () {
                return { appInfo: { packageId: 'MojaTV0001' }, exit: function () { parent.postMessage('exit', location.origin); } };
            },
            launchAppControl: function () {}
        },
        ApplicationControl: function () {},
        tvinputdevice: { registerKey: function () {} }
    };
    if (window.demo && !localStorage.getItem('account')) localStorage.setItem('account', JSON.stringify({ username: 'divak@example.com', password: 'heslo&1', serial: 'simulator' }));

    // The Home button: the app stays in memory, out of sight.
    window.putAway = function (on) {
        if (on === away) return;
        away = on;
        document.dispatchEvent(new Event('visibilitychange'));
    };
    window.press = function (code) {
        var at = document.activeElement || document.body;
        var e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'keyCode', { get: function () { return code; } });
        // OK on a button or a field does what the browser would do for a real key.
        if (at.dispatchEvent(e) && code === 13) {
            if (at.tagName === 'BUTTON') at.click();
            else if (at.id === 'user') document.getElementById('pass').focus();
            else if (at.id === 'pass') at.form.requestSubmit();
        }
    };
    window.volume = function (v) {
        var video = document.getElementById('video');
        if (!video) return;
        video.volume = v / 100;
        video.muted = !v;
    };
})();
