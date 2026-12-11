'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const FASTLANE_DIR = path.join(__dirname, '../fastlane');
const METADATA_DIR = path.join(FASTLANE_DIR, 'metadata');
const MANIFEST_PATH = path.join(FASTLANE_DIR, 'screenshots/manifest.json');

const GOV_AGENCIES_KO = ['기상청', '환경부', '환경공단', '한국환경공단', '에어코리아', '천문연구원'];
const OFFICIAL_SOURCE_URLS = [
    'https://www.kma.go.kr',
    'https://www.airkorea.or.kr',
    'https://www.keco.or.kr',
    'https://astro.kasi.re.kr',
];
const PLAY_PHONE_SCREENS = [
    '01-compare.jpg',
    '02-hourly.jpg',
    '03-daily.jpg',
    '04-air.jpg',
    '05-widgets.jpg',
    '06-widgets.jpg',
];

function readTrimmed(filePath) {
    return fs.readFileSync(filePath, 'utf8').trim();
}

function charCount(text) {
    return [...text].length;
}

function tokenize(text) {
    return text
        .toLowerCase()
        .split(/[\s,·•\-:/、。()（）!?]+/)
        .filter(Boolean);
}

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function imageDimensions(filePath) {
    const buf = fs.readFileSync(filePath);
    // PNG: 8-byte signature + IHDR chunk (width at offset 16, height at offset 20)
    if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG: SOI (0xFFD8) followed by segments until SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
        let offset = 2;
        while (offset + 4 <= buf.length) {
            if (buf[offset] !== 0xff) {
                break;
            }
            while (offset < buf.length && buf[offset] === 0xff) {
                offset += 1;
            }
            if (offset >= buf.length) {
                break;
            }
            const marker = buf[offset];
            offset += 1;
            if (marker === 0xd9 || marker === 0xda) {
                break;
            }
            if (offset + 2 > buf.length) {
                break;
            }
            const length = buf.readUInt16BE(offset);
            const isSof = (marker >= 0xc0 && marker <= 0xc3)
                || (marker >= 0xc5 && marker <= 0xc7)
                || (marker >= 0xc9 && marker <= 0xcb)
                || (marker >= 0xcd && marker <= 0xcf);
            if (isSof && offset + 7 <= buf.length) {
                return {
                    format: 'jpeg',
                    height: buf.readUInt16BE(offset + 3),
                    width: buf.readUInt16BE(offset + 5),
                };
            }
            if (length < 2) {
                break;
            }
            offset += length;
        }
    }
    throw new Error(`Unsupported or corrupt image: ${filePath}`);
}

function listLocaleDirs(platform) {
    const dir = path.join(METADATA_DIR, platform);
    return fs.readdirSync(dir)
        .filter((name) => fs.statSync(path.join(dir, name)).isDirectory())
        .sort();
}

test('iOS metadata obeys Apple App Store character limits across all locales', () => {
    const locales = listLocaleDirs('ios');
    assert.ok(locales.includes('ko') && locales.includes('en-US') && locales.includes('ja'));

    for (const locale of locales) {
        const dir = path.join(METADATA_DIR, 'ios', locale);
        const name = readTrimmed(path.join(dir, 'name.txt'));
        const subtitle = readTrimmed(path.join(dir, 'subtitle.txt'));
        const keywords = readTrimmed(path.join(dir, 'keywords.txt'));
        const description = readTrimmed(path.join(dir, 'description.txt'));

        assert.ok(charCount(name) > 0 && charCount(name) <= 30, `ios/${locale}/name.txt (${charCount(name)}/30)`);
        assert.ok(charCount(subtitle) > 0 && charCount(subtitle) <= 30, `ios/${locale}/subtitle.txt (${charCount(subtitle)}/30)`);
        assert.ok(charCount(keywords) > 0 && charCount(keywords) <= 100, `ios/${locale}/keywords.txt (${charCount(keywords)}/100)`);
        assert.ok(charCount(description) > 0 && charCount(description) <= 4000, `ios/${locale}/description.txt (${charCount(description)}/4000)`);

        const promoPath = path.join(dir, 'promotional_text.txt');
        if (fs.existsSync(promoPath)) {
            const promo = readTrimmed(promoPath);
            assert.ok(charCount(promo) > 0 && charCount(promo) <= 170, `ios/${locale}/promotional_text.txt (${charCount(promo)}/170)`);
        }
    }

    assert.ok(fs.existsSync(path.join(METADATA_DIR, 'ios/ko/promotional_text.txt')), 'ios/ko/promotional_text.txt must exist');
});

test('iOS ko, en-US, and ja keywords have no comma spacing and zero duplicate terms', () => {
    for (const locale of ['ko', 'en-US', 'ja']) {
        const dir = path.join(METADATA_DIR, 'ios', locale);
        const name = readTrimmed(path.join(dir, 'name.txt'));
        const subtitle = readTrimmed(path.join(dir, 'subtitle.txt'));
        const keywords = readTrimmed(path.join(dir, 'keywords.txt'));

        assert.equal(/\s,|,\s/.test(keywords), false, `ios/${locale}/keywords.txt must not have spaces around commas`);
        assert.equal(/^,|,$|,,/.test(keywords), false, `ios/${locale}/keywords.txt must not have empty entries`);

        const terms = keywords.split(',');
        const seenTerms = new Set();
        const nameTokens = new Set(tokenize(name));
        const subtitleTokens = new Set(tokenize(subtitle));
        const titleSubtitleTokens = new Set([...nameTokens, ...subtitleTokens]);

        for (const tok of nameTokens) {
            assert.equal(subtitleTokens.has(tok), false, `ios/${locale} repeats "${tok}" across name and subtitle`);
        }
        if (locale === 'ja') {
            for (const tok of nameTokens) {
                assert.equal(subtitle.toLowerCase().includes(tok), false, `ios/ja repeats "${tok}" from name.txt in subtitle.txt`);
            }
        }
        if (locale === 'ko') {
            for (const agency of GOV_AGENCIES_KO) {
                assert.equal(name.includes(agency), false, `ios/ko/name.txt must not include government agency "${agency}"`);
                assert.equal(subtitle.includes(agency), false, `ios/ko/subtitle.txt must not include government agency "${agency}"`);
                assert.equal(keywords.includes(agency), false, `ios/ko/keywords.txt must not include government agency "${agency}"`);
            }
        }

        for (const term of terms) {
            const norm = term.toLowerCase();
            assert.equal(seenTerms.has(norm), false, `ios/${locale}/keywords.txt duplicates "${term}"`);
            seenTerms.add(norm);

            for (const tok of tokenize(term)) {
                assert.equal(titleSubtitleTokens.has(tok), false, `ios/${locale}/keywords.txt repeats "${tok}" from name/subtitle`);
            }
            if (locale === 'ja') {
                assert.equal(name.toLowerCase().includes(norm), false, `ios/ja/keywords.txt repeats "${term}" from name.txt`);
                assert.equal(subtitle.toLowerCase().includes(norm), false, `ios/ja/keywords.txt repeats "${term}" from subtitle.txt`);
            }
        }
    }
});

test('Android metadata obeys Google Play limits and ko-KR government source policy', () => {
    const locales = listLocaleDirs('android');
    assert.ok(locales.includes('ko-KR') && locales.includes('de-DE'));

    for (const locale of locales) {
        const dir = path.join(METADATA_DIR, 'android', locale);
        const title = readTrimmed(path.join(dir, 'title.txt'));
        const shortDesc = readTrimmed(path.join(dir, 'short_description.txt'));
        const fullDesc = readTrimmed(path.join(dir, 'full_description.txt'));

        assert.ok(charCount(title) > 0 && charCount(title) <= 30, `android/${locale}/title.txt (${charCount(title)}/30)`);
        assert.ok(charCount(shortDesc) > 0 && charCount(shortDesc) <= 80, `android/${locale}/short_description.txt (${charCount(shortDesc)}/80)`);
        assert.ok(charCount(fullDesc) > 0 && charCount(fullDesc) <= 4000, `android/${locale}/full_description.txt (${charCount(fullDesc)}/4000)`);
    }

    const koTitle = readTrimmed(path.join(METADATA_DIR, 'android/ko-KR/title.txt'));
    const koFull = readTrimmed(path.join(METADATA_DIR, 'android/ko-KR/full_description.txt'));

    for (const agency of GOV_AGENCIES_KO) {
        assert.equal(koTitle.includes(agency), false, `android/ko-KR/title.txt must not include government agency "${agency}"`);
    }
    for (const url of OFFICIAL_SOURCE_URLS) {
        assert.ok(koFull.includes(url), `android/ko-KR/full_description.txt must include ${url}`);
    }
    assert.ok(koFull.includes('정부기관의 공식 앱이 아니며'), 'android/ko-KR/full_description.txt must state it is not an official government app');
});

test('screenshot manifest files exist, match sha256 and dimensions, and include de-DE', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
    assert.equal(manifest.locale_fallbacks.android.includes('de-DE'), false, 'de-DE must not remain in locale_fallbacks.android');

    const deEntries = [];
    for (const entry of manifest.files) {
        const absPath = path.join(FASTLANE_DIR, entry.file);
        assert.ok(fs.existsSync(absPath) && fs.statSync(absPath).isFile(), `missing manifest asset: ${entry.file}`);
        assert.equal(sha256File(absPath), entry.sha256, `sha256 mismatch for ${entry.file}`);
        const dims = imageDimensions(absPath);
        assert.equal(dims.width, entry.width, `width mismatch for ${entry.file}`);
        assert.equal(dims.height, entry.height, `height mismatch for ${entry.file}`);
        if (entry.platform === 'android' && entry.locale === 'de-DE' && entry.display_type === 'phoneScreenshots') {
            assert.equal(dims.format, 'jpeg', `expected JPEG for ${entry.file}`);
            assert.equal(entry.width, 1080);
            assert.equal(entry.height, 1920);
            deEntries.push(path.basename(entry.file));
        }
    }

    assert.deepEqual(deEntries.sort(), PLAY_PHONE_SCREENS);
});
