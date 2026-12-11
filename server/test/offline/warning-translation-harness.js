'use strict';
// Shared boundaries for the #2612 warning translation checks: an in-memory Mongo (native collections and
// mongoose-style models), a fake mongoose installed through push-harness stubModules, and a loopback
// OpenAI Responses stub. Node 10 compatible: no optional chaining, nullish coalescing or replaceAll.
var http = require('http');
var crypto = require('crypto');
var pushHarness = require('./push-harness');

var ENDPOINT = 'https://api.openai.com/v1/responses';

function clone(value) {
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') {
        var copy = {};
        Object.keys(value).forEach(function (key) { copy[key] = clone(value[key]); });
        return copy;
    }
    return value;
}

function same(a, b) {
    if (a instanceof Date || b instanceof Date) return new Date(a).getTime() === new Date(b).getTime();
    return a === b;
}

function isOperator(value) {
    return value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) &&
        Object.keys(value).length > 0 && Object.keys(value).every(function (key) { return key.charAt(0) === '$'; });
}

function matches(doc, filter) {
    return Object.keys(filter || {}).every(function (key) {
        var cond = filter[key];
        var value = doc[key];
        if (!isOperator(cond)) return same(value, cond);
        return Object.keys(cond).every(function (op) {
            var arg = cond[op];
            if (op === '$in') return arg.some(function (item) { return same(value, item); });
            if (op === '$exists') return arg ? value !== undefined : value === undefined;
            if (value === undefined || value === null) return op === '$ne' ? arg !== value : false;
            if (op === '$lt') return value < arg;
            if (op === '$lte') return value <= arg;
            if (op === '$gt') return value > arg;
            if (op === '$gte') return value >= arg;
            if (op === '$ne') return !same(value, arg);
            throw new Error('Unsupported operator ' + op);
        });
    });
}

function duplicate() {
    var error = new Error('E11000 duplicate key error');
    error.code = 11000;
    return error;
}

function applyUpdate(doc, update, inserting) {
    if (inserting && update.$setOnInsert) Object.assign(doc, clone(update.$setOnInsert));
    if (update.$set) Object.assign(doc, clone(update.$set));
    Object.keys(update.$inc || {}).forEach(function (key) { doc[key] = (doc[key] || 0) + update.$inc[key]; });
    Object.keys(update.$unset || {}).forEach(function (key) { delete doc[key]; });
    return doc;
}

/** Native-driver style collection: the subset used by the translation stores. */
function Collection(db, name) {
    this.db = db;
    this.name = name;
    this.docs = [];
}
Collection.prototype._op = function (op) {
    var self = this;
    self.db.ops.push({collection: self.name, op: op});
    if (self.db.fail && self.db.fail(self.name, op)) return Promise.reject(new Error('injected ' + op + ' failure'));
    var gate = self.db.gate && self.db.gate(self.name, op);
    return gate ? gate : Promise.resolve();
};
Collection.prototype._find = function (filter) {
    return this.docs.filter(function (doc) { return matches(doc, filter); });
};
Collection.prototype._upsert = function (filter, update, options) {
    var existing = this._find(filter)[0];
    if (existing) return {doc: applyUpdate(existing, update, false), matched: 1};
    if (!options || !options.upsert) return {doc: null, matched: 0};
    var seed = {};
    Object.keys(filter).forEach(function (key) { if (!isOperator(filter[key])) seed[key] = clone(filter[key]); });
    if (seed._id !== undefined && this.docs.some(function (doc) { return same(doc._id, seed._id); })) throw duplicate();
    var doc = applyUpdate(seed, update, true);
    this.docs.push(doc);
    return {doc: doc, matched: 0, upserted: 1};
};
Collection.prototype.find = function (filter, options) {
    var self = this;
    self.lastFindOptions = options;
    var sortSpec = null;
    var limitCount = null;
    var cursor = {
        sort: function (spec) { sortSpec = spec; return cursor; },
        limit: function (n) { limitCount = n; return cursor; },
        toArray: function () {
            return self._op('find').then(function () {
                var list = self._find(filter);
                if (sortSpec) {
                    var key = Object.keys(sortSpec)[0];
                    var dir = sortSpec[key];
                    list = list.slice().sort(function (a, b) {
                        var av = a[key] instanceof Date ? a[key].getTime() : a[key];
                        var bv = b[key] instanceof Date ? b[key].getTime() : b[key];
                        return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
                    });
                }
                if (typeof limitCount === 'number') list = list.slice(0, limitCount);
                return clone(list);
            });
        }
    };
    return cursor;
};
Collection.prototype.deleteMany = function (filter) {
    var self = this;
    return self._op('deleteMany').then(function () {
        var before = self.docs.length;
        self.docs = self.docs.filter(function (doc) { return !matches(doc, filter); });
        return {deletedCount: before - self.docs.length};
    });
};
Collection.prototype.findOne = function (filter) {
    var self = this;
    return self._op('findOne').then(function () { return clone(self._find(filter)[0] || null); });
};
Collection.prototype.insertOne = function (doc) {
    var self = this;
    return self._op('insertOne').then(function () {
        if (self.docs.some(function (item) { return same(item._id, doc._id); })) throw duplicate();
        self.docs.push(clone(doc));
        return {insertedCount: 1};
    });
};
Collection.prototype.updateOne = function (filter, update, options) {
    var self = this;
    return self._op('updateOne').then(function () {
        var result = self._upsert(filter, update, options);
        return {matchedCount: result.matched, upsertedCount: result.upserted || 0};
    });
};
Collection.prototype.findOneAndUpdate = function (filter, update, options) {
    var self = this;
    return self._op('findOneAndUpdate').then(function () {
        var before = clone(self._find(filter)[0] || null);
        var result = self._upsert(filter, update, options);
        return {value: options && options.returnOriginal === false ? clone(result.doc) : before};
    });
};

function memoryDb() {
    var collections = {};
    var db = {
        ops: [],
        gate: null,
        fail: null,
        collection: function (name) {
            if (!collections[name]) collections[name] = new Collection(db, name);
            return collections[name];
        },
        count: function (name, op) {
            return db.ops.filter(function (entry) { return entry.collection === name && (!op || entry.op === op); }).length;
        }
    };
    return db;
}

/** mongoose-style model with the callback chains used by the collector and the controller. */
function memoryModel(statics) {
    var docs = [];
    var model = {
        docs: docs,
        failFind: false,
        find: function (query) {
            var result = docs.filter(function (doc) { return matches(doc, query); });
            var chain = {
                sort: function (spec) {
                    var key = Object.keys(spec)[0];
                    result = result.slice().sort(function (a, b) {
                        return (new Date(a[key]).getTime() - new Date(b[key]).getTime()) * spec[key];
                    });
                    return chain;
                },
                limit: function (n) { result = result.slice(0, n); return chain; },
                lean: function () { return chain; },
                exec: function (callback) {
                    var out = clone(result);
                    setImmediate(function () { model.failFind ? callback(new Error('find failed')) : callback(null, out); });
                }
            };
            return chain;
        },
        update: function (query, doc, options, callback) {
            var existing = docs.filter(function (item) { return matches(item, query); })[0];
            if (existing) Object.assign(existing, clone(doc));
            else if (options && options.upsert) docs.push(Object.assign(clone(query), clone(doc)));
            setImmediate(function () { callback(null, {}); });
        }
    };
    Object.keys(statics || {}).forEach(function (key) { model[key] = statics[key]; });
    return model;
}

function fakeMongoose(db) {
    var models = {};
    function Schema(definition) { this.definition = definition; this.statics = {}; this.index = function () {}; }
    Schema.Types = {Mixed: Object, ObjectId: String};
    return {
        Schema: Schema,
        models: models,
        model: function (name, schema) {
            if (!models[name]) models[name] = memoryModel(schema && schema.statics);
            return models[name];
        },
        connection: {readyState: 1, db: db}
    };
}

/**
 * Install the in-memory mongoose before loading server modules. Returns the shared boundaries.
 * @param {{stubs?: Object}} options extra stubModules entries
 */
function install(options) {
    options = options || {};
    var db = memoryDb();
    var mongoose = fakeMongoose(db);
    var stubs = Object.assign({
        mongoose: mongoose,
        // The v000903 KMA router builds the town middleware list at load; /special does not use it.
        'controllers/controllerTown24h.js': function ControllerTown24h() {
            return new Proxy({}, {get: function () { return function (req, res, next) { next(); }; }});
        }
    }, options.stubs || {});
    pushHarness.stubModules(stubs);
    return {db: db, mongoose: mongoose};
}

function numbersOf(text) { return String(text).match(/\d+(?:[.,]\d+)?/g) || []; }

/** Deterministic Hangul-free translation that keeps every number of the source. */
function fakeTranslation(target, source) {
    var tag = crypto.createHash('sha1').update(source).digest('hex').slice(0, 6).replace(/\d/g, function (d) {
        return 'ghijklmnop'.charAt(Number(d));
    });
    var numbers = numbersOf(source);
    return target.toUpperCase() + ' ' + tag + (numbers.length ? ' ' + numbers.join(' ') : '');
}

/**
 * Loopback OpenAI Responses endpoint. handler(job, body, request) may return
 * {status, raw} to send a raw response, {delay, next} to wait before answering with next, or an array of
 * translations.
 */
function openaiStub(handler) {
    var stub = {requests: [], handler: handler || null, server: null, url: null};
    stub.server = http.createServer(function (req, res) {
        var input = '';
        req.on('data', function (chunk) { input += chunk; });
        req.on('end', function () {
            var body = JSON.parse(input);
            var job = JSON.parse(body.input);
            var entry = {body: body, job: job, headers: req.headers, path: req.url};
            stub.requests.push(entry);
            var decided = stub.handler ? stub.handler(job, body, entry) : null;
            Promise.resolve(decided).then(function (result) {
                if (result && result.delay) {
                    return new Promise(function (resolve) { setTimeout(resolve, result.delay); }).then(function () {
                        return result.next;
                    });
                }
                return result;
            }).then(function (result) {
                if (res.destroyed || res.finished) return;
                if (result && result.status) {
                    res.statusCode = result.status;
                    return res.end(result.raw || '{}');
                }
                var translations = Array.isArray(result) ? result : job.segments.map(function (source) {
                    return fakeTranslation(job.target, source);
                });
                var response = {status: 'completed', usage: {input_tokens: 100 + job.segments.length, output_tokens: 40},
                    output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify({translations: translations})}]}]};
                if (result && result.raw) return res.end(result.raw);
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify(response));
            }).catch(function () { res.statusCode = 500; res.end('{}'); });
        });
    });
    stub.start = function () {
        return new Promise(function (resolve) {
            stub.server.listen(0, '127.0.0.1', function () {
                stub.url = 'http://127.0.0.1:' + stub.server.address().port + '/v1/responses';
                resolve(stub);
            });
        });
    };
    stub.request = function (url, options, callback) {
        if (url !== ENDPOINT) throw new Error('Unexpected translation endpoint ' + url);
        return http.request(stub.url, options, callback);
    };
    stub.close = function () {
        return new Promise(function (resolve) { stub.server.close(function () { resolve(); }); });
    };
    return stub;
}

function get(port, path, language) {
    return new Promise(function (resolve, reject) {
        var headers = {};
        if (language) headers['Accept-Language'] = language;
        var req = http.request({host: '127.0.0.1', port: port, method: 'GET', path: path, headers: headers}, function (res) {
            var data = '';
            res.setEncoding('utf8');
            res.on('data', function (chunk) { data += chunk; });
            res.on('end', function () { resolve({status: res.statusCode, headers: res.headers, body: data}); });
        });
        req.setTimeout(5000, function () { req.abort(); reject(new Error('GET ' + path + ' timed out')); });
        req.on('error', reject);
        req.end();
    });
}

module.exports = {
    ENDPOINT: ENDPOINT,
    clone: clone,
    matches: matches,
    memoryDb: memoryDb,
    memoryModel: memoryModel,
    fakeMongoose: fakeMongoose,
    install: install,
    numbersOf: numbersOf,
    fakeTranslation: fakeTranslation,
    openaiStub: openaiStub,
    get: get,
    logger: pushHarness.logger,
    runner: pushHarness.runner
};
