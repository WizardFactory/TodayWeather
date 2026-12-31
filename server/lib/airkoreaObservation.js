/** Supported AirKorea (B552584) API client. No application startup or storage side effects. */
'use strict';
var https = require('https');
var URL = require('url').URL;
var STATION = 'getCtprvnRltmMesureDnsty';
var SIDO = 'getCtprvnMesureSidoLIst';
var STATION_LIST = 'getMsrstnList';
var FORECAST = 'getMinuDustFrcstDspth';
var NEARBY = 'getNearbyMsrstnList';
var BASE = 'https://apis.data.go.kr/B552584/';
// Every operation is paged (provider default 10 rows) and must return every page. The forecast document
// says date searches ignore paging, but on 2026-10-13 the provider returned 10 of 28 items without numOfRows.
// `item` checks the fields its consumer dereferences; station/sido rows are validated by parseRows.
function text(value) { return typeof value === 'string' && value.trim() !== ''; }
function coordinate(value) { return typeof value === 'string' || (typeof value === 'number' && isFinite(value)); }
var OPERATIONS = {};
OPERATIONS[STATION] = {service: 'ArpltnInforInqireSvc', params: {ver: '1.3'}};
OPERATIONS[SIDO] = {service: 'ArpltnStatsSvc', params: {searchCondition: 'HOUR'}};
// Without ver, dmX is latitude and dmY longitude: the order parseMsrstnList expects.
// Empty coordinates are allowed: completeGeoMsrStnInfo geocodes the address, which must be a string if present.
OPERATIONS[STATION_LIST] = {service: 'MsrstnInfoInqireSvc', params: {}, item: function (item) {
    return text(item.stationName) && coordinate(item.dmX) && coordinate(item.dmY) &&
        (item.addr === undefined || item.addr === null || typeof item.addr === 'string');
}};
// ver 1.1 adds model images 7-9.
OPERATIONS[FORECAST] = {service: 'ArpltnInforInqireSvc', params: {ver: '1.1'}, item: function (item) {
    return text(item.dataTime) && text(item.informCode) && text(item.informData) && typeof item.informGrade === 'string';
}};
OPERATIONS[NEARBY] = {service: 'MsrstnInfoInqireSvc', params: {ver: '1.1'}, item: function (item) {
    return text(item.stationName);
}};
// The provider rejected the credential itself (access denied, not registered, expired, unregistered IP).
var INVALID_CREDENTIAL = ['PROVIDER_20', 'PROVIDER_30', 'PROVIDER_31', 'PROVIDER_32',
    'HTTP_401', 'HTTP_403', 'NO_KEY', 'INVALID_KEY_ENCODING'];
// The key reached its daily request limit (HTTP 429, or code 22 from an envelope, a gateway body or the
// LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR marker). #2745: the key is skipped for this service until its
// quota day (KST) ends and the request continues with the next key.
var QUOTA = ['PROVIDER_22', 'HTTP_429'];
var DAY_MS = 86400000, KST_MS = 9 * 3600000;
// First instant of the next KST calendar day.
function kstDayEnd(ms) { return Math.floor((ms + KST_MS) / DAY_MS) * DAY_MS + DAY_MS - KST_MS; }
var VALUES = ['so2Value', 'coValue', 'o3Value', 'no2Value', 'pm10Value', 'pm25Value',
    'pm10Value24', 'pm25Value24', 'khaiValue'];

// Only enum labels and bounded counters may leave a rejection. Never copy provider fields into errors.
function rejectionMetadata(details) {
    if (!details || ['identity', 'province', 'timestamp', 'network', 'total-count', 'page-number',
        'page-size', 'item-count', 'noncontiguous-page'].indexOf(details.reason) === -1) { return undefined; }
    var clean = {reason: details.reason};
    if (['stationName', 'cityName', 'sidoName', 'dataTime', 'mangName'].indexOf(details.field) !== -1) {
        clean.field = details.field;
    }
    ['rowIndex', 'requestedPage', 'actualPage', 'requestedSize', 'actualSize', 'totalCount',
        'itemCount', 'expectedItems'].forEach(function (name) {
        var n = details[name];
        if (typeof n === 'number' && isFinite(n) && n >= 0 && n <= 2000 && n % 1 === 0) { clean[name] = n; }
    });
    return clean;
}
function failure(code, retryable, details) {
    var err = new Error('AirKorea ' + code);
    err.code = code;
    err.retryable = !!retryable;
    if (details) { err.diagnostic = rejectionMetadata(details); }
    return err;
}
function keyValue(key) {
    if (typeof key !== 'string' || !key.trim() || /^key\d+$/i.test(key.trim())) {
        throw failure('NO_KEY');
    }
    try { return decodeURIComponent(key.trim()); }
    catch (_) { throw failure('INVALID_KEY_ENCODING'); }
}
function operationUrl(operation, key, params, base) {
    var spec = Object.prototype.hasOwnProperty.call(OPERATIONS, operation) ? OPERATIONS[operation] : null;
    if (!spec) { throw failure('INVALID_OPERATION'); }
    var url = new URL((base || BASE) + spec.service + '/' + operation);
    url.searchParams.set('serviceKey', keyValue(key));
    url.searchParams.set('returnType', 'json');
    [params, spec.params].forEach(function (values) {
        Object.keys(values || {}).forEach(function (name) { url.searchParams.set(name, values[name]); });
    });
    return url.toString();
}
function buildUrl(sido, key, operation, page, pageSize, base) {
    if (operation !== STATION && operation !== SIDO) { throw failure('INVALID_OPERATION'); }
    return operationUrl(operation, key, {sidoName: sido, pageNo: page || 1, numOfRows: pageSize || 100}, base);
}
// Only a small code allowlist can enter logs/errors; no provider message/body/URL.
function providerCode(code) {
    return ['01','03','05','10','12','20','22','23','29','30','31','32','99'].indexOf(code) !== -1 ?
        'PROVIDER_' + code : 'PROVIDER_ERROR';
}
// Any XML or gateway-JSON reason code is kept, so only credential codes can switch keys.
function gatewayCode(text) {
    var code = /<(?:returnReasonCode|resultCode)>\s*(\d{1,3})\s*<\//.exec(text) ||
        /"returnReasonCode"\s*:\s*"?(\d{1,3})"?/.exec(text);
    if (code && code[1] !== '00') { return providerCode(code[1]); }
    if (/DEADLINE_HAS_EXPIRED_ERROR/.test(text)) { return 'PROVIDER_31'; }
    if (/SERVICE_KEY_IS_NOT_REGISTERED_ERROR/.test(text)) { return 'PROVIDER_30'; }
    if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR/.test(text)) { return 'PROVIDER_22'; }
    return null;
}
// A 401/403 may carry the regular envelope (for example quota code 22); its code wins over the status.
function rejectionCode(text, status) {
    var payload;
    try { payload = JSON.parse(text); } catch (_) { payload = null; }
    if (payload && payload.response && payload.response.header && payload.response.header.resultCode !== undefined) {
        return providerCode(String(payload.response.header.resultCode));
    }
    return gatewayCode(text) || 'HTTP_' + status;
}
function kstInstant(value) {
    if (typeof value !== 'string') { return NaN; }
    var p = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(value);
    if (!p) { return NaN; }
    var h = Number(p[4]), m = Number(p[5]);
    var d = new Date(value.slice(0, 10) + 'T00:00:00Z');
    if (!isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value.slice(0, 10) ||
        h > 24 || m > 59 || (h === 24 && m !== 0)) { return NaN; }
    return d.getTime() + (h - 9) * 3600000 + m * 60000;
}
function number(value) {
    if (typeof value !== 'number' && typeof value !== 'string') { return undefined; }
    if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value.trim())) { return undefined; }
    var n = Number(value);
    return isFinite(n) && n >= 0 ? n : undefined;
}
function parseRows(data, operation, keys) {
    var rows = data && data.list;
    if (!Array.isArray(rows) || rows.length === 0) { throw failure('EMPTY_ITEMS'); }
    var unavailable = [];
    var output = [], seen = {};
    rows.forEach(function (item, index) {
        var station = operation === STATION;
        var identity = station ? item && item.stationName : item && item.cityName;
        function invalid(reason, field) {
            throw failure('INVALID_OBSERVATION', false, {reason: reason, field: field, rowIndex: index});
        }
        if (!item || !text(identity)) { invalid('identity', station ? 'stationName' : 'cityName'); }
        if ((!station && !text(item.sidoName)) ||
            (data.parm && item.sidoName && item.sidoName !== data.parm.sidoName)) {
            invalid('province', 'sidoName');
        }
        // Observed provider shape: a real station with no observation at all. This is not a timestamp
        // normalization rule: missing/blank/malformed time and missing/non-null values stay invalid.
        var unobserved = station && item.dataTime === null && VALUES.every(function (name) {
            return Object.prototype.hasOwnProperty.call(item, name) && item[name] === null;
        });
        if (unobserved && !text(item.sidoName)) { invalid('province', 'sidoName'); }
        if (unobserved && !text(item.mangName)) { invalid('network', 'mangName'); }
        var ms = kstInstant(item.dataTime);
        if (!unobserved && !isFinite(ms)) { invalid('timestamp', 'dataTime'); }
        var id = identity + '@' + (unobserved ? 'unobserved' : ms);
        if (seen[id]) { throw failure('DUPLICATE_OBSERVATION'); }
        seen[id] = true;
        if (unobserved) { unavailable.push(identity); return; }
        var row = {date: new Date(ms)};
        keys.forEach(function (name) {
            if (!Object.prototype.hasOwnProperty.call(item, name)) { return; }
            if (['stationName', 'mangName', 'dataTime', 'sidoName', 'cityName', 'cityNameEng'].indexOf(name) !== -1) {
                if (typeof item[name] === 'string') { row[name] = item[name]; }
            } else {
                var n = number(item[name]);
                if (n !== undefined && (name.indexOf('Grade') === -1 || (n >= 1 && n <= 4 && n % 1 === 0))) {
                    row[name] = n;
                }
            }
        });
        if (!VALUES.some(function (name) { return row[name] !== undefined; })) {
            unavailable.push(identity); return;
        }
        if (station) {
            ['pm10', 'pm25'].forEach(function (p) {
                if (row[p + 'Grade'] !== undefined) { row[p + 'Grade24'] = row[p + 'Grade']; }
                delete row[p + 'Grade'];
                if (row[p + 'Grade1h'] !== undefined) { row[p + 'Grade'] = row[p + 'Grade1h']; }
                delete row[p + 'Grade1h'];
            });
        } else { row.sidocityName = row.sidoName + '/' + row.cityName; }
        output.push(row);
    });
    if (!output.length) { throw failure('NO_USABLE_OBSERVATIONS'); }
    // Non-enumerable metadata does not enter documents or JSON snapshots.
    Object.defineProperty(output, 'unavailable', {value: unavailable});
    return output;
}
function itemsBody(payload, check) {
    if (!payload || typeof payload !== 'object' || !payload.response || !payload.response.header) {
        throw failure('INVALID_ENVELOPE');
    }
    var code = String(payload.response.header.resultCode);
    if (code !== '00') { throw failure(providerCode(code)); }
    var body = payload.response.body;
    if (!body || !Array.isArray(body.items)) { throw failure('INVALID_ITEMS'); }
    body.items.forEach(function (item) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || (check && !check(item))) {
            throw failure('INVALID_ITEM');
        }
        // Some operations echo request parameters per item; credentials must not reach storage or archives.
        delete item.serviceKey;
    });
    return body;
}
function envelope(payload, page, size, check, allowZeroTotal) {
    var body = itemsBody(payload, check);
    var total = Number(body.totalCount), actualPage = Number(body.pageNo), actualSize = Number(body.numOfRows);
    var expected = Math.min(size, Math.max(0, total - (page - 1) * size));
    var reason = !/^\d+$/.test(String(body.totalCount)) || total > 2000 ? 'total-count' :
        actualPage !== page ? 'page-number' : actualSize !== size ? 'page-size' :
            (allowZeroTotal && total === 0 ? body.items.length > size : body.items.length !== expected) ? 'item-count' : null;
    if (reason) {
        throw failure('INCOMPLETE_PAGE', false, {reason: reason, requestedPage: page, actualPage: actualPage,
            requestedSize: size, actualSize: actualSize, totalCount: total, itemCount: body.items.length,
            expectedItems: expected});
    }
    return body;
}
function create(options) {
    options = options || {};
    var transport = options.transport || https;
    var timeoutMs = options.timeoutMs || 5000;
    var size = options.pageSize || 100;
    var maxPages = options.maxPages || 20;
    var maxBytes = options.maxBytes || 2 * 1024 * 1024;
    function attempt(url, remainingMs, cb) {
        var done = false, request, response, timer;
        function finish(err, body) {
            if (done) { return; }
            done = true; clearTimeout(timer);
            if (err) {
                if (response && response.destroy) { response.destroy(); }
                if (request && request.destroy) { request.destroy(); }
            }
            cb(err, body);
        }
        timer = setTimeout(function () { finish(failure('TIMEOUT', true)); }, Math.max(1, Math.min(timeoutMs, remainingMs)));
        try {
            request = transport.get(url, {headers: {Accept: 'application/json'}}, function (res) {
                response = res;
                if (done) { res.destroy(); return; }
                var status = Number(res.statusCode) || 0;
                // 401/403 bodies tell an expired key from an unregistered one; other statuses stay generic.
                var classify = status === 401 || status === 403;
                if (status !== 200 && !classify) {
                    return finish(failure('HTTP_' + status, status >= 500 && status <= 599));
                }
                var chunks = [], bytes = 0;
                res.on('data', function (chunk) {
                    if (done) { return; }
                    bytes += chunk.length;
                    if (bytes > maxBytes) { return finish(failure('BODY_TOO_LARGE')); }
                    chunks.push(chunk);
                });
                res.on('error', function () { finish(failure('RESPONSE_ERROR', true)); });
                res.on('aborted', function () { finish(failure('RESPONSE_ABORTED', true)); });
                res.on('end', function () {
                    if (done) { return; }
                    var text = Buffer.concat(chunks).toString('utf8');
                    if (classify) { return finish(failure(rejectionCode(text, status))); }
                    var body;
                    try { body = JSON.parse(text); }
                    catch (_) { return finish(failure(gatewayCode(text) || 'INVALID_JSON')); }
                    if (body && body.OpenAPI_ServiceResponse) {
                        return finish(failure(gatewayCode(text) || 'PROVIDER_ERROR'));
                    }
                    finish(null, body);
                });
            });
            request.on('error', function (err) {
                finish(failure('TRANSPORT_ERROR', ['ECONNRESET','ETIMEDOUT','EPIPE','EAI_AGAIN'].indexOf(err.code) !== -1));
            });
        } catch (_) { finish(failure('REQUEST_ERROR')); }
    }
    // `deadline` (epoch ms) lets key failover share one budget; it defaults to a fresh budget.
    // `keyed` (key failover only): stop with KEY_EXHAUSTED before any attempt once another request has
    // marked this service/key exhausted, so the failover restarts with the next key (#2745 review R-1).
    function query(operation, key, params, cb, deadline, keyed) {
        var spec = Object.prototype.hasOwnProperty.call(OPERATIONS, operation) ? OPERATIONS[operation] : null;
        if (!spec) { return cb(failure('INVALID_OPERATION')); }
        var all = [], page = 1, total, calls = 0, zeroTotal = false, shortPage = false, seen = {};
        var observation = operation === STATION || operation === SIDO;
        deadline = deadline || Date.now() + (options.budgetMs || 30000);
        function next() {
            if (page > maxPages || Date.now() >= deadline) { return cb(failure('COLLECTION_LIMIT')); }
            var url;
            try { url = operationUrl(operation, key, Object.assign({}, params, {pageNo: page, numOfRows: size}), options.base); }
            catch (err) { return cb(err); }
            function request(retry) {
                if (Date.now() >= deadline) { return cb(failure('COLLECTION_LIMIT')); }
                if (keyed && exhausted(keyState(spec.service), key)) { return cb(failure('KEY_EXHAUSTED')); }
                calls++;
                attempt(url, deadline - Date.now(), function (err, payload) {
                    if (err) {
                        if (err.retryable && retry < 1) { return request(retry + 1); }
                        return cb(err);
                    }
                    var body;
                    try { body = envelope(payload, page, size, spec.item, observation); }
                    catch (e) { return cb(e); }
                    if (total !== undefined && total !== Number(body.totalCount)) { return cb(failure('CHANGED_TOTAL')); }
                    total = Number(body.totalCount);
                    if (page === 1 && observation && total === 0 && body.items.length) { zeroTotal = true; }
                    // Some observation operations report totalCount=0 despite returning rows. Confirm
                    // exhaustion with an empty terminal page; a short page alone never proves completeness.
                    if (zeroTotal) {
                        if (shortPage && body.items.length) {
                            return cb(failure('INCOMPLETE_PAGE', false, {reason: 'noncontiguous-page', requestedPage: page}));
                        }
                        if (all.length + body.items.length > 2000) { return cb(failure('COLLECTION_LIMIT')); }
                        for (var i = 0; i < body.items.length; i++) {
                            var item = body.items[i];
                            var id = JSON.stringify([operation === STATION ? item.stationName : item.cityName, item.dataTime]);
                            if (seen[id]) { return cb(failure('DUPLICATE_OBSERVATION')); }
                            seen[id] = true;
                        }
                        if (!body.items.length) { return cb(null, {list: all, calls: calls}); }
                        shortPage = body.items.length < size;
                        all = all.concat(body.items); page++; return next();
                    }
                    all = all.concat(body.items);
                    if (all.length < total) { page++; return next(); }
                    if (!all.length) { return cb(failure('EMPTY_ITEMS')); }
                    cb(null, {list: all, calls: calls});
                });
            }
            request(0);
        }
        next();
    }
    function fetch(sido, key, operation, cb, deadline, keyed) {
        if (operation !== STATION && operation !== SIDO) { return cb(failure('INVALID_OPERATION')); }
        query(operation, key, {sidoName: sido}, function (err, result) {
            if (err) { return cb(err); }
            result.parm = {sidoName: sido};
            cb(null, result);
        }, deadline, keyed);
    }
    // Operations on the same provider service share a preference and daily quotas (#3448).
    // Keep key text in memory only, never in logs.
    var services = new Map();
    function keyState(service) {
        if (!services.has(service)) {
            services.set(service, {preferred: -1, exhaustedUntil: new Map()});
        }
        return services.get(service);
    }
    // Wall clock for quota days; injectable for tests. Budgets and timeouts keep Date.now().
    var now = options.now || Date.now;
    function exhausted(state, key) {
        var until = state.exhaustedUntil.get(key);
        if (until === undefined) { return false; }
        if (now() < until) { return true; }
        state.exhaustedUntil.delete(key);
        return false;
    }
    // From the remembered key (otherwise the last entry) downward, wrapping once. A credential rejection
    // skips the key for this request; a quota rejection skips it until its KST day ends. Either way the
    // request restarts with the next key, so a key never repeats a page after such a rejection.
    function withKeys(keys, operation, run, cb) {
        if (!Array.isArray(keys) || !keys.length) { return cb(failure('NO_KEY')); }
        if (!Object.prototype.hasOwnProperty.call(OPERATIONS, operation)) { return cb(failure('INVALID_OPERATION')); }
        var state = keyState(OPERATIONS[operation].service);
        var preferred = state.preferred, n = keys.length;
        var start = preferred >= 0 && preferred < n ? preferred : n - 1;
        var rejected = [], quota = false, step = 0, deadline = Date.now() + (options.budgetMs || 30000);
        (function attemptKey() {
            while (step < n && exhausted(state, keys[(start - step + n) % n])) {
                rejected.push('QUOTA_EXHAUSTED');
                quota = true;
                step++;
            }
            if (step >= n) {
                // Quota clears with the next KST day; only an all-credential failure is NO_VALID_KEY.
                var none = failure(quota ? 'QUOTA_EXHAUSTED' : 'NO_VALID_KEY');
                none.rejected = rejected;
                return cb(none);
            }
            if (rejected.length && Date.now() >= deadline) { return cb(failure('COLLECTION_LIMIT')); }
            var current = (start - step + n) % n;
            step++;
            run(keys[current], deadline, function (err, result) {
                if (err && QUOTA.indexOf(err.code) !== -1) {
                    rejected.push(err.code);
                    quota = true;
                    var until = kstDayEnd(now());
                    state.exhaustedUntil.set(keys[current], until);
                    if (options.onKeyExhausted) { options.onKeyExhausted(operation, current, err.code, until); }
                    return attemptKey();
                }
                // Another request marked this key exhausted while this one was paging: no HTTP was sent.
                if (err && err.code === 'KEY_EXHAUSTED') {
                    rejected.push('QUOTA_EXHAUSTED');
                    quota = true;
                    return attemptKey();
                }
                if (err && INVALID_CREDENTIAL.indexOf(err.code) !== -1) {
                    rejected.push(err.code);
                    if (options.onKeyRejected) { options.onKeyRejected(operation, current, err.code); }
                    return attemptKey();
                }
                if (!err) { state.preferred = current; }
                cb(err, result);
            });
        })();
    }
    function fetchWithKeys(keys, sido, operation, cb) {
        withKeys(keys, operation, function (key, deadline, done) { fetch(sido, key, operation, done, deadline, true); }, cb);
    }
    function queryWithKeys(keys, operation, params, cb) {
        withKeys(keys, operation, function (key, deadline, done) { query(operation, key, params, done, deadline, true); }, cb);
    }
    return {fetch: fetch, query: query, fetchWithKeys: fetchWithKeys, queryWithKeys: queryWithKeys};
}
module.exports = {create: create, buildUrl: buildUrl, parseRows: parseRows, kstInstant: kstInstant, rejectionMetadata: rejectionMetadata,
    failure: failure, STATION: STATION, SIDO: SIDO, STATION_LIST: STATION_LIST, FORECAST: FORECAST, NEARBY: NEARBY};
