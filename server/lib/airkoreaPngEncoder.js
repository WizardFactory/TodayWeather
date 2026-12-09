/**
 * Minimal pure-JS RGBA PNG encoder using Node built-in zlib and IEEE CRC32.
 * Keeps gateway-node16 and runtime dependencies free of external PNG packages.
 */
'use strict';

var zlib = require('zlib');

var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
}());

function crc32(buf) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function makeChunk(type, data) {
    var len = data ? data.length : 0;
    var chunk = Buffer.allocUnsafe(12 + len);
    chunk.writeUInt32BE(len, 0);
    chunk.write(type, 4, 4, 'ascii');
    if (len > 0) {
        data.copy(chunk, 8);
    }
    var crc = crc32(chunk.slice(4, 8 + len));
    chunk.writeUInt32BE(crc, 8 + len);
    return chunk;
}

function clampByte(v) {
    if (!Number.isFinite(v)) return 0;
    if (v < 0) return 0;
    if (v > 255) return 255;
    return v | 0;
}

/**
 * Encode one frame (or crop rectangle) of an ndarray-like RGBA pixels object into PNG bytes.
 * @param {{shape: number[], get: function(number, number, number, number): number}} pixels
 * @param {number} [frameIndex=0]
 * @param {{x: number, y: number, width: number, height: number}} [cropRect]
 * @returns {Buffer}
 */
function encodeFramePng(pixels, frameIndex, cropRect) {
    var shape = pixels && pixels.shape;
    if (!shape || (shape.length !== 4 && shape.length !== 3)) {
        throw new Error('INVALID_PIXEL_SHAPE');
    }
    var is4d = shape.length === 4;
    var frameCount = is4d ? shape[0] : 1;
    var imgW = is4d ? shape[1] : shape[0];
    var imgH = is4d ? shape[2] : shape[1];
    var f = frameIndex === undefined ? 0 : frameIndex;
    if (!Number.isInteger(f) || f < 0 || f >= frameCount) {
        throw new Error('INVALID_FRAME_INDEX');
    }

    var sx = cropRect ? Math.max(0, Math.floor(cropRect.x || 0)) : 0;
    var sy = cropRect ? Math.max(0, Math.floor(cropRect.y || 0)) : 0;
    var sw = cropRect && cropRect.width !== undefined
        ? Math.min(imgW - sx, Math.floor(cropRect.width))
        : (imgW - sx);
    var sh = cropRect && cropRect.height !== undefined
        ? Math.min(imgH - sy, Math.floor(cropRect.height))
        : (imgH - sy);
    if (!Number.isInteger(sw) || !Number.isInteger(sh) || sw <= 0 || sh <= 0) {
        throw new Error('INVALID_PNG_DIMENSIONS');
    }

    // PNG color type 6 = RGBA, 8-bit depth, scanline filter type 0 (None)
    var stride = 1 + sw * 4;
    var raw = Buffer.allocUnsafe(stride * sh);
    for (var y = 0; y < sh; y++) {
        var rowOff = y * stride;
        raw[rowOff] = 0; // Filter type 0
        var ay = sy + y;
        for (var x = 0; x < sw; x++) {
            var ax = sx + x;
            var pxOff = rowOff + 1 + x * 4;
            if (is4d) {
                raw[pxOff] = clampByte(pixels.get(f, ax, ay, 0));
                raw[pxOff + 1] = clampByte(pixels.get(f, ax, ay, 1));
                raw[pxOff + 2] = clampByte(pixels.get(f, ax, ay, 2));
                raw[pxOff + 3] = shape[3] >= 4 ? clampByte(pixels.get(f, ax, ay, 3)) : 255;
            } else {
                raw[pxOff] = clampByte(pixels.get(ax, ay, 0));
                raw[pxOff + 1] = clampByte(pixels.get(ax, ay, 1));
                raw[pxOff + 2] = clampByte(pixels.get(ax, ay, 2));
                raw[pxOff + 3] = shape[2] >= 4 ? clampByte(pixels.get(ax, ay, 3)) : 255;
            }
        }
    }

    var signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    var ihdrData = Buffer.allocUnsafe(13);
    ihdrData.writeUInt32BE(sw, 0);
    ihdrData.writeUInt32BE(sh, 4);
    ihdrData[8] = 8;  // bit depth
    ihdrData[9] = 6;  // RGBA
    ihdrData[10] = 0; // compression
    ihdrData[11] = 0; // filter
    ihdrData[12] = 0; // interlace

    var compressed = zlib.deflateSync(raw);
    return Buffer.concat([
        signature,
        makeChunk('IHDR', ihdrData),
        makeChunk('IDAT', compressed),
        makeChunk('IEND', Buffer.alloc(0))
    ]);
}

module.exports = Object.freeze({
    crc32: crc32,
    encodeFramePng: encodeFramePng
});
