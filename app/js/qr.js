'use strict';
// A QR code of one size (version 4, error correction L): up to 78 characters, enough for the address of the TV.
(function (root) {
    var SIZE = 33;
    var DATA = 80;
    var CHECK = 20;

    function check(data) {
        var exp = [], log = [], x = 1, i, j;
        for (i = 0; i < 255; i++) {
            exp[i] = x;
            log[x] = i;
            x = x << 1 ^ (x > 127 ? 285 : 0);
        }
        function times(a, b) { return a && b ? exp[(log[a] + log[b]) % 255] : 0; }
        var poly = [1];
        for (i = 0; i < CHECK; i++) {
            var next = poly.concat(0);
            for (j = 0; j < poly.length; j++) next[j + 1] ^= times(poly[j], exp[i]);
            poly = next;
        }
        var rest = data.slice();
        for (i = 0; i < CHECK; i++) rest.push(0);
        for (i = 0; i < data.length; i++) {
            var top = rest[i];
            for (j = 0; j < poly.length; j++) rest[i + j] ^= times(poly[j], top);
        }
        return rest.slice(data.length);
    }

    // Rows of true (dark) and false.
    root.qr = function (text) {
        if (text.length > DATA - 2) throw new Error('too long for this QR code');
        var bits = '0100' + ('0000000' + text.length.toString(2)).slice(-8);
        var i, x, y;
        for (i = 0; i < text.length; i++) bits += ('0000000' + text.charCodeAt(i).toString(2)).slice(-8);
        bits += '0000';
        var data = [];
        for (i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8), 2));
        for (i = 0; data.length < DATA; i++) data.push(i % 2 ? 17 : 236);
        bits = data.concat(check(data)).map(function (b) { return ('0000000' + b.toString(2)).slice(-8); }).join('');

        var grid = [];
        for (y = 0; y < SIZE; y++) grid.push([]);
        function square(cx, cy, r, dark) {
            for (var dy = -r; dy <= r; dy++) {
                for (var dx = -r; dx <= r; dx++) {
                    if (grid[cy + dy] && cx + dx >= 0 && cx + dx < SIZE) grid[cy + dy][cx + dx] = dark(Math.max(Math.abs(dx), Math.abs(dy)));
                }
            }
        }
        [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]].forEach(function (c) { square(c[0], c[1], 4, function (d) { return d !== 2 && d !== 4; }); });
        square(26, 26, 2, function (d) { return d !== 1; });
        for (i = 8; i < SIZE - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
        grid[SIZE - 8][8] = true;
        // Error correction L, mask 0.
        var format = '111011111000100';
        for (i = 0; i < 15; i++) {
            var on = format.charAt(i) === '1';
            if (i < 6) grid[8][i] = on;
            else if (i < 8) grid[8][i + 1] = on;
            else if (i === 8) grid[7][8] = on;
            else grid[14 - i][8] = on;
            if (i < 7) grid[SIZE - 1 - i][8] = on;
            else grid[8][SIZE - 15 + i] = on;
        }
        var at = 0;
        for (x = SIZE - 1; x > 0; x -= 2) {
            if (x === 6) x--;
            for (i = 0; i < SIZE; i++) {
                y = (x + 1 & 2) === 0 ? SIZE - 1 - i : i;
                for (var side = 0; side < 2; side++) {
                    if (grid[y][x - side] !== undefined) continue;
                    grid[y][x - side] = (bits.charAt(at++) === '1') !== ((x - side + y) % 2 === 0);
                }
            }
        }
        return grid;
    };
    if (typeof module !== 'undefined') module.exports = root.qr;
})(typeof window === 'undefined' ? {} : window);
