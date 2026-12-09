#!/usr/bin/env node
/**
 * Sync and verify AirKorea JSON layout profiles with AWS S3.
 * Supports uploading canonical 3-size seed JSONs + index.json, verifying S3 readback SHA-256 parity,
 * and offline/CLI Vision-LLM calibration of an unseen GIF with optional S3 upload.
 *
 * Never prints or writes AWS credentials; uses AWS_SDK / standard AWS credential chain (or aws CLI fallback).
 */
'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var childProcess = require('child_process');

var layout = require('../lib/airkoreaImageLayout');
var refiner = require('../lib/airkoreaLayoutRefiner');
var layoutStore = require('../lib/airkoreaLayoutStore');
var llmCalibrator = require('../lib/airkoreaLlmCalibrator');

var SEED_ORDER = ['608x772', '820x820', '820x830'];

function sha256Hex(strOrBuf) {
    return crypto.createHash('sha256').update(strOrBuf).digest('hex');
}

function parseCliArgs(argv) {
    var args = {
        uploadSeeds: false,
        verifyS3: false,
        calibrateGif: null,
        stream: 'PM10',
        expectedStart: null,
        sourceUrl: null,
        allowMissingTimestamps: false,
        uploadS3: false,
        outFile: null,
        bucket: process.env.AIRKOREA_LAYOUT_S3_BUCKET || '',
        prefix: process.env.AIRKOREA_LAYOUT_S3_PREFIX || layoutStore.DEFAULT_S3_PREFIX,
        region: process.env.AIRKOREA_LAYOUT_S3_REGION || process.env.AWS_REGION || layoutStore.DEFAULT_S3_REGION
    };
    for (var i = 0; i < argv.length; i++) {
        var a = argv[i];
        if (a === '--upload-seeds') args.uploadSeeds = true;
        else if (a === '--verify-s3') args.verifyS3 = true;
        else if (a === '--upload-s3') args.uploadS3 = true;
        else if (a === '--allow-missing-timestamps') args.allowMissingTimestamps = true;
        else if (a === '--calibrate-gif' && argv[i + 1]) args.calibrateGif = argv[++i];
        else if (a.indexOf('--calibrate-gif=') === 0) args.calibrateGif = a.slice(16);
        else if (a === '--stream' && argv[i + 1]) args.stream = argv[++i];
        else if (a.indexOf('--stream=') === 0) args.stream = a.slice(9);
        else if (a === '--expected-start' && argv[i + 1]) args.expectedStart = argv[++i];
        else if (a.indexOf('--expected-start=') === 0) args.expectedStart = a.slice(17);
        else if (a === '--source-url' && argv[i + 1]) args.sourceUrl = argv[++i];
        else if (a.indexOf('--source-url=') === 0) args.sourceUrl = a.slice(13);
        else if (a === '--out' && argv[i + 1]) args.outFile = argv[++i];
        else if (a.indexOf('--out=') === 0) args.outFile = a.slice(6);
        else if (a === '--bucket' && argv[i + 1]) args.bucket = argv[++i];
        else if (a.indexOf('--bucket=') === 0) args.bucket = a.slice(9);
        else if (a === '--prefix' && argv[i + 1]) args.prefix = argv[++i];
        else if (a.indexOf('--prefix=') === 0) args.prefix = a.slice(9);
        else if (a === '--region' && argv[i + 1]) args.region = argv[++i];
        else if (a.indexOf('--region=') === 0) args.region = a.slice(9);
        else throw new Error('Unknown argument: ' + a);
    }
    return args;
}

function resolveExpectedStartMs(args, streamType) {
    var fromUrl = args.sourceUrl ? layout.frameStart(args.sourceUrl, streamType) : NaN;
    var fromStr = args.expectedStart ? refiner.parseKstTimestamp(args.expectedStart) : NaN;
    if (args.expectedStart && !Number.isFinite(fromStr)) {
        throw new Error('Invalid --expected-start timestamp: ' + args.expectedStart);
    }
    if (Number.isFinite(fromUrl) && Number.isFinite(fromStr) && fromUrl !== fromStr) {
        throw new Error('Conflicting --source-url and --expected-start start times');
    }
    if (Number.isFinite(fromUrl)) return fromUrl;
    if (Number.isFinite(fromStr)) return fromStr;
    return NaN;
}

function findAwsCliBinary() {
    var candidates = ['aws', path.join(os.homedir(), '.local/bin/aws'), '/tmp/tw-aws-correlation-cli/bin/aws'];
    for (var i = 0; i < candidates.length; i++) {
        var bin = candidates[i];
        var res = childProcess.spawnSync(bin, ['--version'], { encoding: 'utf8' });
        if (res.status === 0) return bin;
    }
    return null;
}

function createTransportClient(args) {
    try {
        var AWS = require('aws-sdk');
        return new AWS.S3({
            region: args.region,
            maxRetries: 2,
            httpOptions: { connectTimeout: 3000, timeout: 10000 }
        });
    } catch (_noSdk) {
        // Fallback to standard AWS CLI subprocess when node aws-sdk is not installed
    }

    var awsBin = findAwsCliBinary();
    if (!awsBin) {
        throw new Error('Neither node aws-sdk nor aws CLI binary is installed');
    }

    var cliEnv = Object.assign({}, process.env, {
        AWS_DEFAULT_REGION: args.region,
        AWS_PAGER: ''
    });

    function runAws(subArgs) {
        var r = childProcess.spawnSync(awsBin, subArgs, { env: cliEnv, encoding: 'utf8' });
        if (r.status !== 0) {
            var errMsg = layoutStore.redactSecrets((r.stderr || r.stdout || 'aws s3api failed').trim());
            var err = new Error(errMsg);
            if (/NoSuchKey|Not Found|\(404\)/i.test(errMsg)) {
                err.code = 'NoSuchKey';
                err.statusCode = 404;
            }
            throw err;
        }
        return r.stdout;
    }

    return {
        getObject: function (params, cb) {
            var tmpOut = path.join(os.tmpdir(), 'tw-s3-get-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json');
            var body = null;
            var runErr = null;
            try {
                runAws(['s3api', 'get-object', '--bucket', params.Bucket, '--key', params.Key, tmpOut]);
                body = fs.readFileSync(tmpOut);
            } catch (err) {
                runErr = err;
            } finally {
                try { fs.unlinkSync(tmpOut); } catch (_e) {}
            }
            if (runErr) {
                if (cb) cb(runErr);
                return;
            }
            if (cb) cb(null, { Body: body });
        },
        putObject: function (params, cb) {
            var tmpIn = path.join(os.tmpdir(), 'tw-s3-put-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json');
            var runErr = null;
            try {
                fs.writeFileSync(tmpIn, params.Body, 'utf8');
                var putArgs = [
                    's3api', 'put-object',
                    '--bucket', params.Bucket,
                    '--key', params.Key,
                    '--body', tmpIn,
                    '--content-type', params.ContentType || 'application/json',
                    '--server-side-encryption', params.ServerSideEncryption || 'AES256'
                ];
                runAws(putArgs);
            } catch (err) {
                runErr = err;
            } finally {
                try { fs.unlinkSync(tmpIn); } catch (_e) {}
            }
            if (runErr) {
                if (cb) cb(runErr);
                return;
            }
            if (cb) cb(null, {});
        }
    };
}

function buildConfig(args) {
    return {
        size: { width: '608', height: '772' },
        pixel_pos: { left: '11', right: '597', top: '42', bottom: '761' },
        coordi: { top_lat: '39.4289', bottom_lat: '32.6479', left_lon: '124.0217', right_lon: '131.1222' },
        explicitOverrides: { size: false, pixel_pos: false, coordi: false },
        s3: {
            bucket: args.bucket,
            prefix: args.prefix,
            region: args.region,
            cacheTtlMs: 0,
            timeoutMs: 10000
        }
    };
}

function saveViaPromise(profile, streamType, cfg, client) {
    return new Promise(function (resolve, reject) {
        layoutStore.saveProfileAsync(profile, streamType, cfg, { s3Client: client, strictS3: true }, function (err, res) {
            if (err) return reject(err);
            resolve(res);
        });
    });
}

function getObjectRaw(client, bucket, key) {
    return new Promise(function (resolve, reject) {
        client.getObject({ Bucket: bucket, Key: key }, function (err, data) {
            if (err) return reject(err);
            var buf = Buffer.isBuffer(data.Body) ? data.Body : Buffer.from(String(data.Body), 'utf8');
            resolve(buf);
        });
    });
}

function putObjectRaw(client, bucket, key, body) {
    return new Promise(function (resolve, reject) {
        client.putObject({
            Bucket: bucket,
            Key: key,
            Body: body,
            ContentType: 'application/json',
            ServerSideEncryption: 'AES256'
        }, function (err, data) {
            if (err) return reject(err);
            resolve(data);
        });
    });
}

async function uploadAndVerifySeeds(args, upload) {
    if (!args.bucket) {
        throw new Error('Missing S3 bucket (--bucket or AIRKOREA_LAYOUT_S3_BUCKET)');
    }
    var cfg = buildConfig(args);
    var client = createTransportClient(args);
    var seedItems = [];

    for (var i = 0; i < SEED_ORDER.length; i++) {
        var id = SEED_ORDER[i];
        var profile = layout.SEED_PROFILES[id];
        refiner.validateProfileStructure(profile);
        var key = layoutStore.objectKey(profile.canvas.width, profile.canvas.height, 'ANY', cfg);
        var canonicalBody = JSON.stringify(profile, null, 2);
        var expectedSha = sha256Hex(canonicalBody);

        if (upload) {
            await saveViaPromise(profile, 'ANY', cfg, client);
        }

        var readBuf = await getObjectRaw(client, args.bucket, key);
        var actualSha = sha256Hex(readBuf);
        if (actualSha !== expectedSha) {
            throw new Error('S3 SHA-256 mismatch for ' + key + ': expected ' + expectedSha + ', got ' + actualSha);
        }
        var reparsed = JSON.parse(readBuf.toString('utf8'));
        refiner.validateProfileStructure(reparsed);
        seedItems.push({
            key: key,
            profileId: reparsed.profileId,
            canvas: reparsed.canvas,
            pollutant: reparsed.pollutant,
            source: reparsed.source,
            sha256: actualSha
        });
    }

    var prefix = layoutStore.resolveS3Config(cfg).prefix;
    var indexKey = prefix ? (prefix + '/index.json') : 'index.json';
    var indexDoc = {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        profiles: seedItems
    };
    var indexStr = JSON.stringify(indexDoc, null, 2);
    if (upload) {
        await putObjectRaw(client, args.bucket, indexKey, indexStr);
    }
    var readIndexBuf = await getObjectRaw(client, args.bucket, indexKey);
    var parsedIndex = JSON.parse(readIndexBuf.toString('utf8'));
    if (!parsedIndex || !Array.isArray(parsedIndex.profiles) || parsedIndex.profiles.length < 3) {
        throw new Error('Invalid S3 index.json readback at ' + indexKey);
    }

    return {
        ok: true,
        action: upload ? 'upload-seeds' : 'verify-s3',
        bucket: args.bucket,
        prefix: prefix,
        region: args.region,
        indexKey: indexKey,
        indexSha256: sha256Hex(readIndexBuf),
        profiles: seedItems
    };
}

async function calibrateSingleGif(args, deps) {
    var d = deps || {};
    var getPixelsFn = d.getPixels || require('get-pixels');
    var calibrator = d.calibrator || llmCalibrator;
    var layoutMod = d.layout || layout;
    var gifPath = path.resolve(args.calibrateGif);
    var pixels = await new Promise(function (resolve, reject) {
        getPixelsFn(gifPath, 'image/gif', function (err, px) {
            if (err) return reject(err);
            resolve(px);
        });
    });

    var streamType = args.stream === 'PM25' || args.stream === 'PM2P5' ? 'PM25' : 'PM10';
    var cfg = buildConfig(args);
    var expectedStartMs = resolveExpectedStartMs(args, streamType);
    var requireTimestamps = !args.allowMissingTimestamps;
    var calRes = await new Promise(function (resolve, reject) {
        calibrator.calibrateAsync(pixels, {
            streamType: streamType,
            requireTimestamps: requireTimestamps,
            expectedStartMs: Number.isFinite(expectedStartMs) ? expectedStartMs : undefined,
            config: cfg,
            saveCache: false
        }, function (err, res) {
            if (err) return reject(err);
            resolve(res);
        });
    });

    if (!calRes || !calRes.ok || !calRes.profile) {
        throw new Error('Calibration failed: ' + (calRes && calRes.reason ? calRes.reason : 'unknown'));
    }

    var validationStartMs = Number.isFinite(expectedStartMs)
        ? expectedStartMs
        : (Number.isFinite(calRes.firstFrameMs)
            ? calRes.firstFrameMs
            : (calRes.profile.verification && calRes.profile.verification.firstFrameKst
                ? refiner.parseKstTimestamp(calRes.profile.verification.firstFrameKst)
                : NaN));

    layoutMod.validate(pixels, cfg, {
        dynamicProfile: calRes.profile,
        streamType: streamType,
        expectedStartMs: Number.isFinite(validationStartMs) ? validationStartMs : undefined
    });

    if (args.outFile) {
        fs.writeFileSync(path.resolve(args.outFile), JSON.stringify(calRes.profile, null, 2), 'utf8');
    }

    var uploadResult = null;
    if (args.uploadS3) {
        if (!args.bucket) throw new Error('Missing S3 bucket for --upload-s3');
        var client = createTransportClient(args);
        uploadResult = await saveViaPromise(calRes.profile, streamType, cfg, client);
    }

    return {
        ok: true,
        action: 'calibrate-gif',
        gif: gifPath,
        provider: calRes.provider,
        model: calRes.model,
        profileId: calRes.profile.profileId,
        canvas: calRes.profile.canvas,
        upload: uploadResult
    };
}

async function main() {
    var args = parseCliArgs(process.argv.slice(2));
    var out;
    if (args.uploadSeeds) {
        out = await uploadAndVerifySeeds(args, true);
    } else if (args.verifyS3) {
        out = await uploadAndVerifySeeds(args, false);
    } else if (args.calibrateGif) {
        out = await calibrateSingleGif(args);
    } else {
        throw new Error('Specify --upload-seeds, --verify-s3, or --calibrate-gif <path>');
    }
    console.log(layoutStore.redactSecrets(JSON.stringify(out, null, 2)));
}

module.exports = {
    parseCliArgs: parseCliArgs,
    resolveExpectedStartMs: resolveExpectedStartMs,
    createTransportClient: createTransportClient,
    uploadAndVerifySeeds: uploadAndVerifySeeds,
    calibrateSingleGif: calibrateSingleGif
};

if (require.main === module) {
    main().catch(function (err) {
        console.error(layoutStore.redactSecrets(err && err.stack ? err.stack : String(err)));
        process.exit(1);
    });
}
