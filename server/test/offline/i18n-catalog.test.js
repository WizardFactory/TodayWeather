'use strict';
// #2612 catalog checks: exact catalog set, key and placeholder parity, wind-direction replacement,
// per-key length budgets (server/lib/i18n/budgets.json), the expanded warning name and a push size bound.
// Node 10 compatible: no node:test, no optional chaining or nullish coalescing.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var runner = require('./push-harness').runner();

var root = path.resolve(__dirname, '../..');
var directory = path.join(root, 'locales');
var LANGUAGES = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt'];
var SPRINTF = /%(?:\d+\$)?[-+ 0#]*\d*(?:\.\d+)?[sdifjoxXeEgGbc]|%%/g;
var NAMED = /\{(?:hazard|level|month|day|part)\}/g;

function catalog(language) {
    return JSON.parse(fs.readFileSync(path.join(directory, language + '.json'), 'utf8'));
}
function chars(text) { return Array.from(text).length; }
function budgets() {
    return JSON.parse(fs.readFileSync(path.join(root, 'lib/i18n/budgets.json'), 'utf8'));
}
function translator(language) {
    var locale = require('../../lib/i18n/locale');
    return require('../../lib/i18n/translation').translator(locale.resolve(language));
}

runner.test('server/locales holds exactly the seven catalogs and nothing else', function () {
    assert.deepStrictEqual(fs.readdirSync(directory).sort(), LANGUAGES.map(function (l) { return l + '.json'; }));
});

runner.test('every catalog has the en key set and the same placeholder sequence', function () {
    var en = catalog('en');
    var keys = Object.keys(en).sort();
    LANGUAGES.forEach(function (language) {
        var values = catalog(language);
        assert.deepStrictEqual(Object.keys(values).sort(), keys, language + ' key set');
        keys.forEach(function (key) {
            var value = values[key];
            assert.strictEqual(typeof value, 'string', language + ' ' + key);
            assert(value.trim().length > 0, language + ' ' + key + ' is empty');
            var expected = en[key].match(SPRINTF) || [];
            var actual = value.match(SPRINTF) || [];
            assert.deepStrictEqual(actual, expected, language + ' ' + key + ' sprintf sequence');
            // A stray percent sign outside a placeholder would break sprintf formatting.
            assert.strictEqual((value.match(/%/g) || []).length, actual.join('').split('%').length - 1,
                language + ' ' + key + ' stray %');
            assert.deepStrictEqual((value.match(NAMED) || []).sort(), (en[key].match(NAMED) || []).sort(),
                language + ' ' + key + ' named slots');
        });
    });
});

runner.test('wind directions survive replacement in every language', function () {
    var UnitConverter = require('../../lib/unitConverter');
    var compass = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    LANGUAGES.forEach(function (language) {
        var values = catalog(language);
        var ts = translator(language);
        compass.forEach(function (direction) {
            var expected = direction.split('').map(function (letter) { return values['LOC_' + letter]; }).join('');
            assert.strictEqual(UnitConverter.wdd2Str(direction, ts), expected, language + ' ' + direction);
        });
        // Older sequential replacers (N, then S, E, W) must not rewrite an earlier result either.
        assert(!/[SEW]/.test(values.LOC_N), language + ' LOC_N');
        assert(!/[EW]/.test(values.LOC_S), language + ' LOC_S');
        assert(!/W/.test(values.LOC_E), language + ' LOC_E');
    });
});

runner.test('budget file covers the required slot groups with a documented slot per key', function () {
    var file = budgets();
    var required = ['LOC_AIR_QUALITY_IS_GOOD', 'LOC_AIR_QUALITY_IS_MODERATE', 'LOC_GOOD', 'LOC_MODERATE',
        'LOC_UNHEALTHY_FOR_SENSITIVE_GROUPS', 'LOC_UNHEALTHY', 'LOC_VERY_UNHEALTHY', 'LOC_HAZARDOUS', 'LOC_LOW',
        'LOC_NORMAL', 'LOC_HIGH', 'LOC_VERY_HIGH', 'LOC_HAZARD', 'LOC_ATTENTION', 'LOC_CAUTION', 'LOC_WARNING',
        'LOC_FEELS_LIKE', 'LOC_CURRENT', 'LOC_LOWEST', 'LOC_HIGHEST', 'LOC_LIGHT_WIND', 'LOC_MODERATE_WIND',
        'LOC_STRONG_WIND', 'LOC_VERY_STRONG_WIND'];
    // summaryWeather conditions come from the weather description controller.
    var desc = fs.readFileSync(path.join(root, 'controllers/controller.weather.desc.js'), 'utf8').match(/LOC_[A-Z0-9_]+/g);
    required = required.concat(desc);
    var en = catalog('en');
    required.forEach(function (key) { assert(file.keys[key], 'budget missing for ' + key); });
    Object.keys(file.keys).forEach(function (key) {
        var entry = file.keys[key];
        assert(Object.prototype.hasOwnProperty.call(en, key), 'unknown budget key ' + key);
        assert(Number.isInteger(entry.max) && entry.max > 0, key + ' max');
        assert(typeof entry.slot === 'string' && entry.slot.length > 10, key + ' slot');
    });
    assert.deepStrictEqual(file.languages.slice().sort(), LANGUAGES);
    assert(file.expanded && file.expanded.LOC_WARN_NAME, 'expanded LOC_WARN_NAME');
    assert(Number.isInteger(file.pushPayloadMaxUtf8Bytes));
});

runner.test('every budgeted key fits its budget in de, es, fr, pt and the other catalogs', function () {
    var file = budgets();
    var over = [];
    file.languages.forEach(function (language) {
        var values = catalog(language);
        Object.keys(file.keys).forEach(function (key) {
            var length = chars(values[key]);
            if (length > file.keys[key].max) over.push(language + ' ' + key + ' ' + length + '>' + file.keys[key].max);
        });
    });
    assert.deepStrictEqual(over, []);
});

function warningNames(language) {
    var kmaWarning = require('../../lib/i18n/kmaWarning');
    var ko = catalog('ko');
    var names = [];
    for (var hazard = 1; hazard <= 13; hazard++) {
        for (var level = 1; level <= 4; level++) {
            var situation = {weather: hazard, level: level, weatherStr: ko['LOC_WARN_HAZARD_' + hazard],
                levelStr: ko['LOC_WARN_LEVEL_' + level]};
            names.push(kmaWarning.title(situation, translator(language)));
        }
    }
    return names;
}

runner.test('all 13 x 4 expanded warning names fit the expanded ceiling in all seven languages', function () {
    var entry = budgets().expanded.LOC_WARN_NAME;
    assert.strictEqual(entry.hazards, 13);
    assert.strictEqual(entry.levels, 4);
    LANGUAGES.forEach(function (language) {
        var names = warningNames(language);
        assert.strictEqual(names.length, 52);
        names.forEach(function (name) {
            assert(!/\{|\}/.test(name), language + ' unexpanded ' + name);
            if (language !== 'ko') assert(!/[\uAC00-\uD7AF]/.test(name), language + ' Hangul in ' + name);
            assert(chars(name) <= entry.max, language + ' ' + name + ' ' + chars(name) + '>' + entry.max);
        });
    });
});

runner.test('representative push title and body stay under the serialized UTF-8 payload bound', function () {
    var file = budgets();
    LANGUAGES.forEach(function (language) {
        var values = catalog(language);
        var longest = function (keys) {
            return keys.map(function (key) { return values[key]; }).sort(function (a, b) { return chars(b) - chars(a); })[0];
        };
        var conditions = Object.keys(file.keys).filter(function (key) { return /RAIN|SNOW|SHOWER|STORM|FOG/.test(key); });
        var warning = warningNames(language).sort(function (a, b) { return chars(b) - chars(a); })[0];
        var title = values.LOC_CURRENT + ': ' + longest(conditions) + ', ' + values.LOC_FEELS_LIKE + ' -12.5˚, ' +
            longest(['LOC_UNHEALTHY_FOR_SENSITIVE_GROUPS', 'LOC_VERY_UNHEALTHY', 'LOC_HAZARDOUS']);
        var body = [warning, values.LOC_LOWEST + ' -12˚, ' + values.LOC_HIGHEST + ' 35˚',
            longest(['LOC_AIR_QUALITY_IS_GOOD', 'LOC_AIR_QUALITY_IS_MODERATE']),
            '서귀포시동부, 서귀포시중산간, 제주도산지, 제주시동부, 제주시중산간'].join('\n');
        var payload = JSON.stringify({message: {token: 'x'.repeat(163), notification: {title: title, body: body},
            data: {type: 'weather', cityIndex: '0', lang: language}}});
        assert(Buffer.byteLength(payload, 'utf8') <= file.pushPayloadMaxUtf8Bytes,
            language + ' payload ' + Buffer.byteLength(payload, 'utf8'));
    });
});

runner.run().then(function (failed) {
    if (failed) process.exitCode = 1;
    else console.log('i18n catalog checks passed');
});
