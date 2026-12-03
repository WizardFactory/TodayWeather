/**
 * CAMS European pollen forecast via Open-Meteo AWS Open Data (CC BY 4.0, #3073).
 *
 * Reads hourly European species concentrations from S3 `.om` time chunks using HTTP Range
 * requests, aggregates them by local calendar day in the viewed country's time zone, and
 * emits daily maximum grains/m^3 without touching Google Pollen quota.
 */
'use strict';

const https = require('node:https');

const S3_BASE = 'https://openmeteo.s3.amazonaws.com';
const LATEST_URL = S3_BASE + '/data_spatial/cams_europe/latest.json';
const ATTRIBUTION = 'Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)';
const HOUR_SECONDS = 3600;
const CHUNK_HOURS = 193;
const CHUNK_SECONDS = CHUNK_HOURS * HOUR_SECONDS;
const GRID_LAT_NORTH = 71.95;
const GRID_LON_WEST = -24.95;
const GRID_STEP = 0.1;
const GRID_HEIGHT = 420;
const GRID_WIDTH = 700;
const DEFAULT_META_TTL_MS = 15 * 60 * 1000;
const DEFAULT_FAIL_COOLDOWN_MS = 60 * 1000;
const DEFAULT_TIMEOUT_MS = 2500;
const MAX_META_BYTES = 65536;
const MAX_RANGE_BYTES = 1048576;
const MAX_CELL_CACHE = 512;
const DEFAULT_MAX_INFLIGHT_CELLS = 16;
const TAIL_PREFETCH_BYTES = 4096;

const COUNTRY_TIMEZONES = {
    AT: 'Europe/Vienna',
    BE: 'Europe/Brussels',
    CH: 'Europe/Zurich',
    DE: 'Europe/Berlin',
    ES: 'Europe/Madrid',
    FR: 'Europe/Paris',
    GB: 'Europe/London',
    IE: 'Europe/Dublin',
    PT: 'Europe/Lisbon'
};

const SUPPORTED_COUNTRIES = new Set(Object.keys(COUNTRY_TIMEZONES));

const SPECIES = [
    {variable: 'alder_pollen', code: 'ALDER'},
    {variable: 'birch_pollen', code: 'BIRCH'},
    {variable: 'grass_pollen', code: 'GRASS'},
    {variable: 'mugwort_pollen', code: 'MUGWORT'},
    {variable: 'olive_pollen', code: 'OLIVE'},
    {variable: 'ragweed_pollen', code: 'RAGWEED'}
];

function gridCell(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat < 30.0 || lat > 72.0 || lon < -25.0 || lon > 45.0) {
        return null;
    }
    const y = Math.round((GRID_LAT_NORTH - lat) / GRID_STEP);
    const x = Math.round((lon - GRID_LON_WEST) / GRID_STEP);
    if (y < 0 || y >= GRID_HEIGHT || x < 0 || x >= GRID_WIDTH) {
        return null;
    }
    return {y, x};
}

function timeZoneFor(country, location) {
    if (country === 'PT' && location) {
        if (location.lon < -20) return 'Atlantic/Azores';
        if (location.lat < 34 && location.lon < -15) return 'Atlantic/Madeira';
    }
    return COUNTRY_TIMEZONES[country] || null;
}

const dateFormatters = new Map();
function localDate(date, timeZone) {
    let fmt = dateFormatters.get(timeZone);
    if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        dateFormatters.set(timeZone, fmt);
    }
    const parts = fmt.formatToParts(date);
    let y = '', m = '', d = '';
    for (const part of parts) {
        if (part.type === 'year') y = part.value;
        else if (part.type === 'month') m = part.value;
        else if (part.type === 'day') d = part.value;
    }
    return `${y}-${m}-${d}`;
}

function expectedLocalDayHours(dateLocal, timeZone) {
    const [y, m, d] = dateLocal.split('-').map(Number);
    const utcMidMs = Date.UTC(y, m - 1, d, 0, 0, 0);
    let count = 0;
    for (let h = -6; h <= 30; h++) {
        if (localDate(new Date(utcMidMs + h * 3600000), timeZone) === dateLocal) {
            count++;
        }
    }
    return count;
}

function chunkCoordinates(timestampsSec) {
    const segments = [];
    for (let i = 0; i < timestampsSec.length; i++) {
        const ts = timestampsSec[i];
        const chunkId = Math.floor(ts / CHUNK_SECONDS);
        const idx = Math.floor((ts - chunkId * CHUNK_SECONDS) / HOUR_SECONDS);
        const prev = segments[segments.length - 1];
        if (prev && prev.chunkId === chunkId && prev.endIdx === idx) {
            prev.endIdx = idx + 1;
        } else {
            segments.push({chunkId, startIdx: idx, endIdx: idx + 1});
        }
    }
    return segments;
}

function aggregateLocalDays(timestampsSec, seriesByCode, timeZone, now) {
    const todayLocal = localDate(now, timeZone);
    const byDay = new Map();
    for (let i = 0; i < timestampsSec.length; i++) {
        const day = localDate(new Date(timestampsSec[i] * 1000), timeZone);
        if (day < todayLocal) continue;
        let indices = byDay.get(day);
        if (!indices) {
            indices = [];
            byDay.set(day, indices);
        }
        indices.push(i);
    }
    const days = [];
    for (const dateLocal of Array.from(byDay.keys()).sort()) {
        const indices = byDay.get(dateLocal);
        const expectedHours = expectedLocalDayHours(dateLocal, timeZone);
        if (indices.length !== expectedHours) {
            continue;
        }
        const plants = [];
        let anyCompleteSpecies = false;
        for (const {code} of SPECIES) {
            const series = seriesByCode[code];
            let max = -1;
            let validCount = 0;
            if (series) {
                for (const idx of indices) {
                    const v = series[idx];
                    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
                        if (validCount === 0 || v > max) max = v;
                        validCount++;
                    }
                }
            }
            if (validCount === expectedHours) {
                anyCompleteSpecies = true;
                const rounded = Math.round(max * 10) / 10;
                plants.push({code, concentration: rounded === 0 ? 0 : rounded});
            } else {
                plants.push({code});
            }
        }
        if (anyCompleteSpecies) {
            days.push({dateLocal, hours: expectedHours, plants, types: []});
        }
    }
    return days;
}

function parseLatestMeta(raw, nowMs) {
    if (!raw || typeof raw !== 'object' || raw.completed !== true) {
        return null;
    }
    const refMs = typeof raw.reference_time === 'string' ? Date.parse(raw.reference_time) : NaN;
    if (!Number.isFinite(refMs) || refMs > nowMs + 6 * 3600000 || nowMs - refMs > 48 * 3600000) {
        return null;
    }
    if (!Array.isArray(raw.valid_times) || !raw.valid_times.length) {
        return null;
    }
    const timestampsSec = [];
    for (let i = 0; i < raw.valid_times.length; i++) {
        const ms = typeof raw.valid_times[i] === 'string' ? Date.parse(raw.valid_times[i]) : NaN;
        if (!Number.isFinite(ms) || ms % (HOUR_SECONDS * 1000) !== 0) {
            return null;
        }
        const sec = ms / 1000;
        if (i > 0 && sec !== timestampsSec[i - 1] + HOUR_SECONDS) {
            return null;
        }
        timestampsSec.push(sec);
    }
    const refSec = Math.floor(refMs / 1000);
    const modifiedKey = typeof raw.last_modified_time === 'string' ? raw.last_modified_time : '';
    return {
        runKey: `${refSec}:${modifiedKey}`,
        referenceTime: new Date(refMs).toISOString(),
        refSec,
        timestampsSec
    };
}

function httpGetBuffer(agent, url, headers, maxBytes, timeoutMs, transport) {
    transport = transport || https;
    return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        function fail(err) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            reject(err);
        }
        const req = transport.get(url, {agent, headers}, res => {
            if (res.statusCode !== 200 && res.statusCode !== 206) {
                const err = new Error(`HTTP ${res.statusCode}`);
                err.statusCode = res.statusCode;
                fail(err);
                res.destroy();
                return;
            }
            const chunks = [];
            let size = 0;
            res.on('data', chunk => {
                if (settled) return;
                size += chunk.length;
                if (size > maxBytes) {
                    const err = new Error('Response exceeds max size');
                    fail(err);
                    req.destroy(err);
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks)
                });
            });
            res.on('error', fail);
            res.on('aborted', () => fail(new Error('Response aborted')));
        });
        timer = setTimeout(() => {
            const err = new Error('Request timeout');
            fail(err);
            req.destroy(err);
        }, timeoutMs);
        req.on('close', () => {
            if (timer) clearTimeout(timer);
        });
        req.on('error', fail);
    });
}

function createOmHttpBackend(agent, url, timeoutMs, transport) {
    let totalSize;
    let tailStart = -1;
    let tailBuf = null;
    let etag = null;
    let countPromise = null;

    async function ensureTailAndSize() {
        if (totalSize !== undefined) return totalSize;
        if (!countPromise) {
            countPromise = (async () => {
                const res = await httpGetBuffer(
                    agent, url, {Range: `bytes=-${TAIL_PREFETCH_BYTES}`}, TAIL_PREFETCH_BYTES + 1024, timeoutMs, transport
                );
                const hdrEtag = res.headers && typeof res.headers.etag === 'string' && res.headers.etag ? res.headers.etag : null;
                if (res.status === 206 && res.headers['content-range']) {
                    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers['content-range']);
                    if (!match) throw new Error('Invalid Content-Range');
                    const start = Number(match[1]);
                    const end = Number(match[2]);
                    const total = Number(match[3]);
                    if (res.body.length !== end - start + 1) {
                        throw new Error('Range length mismatch');
                    }
                    etag = hdrEtag;
                    tailStart = start;
                    tailBuf = res.body;
                    totalSize = total;
                    return totalSize;
                }
                if (res.status === 200) {
                    etag = hdrEtag;
                    tailStart = 0;
                    tailBuf = res.body;
                    totalSize = res.body.length;
                    return totalSize;
                }
                throw new Error(`Unexpected tail status ${res.status}`);
            })();
        }
        return countPromise;
    }

    return {
        count: ensureTailAndSize,
        async getBytes(offset, count) {
            if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || count > MAX_RANGE_BYTES) {
                throw new Error('Invalid OM byte range');
            }
            const size = await ensureTailAndSize();
            if (offset + count > size) {
                throw new Error('OM byte range out of bounds');
            }
            if (count === 0) return new Uint8Array(0);
            if (tailBuf && offset >= tailStart && offset + count <= tailStart + tailBuf.length) {
                const rel = offset - tailStart;
                return new Uint8Array(tailBuf.buffer, tailBuf.byteOffset + rel, count);
            }
            const headers = {Range: `bytes=${offset}-${offset + count - 1}`};
            if (etag) {
                headers['If-Match'] = etag;
            }
            let res;
            try {
                res = await httpGetBuffer(agent, url, headers, count + 1024, timeoutMs, transport);
            } catch (err) {
                if (err && err.statusCode === 412) {
                    err.code = 'EOM_ETAG_MISMATCH';
                }
                throw err;
            }
            const resEtag = res.headers && typeof res.headers.etag === 'string' && res.headers.etag ? res.headers.etag : null;
            if (etag && resEtag && resEtag !== etag) {
                const err = new Error('OM ETag changed during range read');
                err.code = 'EOM_ETAG_MISMATCH';
                throw err;
            }
            if (res.body.length !== count) {
                throw new Error(`Short OM range read: got ${res.body.length}, expected ${count}`);
            }
            return new Uint8Array(res.body.buffer, res.body.byteOffset, res.body.byteLength);
        }
    };
}

function defaultOpenReader(agent, url, minValidSec, timeoutMs, transport) {
    const {OmFileReader, OmDataType} = require('@openmeteo/file-reader');
    const backend = createOmHttpBackend(agent, url, timeoutMs, transport);
    return OmFileReader.create(backend).then(async reader => {
        try {
            const dims = reader.getDimensions();
            if (!Array.isArray(dims) || dims.length !== 3 ||
                dims[0] !== GRID_HEIGHT || dims[1] !== GRID_WIDTH || dims[2] !== CHUNK_HOURS) {
                throw new Error('Unexpected CAMS OM chunk dimensions');
            }
            const lastNode = await reader.getChildByName('forecast_last_valid_time');
            if (lastNode) {
                try {
                    const rawLastValid = lastNode.readScalar(lastNode.dataType());
                    const chunkLastValid = rawLastValid === null || rawLastValid === undefined ? NaN : Number(rawLastValid);
                    if (Number.isFinite(chunkLastValid) && chunkLastValid < minValidSec) {
                        throw new Error('Stale CAMS OM chunk');
                    }
                } finally {
                    lastNode.dispose();
                }
            }
            return {
                async readCellSeries(y, x, startIdx, endIdx) {
                    return reader.read({
                        type: OmDataType.FloatArray,
                        ranges: [
                            {start: y, end: y + 1},
                            {start: x, end: x + 1},
                            {start: startIdx, end: endIdx}
                        ]
                    });
                },
                dispose() {
                    reader.dispose();
                }
            };
        } catch (err) {
            try { reader.dispose(); } catch (_) {}
            throw err;
        }
    });
}

function createCamsEuropeForecast(deps) {
    deps = deps || {};
    const timeoutMs = deps.timeoutMs || DEFAULT_TIMEOUT_MS;
    const metaTtlMs = deps.metaTtlMs || DEFAULT_META_TTL_MS;
    const failCooldownMs = deps.failCooldownMs || DEFAULT_FAIL_COOLDOWN_MS;
    const maxInflightCells = deps.maxInflightCells || DEFAULT_MAX_INFLIGHT_CELLS;
    const transport = deps.transport || https;
    const s3Base = deps.s3Base || S3_BASE;
    const latestUrl = s3Base + '/data_spatial/cams_europe/latest.json';
    const agent = deps.agent || new transport.Agent({keepAlive: true, maxSockets: 12});
    const fetchMeta = deps.fetchMeta || (async () => {
        const res = await httpGetBuffer(agent, latestUrl, {}, MAX_META_BYTES, timeoutMs, transport);
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        return JSON.parse(res.body.toString('utf8'));
    });
    const openReader = deps.openReader || ((variable, chunkId, minValidSec) => {
        const url = `${s3Base}/data/cams_europe/${variable}/chunk_${chunkId}.om`;
        return defaultOpenReader(agent, url, minValidSec, timeoutMs, transport);
    });

    let metaState = null;
    let metaPromise = null;
    let metaRetryAt = 0;

    let activeRun = null; // { runKey, readers: Map<string, Promise>, staleReaders: Promise[], activeReads: number, retired: boolean }
    const cellCache = new Map();
    const cellInflight = new Map();

    function disposeReaderPromise(promise) {
        promise.then(reader => {
            try { reader.dispose(); } catch (_) {}
        }).catch(() => {});
    }

    function maybeDisposeRun(run) {
        if (!run || run.activeReads > 0) return;
        for (const promise of run.staleReaders) {
            disposeReaderPromise(promise);
        }
        run.staleReaders.length = 0;
        if (!run.retired) return;
        for (const promise of run.readers.values()) {
            disposeReaderPromise(promise);
        }
        run.readers.clear();
    }

    function ensureRun(runKey) {
        if (activeRun && activeRun.runKey === runKey) {
            return activeRun;
        }
        if (activeRun) {
            activeRun.retired = true;
            maybeDisposeRun(activeRun);
        }
        cellCache.clear();
        cellInflight.clear();
        activeRun = {runKey, readers: new Map(), staleReaders: [], activeReads: 0, retired: false};
        return activeRun;
    }

    function evictReader(run, variable, chunkId, expectedPromise) {
        const key = `${variable}:${chunkId}`;
        const current = run.readers.get(key);
        if (current && (!expectedPromise || current === expectedPromise)) {
            run.readers.delete(key);
            run.staleReaders.push(current);
        }
    }

    function camsError(code, message) {
        const err = new Error(message);
        err.code = code;
        return err;
    }

    async function settleAll(promises) {
        const settled = await Promise.allSettled(promises);
        const firstRejected = settled.find(r => r.status === 'rejected');
        if (firstRejected) {
            throw firstRejected.reason;
        }
        return settled.map(r => r.value);
    }

    async function getMeta(nowMs) {
        if (metaState && nowMs >= metaState.fetchedAt && nowMs - metaState.fetchedAt < metaTtlMs &&
            metaState.meta.timestampsSec[metaState.meta.timestampsSec.length - 1] * 1000 > nowMs) {
            return metaState.meta;
        }
        if (metaRetryAt && nowMs >= metaRetryAt - failCooldownMs && nowMs < metaRetryAt) {
            return null;
        }
        if (!metaPromise) {
            metaPromise = (async () => {
                try {
                    const raw = await fetchMeta();
                    const parsed = parseLatestMeta(raw, nowMs);
                    if (!parsed) throw new Error('Invalid CAMS metadata');
                    metaState = {meta: parsed, fetchedAt: nowMs};
                    ensureRun(parsed.runKey);
                    return parsed;
                } catch (err) {
                    metaRetryAt = nowMs + failCooldownMs;
                    return null;
                } finally {
                    metaPromise = null;
                }
            })();
        }
        return metaPromise;
    }

    function getReader(run, variable, chunkId, minValidSec) {
        const key = `${variable}:${chunkId}`;
        let promise = run.readers.get(key);
        if (!promise) {
            promise = openReader(variable, chunkId, minValidSec).catch(err => {
                if (run.readers.get(key) === promise) {
                    run.readers.delete(key);
                }
                throw err;
            });
            run.readers.set(key, promise);
        }
        return promise;
    }

    async function readCell(meta, cell) {
        const cacheKey = `${meta.runKey}:${cell.y}:${cell.x}`;
        if (cellCache.has(cacheKey)) {
            const hit = cellCache.get(cacheKey);
            cellCache.delete(cacheKey);
            cellCache.set(cacheKey, hit);
            return hit;
        }
        let inflight = cellInflight.get(cacheKey);
        if (!inflight) {
            const run = ensureRun(meta.runKey);
            if (cellInflight.size >= maxInflightCells) {
                throw camsError('ECAMS_BUSY', 'Too many concurrent CAMS cell reads');
            }
            const t0 = meta.timestampsSec[0];
            // Include the 2 hours prior to 00:00Z so UTC+1/UTC+2 local-midnight starts stay complete.
            const extendedTimestamps = [t0 - 2 * HOUR_SECONDS, t0 - HOUR_SECONDS, ...meta.timestampsSec];
            const segments = chunkCoordinates(extendedTimestamps);
            inflight = (async () => {
                run.activeReads++;
                try {
                    const prefixOnlySeg = segments[0].chunkId !== Math.floor(t0 / CHUNK_SECONDS);
                    const readSingleSegment = async (variable, seg) => {
                        const segMinValid = seg.chunkId * CHUNK_SECONDS + (seg.endIdx - 1) * HOUR_SECONDS;
                        for (let attempt = 0; attempt < 2; attempt++) {
                            const readerPromise = getReader(run, variable, seg.chunkId, segMinValid);
                            try {
                                const reader = await readerPromise;
                                return await reader.readCellSeries(cell.y, cell.x, seg.startIdx, seg.endIdx);
                            } catch (err) {
                                const isEtag = err && (err.code === 'EOM_ETAG_MISMATCH' || err.statusCode === 412);
                                if (!isEtag || attempt > 0) throw err;
                                evictReader(run, variable, seg.chunkId, readerPromise);
                            }
                        }
                    };
                    const readSegments = async (segs, timestamps) => {
                        const entries = await settleAll(SPECIES.map(async ({variable, code}) => {
                            const arrays = await settleAll(segs.map(seg => readSingleSegment(variable, seg)));
                            const series = new Array(timestamps.length);
                            let pos = 0;
                            for (const arr of arrays) {
                                for (let i = 0; i < arr.length; i++) {
                                    series[pos++] = arr[i];
                                }
                            }
                            if (pos !== timestamps.length) {
                                throw new Error('Unexpected CAMS series length');
                            }
                            return [code, series];
                        }));
                        return {timestampsSec: timestamps, seriesByCode: Object.fromEntries(entries)};
                    };
                    let result;
                    try {
                        result = await readSegments(segments, extendedTimestamps);
                    } catch (err) {
                        if (!prefixOnlySeg) throw err;
                        result = await readSegments(chunkCoordinates(meta.timestampsSec), meta.timestampsSec);
                    }
                    if (cellCache.size >= MAX_CELL_CACHE) {
                        const oldest = cellCache.keys().next().value;
                        cellCache.delete(oldest);
                    }
                    cellCache.set(cacheKey, result);
                    return result;
                } finally {
                    run.activeReads--;
                    maybeDisposeRun(run);
                    cellInflight.delete(cacheKey);
                }
            })();
            cellInflight.set(cacheKey, inflight);
        }
        return inflight;
    }

    return {
        supports(country) {
            return SUPPORTED_COUNTRIES.has(country);
        },
        inBounds(location) {
            return Boolean(location && gridCell(location.lat, location.lon));
        },
        fetch(location, country, now, callback) {
            const nowDate = now instanceof Date ? now : new Date(now);
            const cell = location ? gridCell(location.lat, location.lon) : null;
            const timeZone = timeZoneFor(country, location);
            if (!SUPPORTED_COUNTRIES.has(country) || !cell || !timeZone) {
                return callback({outcome: 'failed', kind: 'unavailable', reason: 'unsupported'});
            }
            (async () => {
                const meta = await getMeta(nowDate.getTime());
                if (!meta) {
                    return {outcome: 'failed', kind: 'unavailable', reason: 'metadata-unavailable'};
                }
                const {timestampsSec, seriesByCode} = await readCell(meta, cell);
                const days = aggregateLocalDays(timestampsSec, seriesByCode, timeZone, nowDate);
                if (!days.length) {
                    return {outcome: 'failed', kind: 'stale', reason: 'no-complete-local-day'};
                }
                return {
                    outcome: 'ok',
                    source: 'cams_europe',
                    attribution: ATTRIBUTION,
                    region: country,
                    timeZone,
                    unit: 'grains/m3',
                    aggregation: 'daily-max',
                    referenceTime: meta.referenceTime,
                    days
                };
            })().then(
                result => callback(result),
                err => callback(err && err.code === 'ECAMS_BUSY' ?
                    {outcome: 'failed', kind: 'unavailable', reason: 'cams-busy'} :
                    {outcome: 'failed', kind: 'transport', reason: 'cams-read-failed'})
            );
        },
        dispose() {
            if (activeRun) {
                activeRun.retired = true;
                maybeDisposeRun(activeRun);
            }
            cellCache.clear();
            if (!deps.agent && agent && typeof agent.destroy === 'function') {
                agent.destroy();
            }
        }
    };
}

module.exports = createCamsEuropeForecast;
module.exports.defaultService = function () {
    return createCamsEuropeForecast();
};
module.exports.ATTRIBUTION = ATTRIBUTION;
module.exports.SUPPORTED_COUNTRIES = SUPPORTED_COUNTRIES;
module.exports.SPECIES = SPECIES;
module.exports.CHUNK_SECONDS = CHUNK_SECONDS;
module.exports.HOUR_SECONDS = HOUR_SECONDS;
module.exports.gridCell = gridCell;
module.exports.timeZoneFor = timeZoneFor;
module.exports.localDate = localDate;
module.exports.expectedLocalDayHours = expectedLocalDayHours;
module.exports.chunkCoordinates = chunkCoordinates;
module.exports.aggregateLocalDays = aggregateLocalDays;
module.exports.parseLatestMeta = parseLatestMeta;
