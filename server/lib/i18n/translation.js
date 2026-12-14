'use strict';

var locale = require('./locale');
var i18n;

// Configure on first use. Both middleware and worker formatting use the same
// read-only catalogs, with a locale bound to the request or the formatter.
function engine() {
    if (!i18n) {
        i18n = require('i18n');
        i18n.configure({
            locales: locale.catalogs,
            directory: __dirname + '/../../locales',
            defaultLocale: 'en',
            updateFiles: false
        });
    }
    return i18n;
}

function middleware(req, res, next) {
    var cookie = req.cookies && req.cookies.twcookie;
    var selected = locale.catalogs.indexOf(cookie) !== -1 ? locale.resolve(cookie) : locale.fromRequest(req);
    var i18n = engine();
    i18n.init(req, res);
    i18n.setLocale([req, res], selected.catalog);
    req.localeInfo = res.localeInfo = selected;
    if (res.vary) {
        res.vary('Accept-Language');
        res.vary('Cookie');
    }
    next();
}

function translator(selected) {
    return {
        localeInfo: selected,
        __: function (phrase) {
            var i18n = engine();
            var args = Array.prototype.slice.call(arguments, 1);
            return i18n.__.apply(i18n, [{phrase: phrase, locale: selected.catalog}].concat(args));
        }
    };
}

module.exports = {middleware: middleware, translator: translator};
