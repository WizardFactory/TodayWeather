'use strict';
// Small JSON-object store. The only registration writer is the coordinator.
function create(options) {
    options = options || {};
    if (!options.bucket) {
        throw new Error('PUSH_S3_BUCKET is required');
    }
    var client =
        options.client ||
        new (require('aws-sdk').S3)({
            region: options.region,
            maxRetries: 2,
            httpOptions: { connectTimeout: 2000, timeout: 5000 }
        });
    var prefix = (options.prefix || 'push/v2').replace(/\/+$/, '') + '/';
    function key(value) {
        if (typeof value !== 'string' || value.indexOf('..') !== -1 || value[0] === '/') {
            throw new Error('Invalid push object key');
        }
        return prefix + value;
    }
    var bucket = options.bucket;
    var versions = new Map();
    var store = {
        get: async function (name, limits) {
            var timer;
            try {
                var request = client.getObject({Bucket: options.bucket, Key: key(name)});
                var bytes = 0;
                if (limits) {
                    if (limits.timeoutMs <= 0) throw new Error('Push object deadline');
                    timer = setTimeout(function () { request.abort(); }, limits.timeoutMs);
                    request.on('httpData', function (chunk) {
                        bytes += chunk.length;
                        if (bytes > limits.maxBytes) request.abort();
                    });
                }
                var r = await request.promise();
                if (limits && r.Body.length > limits.maxBytes) throw new Error('Push object size');
                if (name.indexOf('registrations/') === 0) versions.set(name, r.ETag);
                return JSON.parse(r.Body.toString('utf8'));
            } catch (e) {
                if (e.code === 'NoSuchKey' || e.statusCode === 404) {
                    if (name.indexOf('registrations/') === 0) versions.set(name, null);
                    return null;
                }
                throw new Error('Push S3 read failed');
            } finally {
                clearTimeout(timer);
            }
        },
        put: async function (name, value, writeOptions) {
            var conditional = writeOptions && writeOptions.conditional;
            if (conditional && !versions.has(name)) await store.get(name);
            var expected = versions.get(name);
            if (conditional && expected === undefined) throw new Error('Push S3 ETag missing');
            var request = client.putObject({
                Bucket: bucket,
                Key: key(name),
                Body: JSON.stringify(value),
                ContentType: 'application/json',
                ServerSideEncryption: 'AES256'
            });
            // The locked SDK predates these PutObject model fields. Set the headers
            // before signing; keep the same precondition on every SDK retry.
            if (conditional || (writeOptions && writeOptions.immutable))
                request.on('build', function () {
                    if (!conditional || expected === null) request.httpRequest.headers['If-None-Match'] = '*';
                    else request.httpRequest.headers['If-Match'] = expected;
                });
            try {
                var result = await request.promise();
                if (conditional && !result.ETag) throw new Error('Push S3 ETag missing');
                if (conditional) versions.set(name, result.ETag);
            } catch (err) {
                versions.delete(name);
                throw err;
            }
        },
        list: async function (name) {
            var token,
                keys = [];
            do {
                var r = await client
                    .listObjectsV2({ Bucket: options.bucket, Prefix: key(name), ContinuationToken: token })
                    .promise();
                (r.Contents || []).forEach(function (x) {
                    keys.push(x.Key.slice(prefix.length));
                });
                token = r.IsTruncated ? r.NextContinuationToken : null;
            } while (token);
            return keys;
        }
    };
    return store;
}
async function mapLimit(items, limit, fn) {
    var index = 0,
        results = new Array(items.length);
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, async function () {
            while (index < items.length) {
                var i = index++;
                results[i] = await fn(items[i], i);
            }
        })
    );
    return results;
}
module.exports = { create: create, mapLimit: mapLimit };
