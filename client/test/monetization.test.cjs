const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function harness({enabled = true, absent = false, config, debug = false} = {}) {
    let factory;
    const events = [], logs = [], timers = [], props = [];
    let nativeEnabled = enabled;
    const window = {
        console: {info: x => logs.push(x), warn: x => logs.push(x)},
        setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
        localStorage: {value: enabled === false ? 'false' : 'true', getItem() { return this.value; }, setItem(k,v) { this.value=v; }, removeItem() { this.value=null; }},
        FirebasexAnalytics: absent ? undefined : {
            setAnalyticsConsentMode(consent, done) { done(); },
            isAnalyticsCollectionEnabled(done) { done(enabled); },
            setAnalyticsCollectionEnabled(value, done) { nativeEnabled = value; done(); },
            setUserProperty(name, value, done) { props.push([name, value]); done(); },
            logEvent(name, params, done) {
                // Native Firebase owns persisted collection/consent, independently of its wrapper's query API.
                if (nativeEnabled !== false && nativeEnabled !== 0) { events.push({name, params: JSON.parse(JSON.stringify(params))}); }
                done();
            }
        },
        FirebasexConfig: config
    };
    vm.runInNewContext(read('www/js/service.monetization.js'), {
        angular: {module() { return {factory(name, fn) { factory = fn; }}; }},
        clientConfig: {debug, releaseAds: !debug}, window
    });
    // TwStorage.init reports the stored choice final (AN-17) before platformReady here, as on a start without a hand-back.
    const m = factory(window);
    m.storageReady(true);
    return {m, events, logs, timers, window, props};
}

function remote(values, {offline = false, pending = false} = {}) {
    const calls = [];
    return {
        calls,
        setDefaults(v, done) { calls.push('defaults'); done(); },
        setConfigSettings(timeout, interval, done) { calls.push([timeout, interval]); done(); },
        getAll(done) { done(values); },
        fetchAndActivate(done, fail) { calls.push('fetch'); if (!pending) offline ? fail('secret URL') : done(true); }
    };
}

test('safe schema drops arbitrary payloads and rejects reserved manual revenue', () => {
    const {m, events} = harness(); m.init();
    m.track('weather_load', {outcome: 'success', duration_ms: 123, address: 'Seoul', token: 'secret'});
    m.track('ad_impression', {value: 5, currency: 'USD'});
    m.track('anything', {label: 'secret'});
    for (const name of ['constructor', '__proto__', 'toString']) {
        assert.equal(m.track(name, {label: 'secret'}), false);
    }
    assert.equal(events.length, 1);
    assert.deepEqual(events[0], {name: 'weather_load', params: {outcome: 'success', duration_ms: 123, measurement_version: 1, traffic_type: 'production'}});
    assert.equal(m.track('weather_load', {outcome: 'secret', duration_ms: -1}), false);
});

test('screen transitions deduplicate, but returning to a screen is counted', () => {
    const {m, events} = harness(); m.init();
    m.screen('tab.forecast'); m.screen('tab.forecast'); m.screen('tab.air'); m.screen('tab.forecast'); m.screen('https://secret');
    assert.deepEqual(events.map(e => e.params.screen_name), ['tab.forecast', 'tab.air', 'tab.forecast']);
});

test('missing SDK, disabled collection and thrown bridge errors never break app operations', () => {
    for (const options of [{absent: true}, {enabled: false}]) {
        const {m, events} = harness(options); m.init(); m.screen('start'); m.track('favorite_change', {action: 'add'});
        assert.equal(events.length, 0);
    }
    const h = harness(); h.m.init(); h.window.FirebasexAnalytics.logEvent = () => { throw Error('secret'); };
    assert.doesNotThrow(() => h.m.screen('start'));
    assert.doesNotMatch(JSON.stringify(h.logs), /secret/);
});

test('disabling collection stops events immediately and clearing restores screen measurement', () => {
    const {m, events} = harness(); m.init(); m.screen('start');
    m.setCollectionEnabled(false); m.screen('tab.air');
    assert.equal(events.length, 1);
    m.setCollectionEnabled(true); m.screen('start'); assert.equal(events.length, 2);
});

test('config values are validated atomically, bounded and idempotent init does not refetch', () => {
    const c = remote({tw_banner_enabled: 'false', tw_banner_delay_seconds: '30'});
    const {m} = harness({config: c}); let updates = 0;
    m.init(); m.loadConfig(() => updates++); m.loadConfig(() => updates++);
    assert.deepEqual(JSON.parse(JSON.stringify(m.bannerPolicy())), {enabled: false, delaySeconds: 30});
    assert.equal(c.calls.filter(x => x === 'fetch').length, 1);
    assert.ok(updates >= 1);
    for (const bad of ['-1', '121', 'NaN', '', 'Infinity', '3.5']) {
        const h = harness({config: remote({tw_banner_enabled: 'false', tw_banner_delay_seconds: bad})});
        h.m.loadConfig(() => {});
        assert.deepEqual(JSON.parse(JSON.stringify(h.m.bannerPolicy())), {enabled: true, delaySeconds: 0});
    }
});

test('offline fetch preserves previously activated config and timeout ignores late callbacks', () => {
    const h = harness({config: remote({tw_banner_enabled: 'false', tw_banner_delay_seconds: '10'}, {offline: true})});
    h.m.loadConfig(() => {}); assert.equal(h.m.bannerPolicy().enabled, false);
    assert.doesNotMatch(JSON.stringify(h.logs), /secret URL/);
    let late;
    const c = remote({tw_banner_enabled: 'true', tw_banner_delay_seconds: '0'});
    c.getAll = done => { late = done; };
    const t = harness({config: c}); t.m.loadConfig(() => {}); t.timers[0]();
    late({tw_banner_enabled: 'false', tw_banner_delay_seconds: '30'});
    assert.equal(t.m.bannerPolicy().enabled, true);
});

test('legacy bridge sends permission/status only and never raw city/error labels or device IDs', () => {
    const h = harness(); h.m.init();
    let factory;
    vm.runInNewContext(read('www/js/service.util.js'), {
        angular: {noop() {}, module() { return {factory(n, fn) { factory = fn; }}; }},
        clientConfig: {}, window: {}, console: {log() {}}, ionic: {Platform: {}}
    });
    const util = factory({}, h.m);
    util.ga.trackView('tab.air');
    util.ga.trackEvent('position', 'status', 'authorized', 0);
    util.ga.trackEvent('weather', 'get', 'Secret address (1)', 120);
    util.ga.trackException('secret access token', false); util.ga.setUserId('device-uuid');
    assert.deepEqual(h.events.map(e => e.name), ['screen_view', 'location_permission']);
    assert.doesNotMatch(JSON.stringify(h.events), /Secret|secret|uuid/);
});

function adsHarness(policy, {monetization, adapterOverrides = {}} = {}) {
    let factory, ready, configChanged, bannerLoaded, orientation;
    const calls = [], timers = new Map(); let now = 0, nextId = 0;
    const context = {
        angular: {module() { return {factory(n, fn) { factory = fn; }}; }},
        ionic: {Platform: {isIOS: () => false, isAndroid: () => true}}, clientConfig: {},
        console: {log() {}, info() {}}, screen: {orientation: {type: 'portrait'}},
        Date: {now: () => now},
        window: {addEventListener(n, fn) { orientation = fn; }, setTimeout(fn, ms) { const id = ++nextId; timers.set(id, {fn, at: now + ms}); return id; }, clearTimeout(id) { timers.delete(id); }}
    };
    const mon = monetization || {isBannerPolicyReady: () => true, bannerPolicy: () => policy, track(n, p) { calls.push([n, p]); }, loadConfig(fn) { configChanged = fn; fn(policy); }};
    const adapter = {init(o, done) { ready = done; }, createBannerView(done) { bannerLoaded = done; },
        showBannerAd(show, done) { calls.push(show ? 'show' : 'hide'); done(); }, destroyBannerView(done) { done(); }, ...adapterOverrides};
    const deps = {Util: {ga: {trackException() {}}}, Monetization: mon, admobClean: {init() {}}, admobPro: {init() {}}, admobEmi: adapter};
    vm.runInNewContext(read('www/js/service.twads.js'), context);
    const args = factory.toString().match(/function\s*\(([^)]*)\)/)[1].split(',').map(s => deps[s.trim()]);
    const ads = factory(...args); ads.init(); ready();
    return {ads, calls, rotate: () => orientation(), loaded: () => bannerLoaded(), change(p) { policy = p; configChanged(p); },
        advance(ms) { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } }};
}

test('banner delay respects guide hide and config kill switch/rollback without a new ad format', () => {
    const h = adsHarness({enabled: true, delaySeconds: 30});
    h.ads.setShowAds(true); h.loaded();
    assert.equal(h.calls.includes('show'), false);
    h.ads.setShowAds(false); h.advance(30000);
    assert.equal(h.calls.includes('show'), false);
    h.ads.setShowAds(true); assert.equal(h.calls.filter(c => c === 'show').length, 1);
    h.change({enabled: false, delaySeconds: 0}); assert.equal(h.calls.at(-1), 'hide');
    h.change({enabled: true, delaySeconds: 0}); assert.equal(h.calls.at(-1), 'show');
    assert.equal(h.calls.filter(c => Array.isArray(c) && c[0] === 'ad_policy_exposure').length, 1);
});

test('late banner load cannot undo kill switch and orientation respects delay', () => {
    const h = adsHarness({enabled: true, delaySeconds: 30});
    h.ads.setShowAds(true); h.change({enabled: false, delaySeconds: 0}); h.loaded(); h.advance(30000);
    assert.equal(h.calls.includes('show'), false);
    h.change({enabled: true, delaySeconds: 0}); assert.equal(h.calls.at(-1), 'show');
});

test('native persisted opt-out and explicit runtime opt-out are never reset at init', () => {
    const h = harness(); let readEnabled = () => {};
    h.window.FirebasexAnalytics.isAnalyticsCollectionEnabled = done => { readEnabled = done; };
    h.m.init(); h.m.setCollectionEnabled(false); readEnabled(true);
    h.m.track('favorite_change', {action: 'add'});
    assert.equal(h.events.length, 0);
});

test('common weather request reports once and preserves response/rejection without leaking location', async () => {
    let factory, fail = false;
    const events = [], response = {data: {current: {t1h: 20}}};
    const q = {defer() { let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {resolve, reject, promise}; }, all: p => Promise.all(p), reject: e => Promise.reject(e)};
    vm.runInNewContext(read('www/js/service.weatherutil.js'), {
        angular: {module() { return {factory(n, fn) { factory = fn; }}; }},
        window: {setTimeout, clearTimeout}, setTimeout, clearTimeout,
        clientConfig: {serverUrl: 'http://fixture'}, console: {log() {}, error() {}, warn() {}},
        ionic: {Platform: {isIOS: () => false, isAndroid: () => true}}
    });
    const http = options => ({success(fn) { if (!fail) fn(response.data); return this; }, error(fn) { if (fail) fn('secret address error', 503); return this; }});
    const m = {track(n, p) { events.push({n, p: JSON.parse(JSON.stringify(p))}); }};
    const util = factory(q, http, {ga: {trackEvent() {}}}, {getAllUnits: () => ({})}, m);
    const result = await util.getWeatherByGeoInfo({location: {lat: 37, long: 127}, address: 'secret'});
    assert.equal(result[0].data, response.data);
    assert.equal(events.length, 1); assert.equal(events[0].n, 'weather_fetch'); assert.equal(events[0].p.outcome, 'success');
    await assert.rejects(util.getWeatherByGeoInfo({}), /Need location/);
    assert.equal(events.length, 2); assert.equal(events[1].p.outcome, 'invalid_input');
    fail = true;
    await assert.rejects(util.getWeatherByGeoInfo({location: {lat: 37, long: 127}}), e => e.code === 503);
    assert.equal(events.length, 3); assert.equal(events[2].p.outcome, 'network_error');
    // Exercise the producer's real Error.code through the Tab rejection branch as well.
    const tabSource = read('www/js/controller.tabctrl.js');
    const tabBody = tabSource.slice(tabSource.indexOf('        function updateWeatherData('), tabSource.indexOf('        function setAirUnit('));
    const outcomes = [];
    const tabContext = {$q:q, WeatherUtil:util, Monetization:{track(n,p) {outcomes.push(p.outcome);}}, strFailToGetWeatherInfo:'fixture failure'};
    vm.runInNewContext(tabBody + '\nthis.load=updateWeatherData;', tabContext);
    await assert.rejects(tabContext.load({location:{lat:37,long:127}}), e => e === 'fixture failure');
    assert.deepEqual(outcomes,['network_error']);
    assert.doesNotMatch(JSON.stringify(events), /secret|address|127/);
});

test('only latest whitelisted pre-ready screen is emitted at platform readiness', () => {
    const h = harness();
    h.m.screen('start'); h.m.screen('tab.air'); h.m.track('favorite_change', {action: 'add'});
    h.m.init();
    assert.equal(h.events.length, 1); assert.equal(h.events[0].params.screen_name, 'tab.air');
});

test('native persisted opt-out requires a fresh explicit choice despite stale WebView grant', () => {
    const h = harness();
    h.window.FirebasexAnalytics.isAnalyticsCollectionEnabled = done => done(false);
    h.m.init(); h.m.screen('start');
    assert.equal(h.events.length, 0);
    h.m.setCollectionEnabled(true); h.m.screen('start'); assert.equal(h.events.length,1);
});

test('favorite counters exclude duplicates, current position and invalid removals', () => {
    let factory; const events = [];
    vm.runInNewContext(read('www/js/service.weatherinfo.js'), {
        angular: {module() { return {factory(n, fn) {factory = fn;}}; }},
        window: {weatherPhotos: {}}, console: {log() {}}
    });
    const info = factory({}, {findWeatherPhoto: () => null}, {}, {}, {track(n, p) {events.push({n, p});}});
    info.saveCities = () => {};
    const city = {address: 'secret', name: 'secret'};
    assert.equal(info.addCity(city), true); assert.equal(info.addCity(city), false);
    info.addCity({currentPosition: true}); info.removeCity(999); info.removeCity(-1);
    info.removeCity(0); info.removeCity(0);
    assert.deepEqual(events.map(e => e.p.action), ['add', 'remove']);
    assert.doesNotMatch(JSON.stringify(events), /secret/);
});


test('first banner and exposure wait for finalized fresh policy, with delay measured from startup', () => {
    let fetched, fresh = false;
    const config = remote({tw_banner_enabled: 'true', tw_banner_delay_seconds: '0'});
    config.fetchAndActivate = done => { fetched = () => { fresh = true; done(); }; };
    config.getAll = done => done({tw_banner_enabled: 'true', tw_banner_delay_seconds: fresh ? '30' : '0'});
    const mon = harness({config}); mon.m.init();
    const ads = adsHarness(null, {monetization: mon.m}); ads.loaded();
    assert.equal(ads.calls.includes('show'), false);
    assert.equal(mon.events.length, 0);
    ads.advance(5000); fetched();
    assert.equal(ads.calls.includes('show'), false);
    assert.equal(mon.events[0].params.delay_seconds, 30);
    ads.advance(24999); assert.equal(ads.calls.includes('show'), false);
    ads.advance(1); assert.equal(ads.calls.at(-1), 'show');
    assert.equal(mon.events.length, 1);
});

test('config timeout releases retained policy once and ignores stricter late fetch', () => {
    let fetched, late = false;
    const config = remote({});
    config.fetchAndActivate = done => { fetched = () => { late = true; done(); }; };
    config.getAll = done => done({tw_banner_enabled: late ? 'false' : 'true', tw_banner_delay_seconds: '0'});
    const mon = harness({config}); mon.m.init();
    const ads = adsHarness(null, {monetization: mon.m}); ads.loaded();
    assert.equal(ads.calls.includes('show'), false);
    mon.timers[0]();
    assert.equal(ads.calls.at(-1), 'show');
    fetched(); assert.equal(mon.m.bannerPolicy().enabled, true);
    assert.equal(mon.events.length, 1);
});

test('cached disabled policy remains hidden through fetch failure and missing SDK uses defaults', () => {
    const mon = harness({config: remote({tw_banner_enabled: 'false', tw_banner_delay_seconds: '0'}, {offline: true})}); mon.m.init();
    const ads = adsHarness(null, {monetization: mon.m}); ads.loaded();
    assert.equal(ads.calls.includes('show'), false); assert.equal(mon.events.length, 0);
    const absent = harness(); absent.m.init();
    const defaults = adsHarness(null, {monetization: absent.m}); defaults.loaded();
    assert.equal(defaults.calls.at(-1), 'show');
});

test('async opt-in replays latest post-consent screen only and stale completions cannot reopen gate', () => {
    const h = harness(); const writes = [];
    h.window.FirebasexAnalytics.setAnalyticsCollectionEnabled = (value, done) => writes.push({value, done});
    h.m.init(); writes.shift().done(); writes.shift().done(); // Restore an existing explicit choice.
    h.m.setCollectionEnabled(true); h.m.screen('start'); h.m.screen('tab.air');
    assert.equal(h.events.length, 0);
    const disable = writes.shift(); assert.equal(disable.value, false); disable.done();
    const enable = writes.shift(); assert.equal(enable.value, true); enable.done();
    assert.equal(h.events.length, 1); assert.equal(h.events[0].params.screen_name, 'tab.air');
    h.m.setCollectionEnabled(true); h.m.setCollectionEnabled(false); h.m.screen('tab.weather');
    writes.shift().done(); writes.shift().done();
    assert.equal(writes.length, 0); assert.equal(h.events.length, 1);
});

test('opt-out requested before SDK readiness survives init and is persisted without implicit opt-in', () => {
    const h = harness({absent: true}); h.m.setCollectionEnabled(false); h.m.screen('start');
    const writes = [];
    h.window.FirebasexAnalytics = {setAnalyticsCollectionEnabled(value, done) { writes.push(value); done(); }, logEvent(n, p, done) { h.events.push(n); done(); }};
    h.m.init(); h.m.screen('tab.air');
    assert.deepEqual(writes, [false]); assert.equal(h.events.length, 0);
});

test('orientation recreations serialize, honor current intent and recover from adapter failures', () => {
    const destroys = [], creates = [];
    const h = adsHarness({enabled: true, delaySeconds: 0}, {adapterOverrides: {
        destroyBannerView(done, fail) { destroys.push({done, fail}); },
        createBannerView(done, fail) { creates.push({done, fail}); }
    }});
    creates.shift().done(); h.ads.setShowAds(true);
    h.rotate(); h.rotate(); assert.equal(destroys.length, 1);
    destroys.shift().done(); assert.equal(creates.length, 1);
    h.ads.setShowAds(false); creates.shift().done();
    // If another rotation was queued, it can only begin after the first create finishes.
    if (destroys.length) { destroys.shift().done(); creates.shift().done(); }
    assert.equal(h.calls.at(-1), 'hide');
    h.ads.setShowAds(true); h.rotate();
    assert.equal(typeof destroys[0].fail, 'function'); destroys.shift().fail(Error('fixture'));
    h.rotate(); destroys.shift().done();
    assert.equal(typeof creates[0].fail, 'function'); creates.shift().fail(Error('fixture'));
    h.rotate(); destroys.shift().done(); creates.shift().done();
    assert.equal(h.calls.at(-1), 'show');
});

test('disable invalidates a pending initial banner callback', () => {
    const pending = [];
    const h = adsHarness({enabled: true, delaySeconds: 0}, {adapterOverrides: {createBannerView(done) {pending.push(done);}}});
    h.ads.setEnableAds(false); pending[0]();
    assert.equal(h.calls.includes('show'), false);
    h.ads.setEnableAds(true); h.ads.setShowAds(true); assert.equal(h.calls.includes('show'), false);
    pending[1](); assert.equal(h.calls.at(-1), 'show');
});

test('Tab load classifies local invalid input without changing the UI rejection', async () => {
    const source = read('www/js/controller.tabctrl.js');
    const body = source.slice(source.indexOf('        function updateWeatherData('), source.indexOf('        function setAirUnit('));
    for (const [error, expected] of [[new Error('Need location'), 'invalid_response'], [Object.assign(new Error('HTTP failed'), {code: 503}), 'network_error'], [Object.assign(new Error('timeout'), {code: 0}), 'network_error']]) {
        const events = [];
        const q = {defer() {let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b;}); return {resolve,reject,promise};}};
        const context = {Error, Date, $q:q, WeatherUtil:{getWeatherByGeoInfo:() => Promise.reject(error)}, Monetization:{track(n,p) {events.push(p);}}, strFailToGetWeatherInfo:'fixture failure'};
        vm.runInNewContext(body + '\nthis.load = updateWeatherData;', context);
        await assert.rejects(context.load({}), e => e === 'fixture failure');
        assert.equal(events.length,1); assert.equal(events[0].outcome,expected);
    }
});

test('native banner load failure releases one-shot callbacks and removes stale load listeners', () => {
    let factory, nativeError, now = 10000;
    const listeners = new Map();
    const document = {
        addEventListener(n, fn) { if (!listeners.has(n)) listeners.set(n, new Set()); listeners.get(n).add(fn); },
        removeEventListener(n, fn) { listeners.get(n)?.delete(fn); }
    };
    const cordova = {plugins: {emiAdmobPlugin: {loadBannerAd(options, done, fail) {nativeError = fail;}}}};
    const window = {cordova};
    vm.runInNewContext(read('www/js/service.admobemi.js'), {
        angular: {module() {return {factory(n,fn) {factory=fn;}};}}, document, window, cordova, Date:{now:()=>now}, console:{log(){}}, clientConfig:{}
    });
    const adapter = factory({ga:{trackException(){}}}, {track(){}});
    let loaded=0, failed=0;
    adapter.createBannerView(() => loaded++, () => failed++);
    for (const fn of [...(listeners.get('on.banner.failed.load') || [])]) fn({secret:'fixture'});
    nativeError('fixture');
    for (const fn of [...(listeners.get('on.banner.load') || [])]) fn();
    assert.equal(failed,1); assert.equal(loaded,0);
    assert.equal(listeners.get('on.banner.load').size,0);
    assert.equal(listeners.get('on.banner.failed.load').size,0);
    now += 5000; adapter.createBannerView(() => loaded++, () => failed++);
    for (const fn of [...listeners.get('on.banner.load')]) fn();
    assert.equal(loaded,1); assert.equal(failed,1);
});

test('rotation during initial banner load waits for that load before destroying it', () => {
    const creates = [], destroys = [];
    const h = adsHarness({enabled:true, delaySeconds:0}, {adapterOverrides:{
        createBannerView(done,fail) {creates.push({done,fail});},
        destroyBannerView(done,fail) {destroys.push({done,fail});}
    }});
    h.rotate(); h.rotate(); assert.equal(destroys.length,0);
    creates.shift().done(); assert.equal(destroys.length,1);
    destroys.shift().done(); creates.shift().done(); assert.equal(h.calls.at(-1),'show');
});


test('adapter defers queued native loads past the silent minimum interval and cancels removed loads', () => {
    let factory, now = 10000, lastNative = 0, nextId = 0, success = 0, failed = 0, drops = 0;
    const pending = new Map(), listeners = new Map(), loads = [];
    const document = {
        addEventListener(n,fn) {if (!listeners.has(n)) listeners.set(n,new Set()); listeners.get(n).add(fn);},
        removeEventListener(n,fn) {listeners.get(n)?.delete(fn);}
    };
    const dispatch = n => {for (const fn of [...(listeners.get(n)||[])]) fn();};
    const cordova = {plugins:{emiAdmobPlugin:{
        loadBannerAd(options,done) {
            loads.push(now);
            const interval = options.loadInterval === undefined ? 5000 : options.loadInterval * 1000;
            if (now - lastNative < interval) {drops++; return;}
            lastNative=now; done();
        }, removeBannerAd(done) {done();}
    }}};
    const window = {cordova, setTimeout(fn,ms) {const id=++nextId; pending.set(id,{fn,at:now+ms}); return id;}, clearTimeout(id) {pending.delete(id);}};
    const advance = ms => {now+=ms; for (const [id,t] of [...pending]) if(t.at<=now) {pending.delete(id);t.fn();}};
    vm.runInNewContext(read('www/js/service.admobemi.js'), {angular:{module(){return{factory(n,fn){factory=fn;}};}}, document, window, cordova, Date:{now:()=>now}, console:{log(){}}, clientConfig:{}});
    const adapter=factory({ga:{trackException(){}}},{track(){}});
    const load=()=>adapter.createBannerView(()=>success++,()=>failed++);
    load(); dispatch('on.banner.load');
    adapter.destroyBannerView(()=>{}); load();
    assert.deepEqual(loads,[10000]);
    advance(4999); assert.deepEqual(loads,[10000]);
    advance(1); dispatch('on.banner.load'); assert.deepEqual(loads,[10000,15000]);
    adapter.destroyBannerView(()=>{}); load(); advance(5000); dispatch('on.banner.load');
    assert.equal(success,3); assert.equal(drops,0);
    load(); adapter.destroyBannerView(()=>{}); advance(5000);
    assert.equal(loads.length,3); assert.equal(failed,1);
});

test('native banner load failure reports only a bounded numeric error code', () => {
    let factory;
    const listeners = new Map(), output = {log: [], info: [], warn: []};
    const document = {
        addEventListener(n, fn) { if (!listeners.has(n)) listeners.set(n, new Set()); listeners.get(n).add(fn); },
        removeEventListener(n, fn) { listeners.get(n)?.delete(fn); }
    };
    const cordova = {plugins: {emiAdmobPlugin: {initialize() {}, metaData() {}}}};
    const console = Object.fromEntries(Object.keys(output).map(m => [m, x => output[m].push(x)]));
    vm.runInNewContext(read('www/js/service.admobemi.js'), {
        angular: {module() { return {factory(n, fn) { factory = fn; }}; }}, document, window: {cordova}, cordova,
        ionic: {Platform: {isIOS: () => false}}, console, setTimeout() {}, clientConfig: {releaseAds: true}
    });
    const mon = harness(); mon.m.init();
    factory({ga: {trackException() {}}}, mon.m).init({bannerAdUnit: 'fixture'}, () => {}, () => {});
    const fire = data => { for (const fn of [...listeners.get('on.banner.failed.load')]) fn(Object.assign({type: 'on.banner.failed.load'}, data)); };
    // cordova.fireDocumentEvent copies the native JSON fields onto the event (Android: code/message/domain/cause).
    fire({code: 3, message: 'No fill ca-app-pub-0000000000000000/0000000000', domain: 'com.google.android.gms.ads', cause: 'null'});
    fire({0: 'R', 1: 'e'}); // iOS falls back to the localized description string when JSON encoding fails.
    fire({code: 'secret'}); fire({code: 1e6}); fire({code: -1}); fire({code: 2.5});
    const errors = mon.events.filter(e => e.name === 'ad_load_error');
    assert.deepEqual(errors.map(e => e.params.error_code), [3]);
    assert.equal(errors[0].params.ad_format, 'banner');
    assert.equal(mon.events.filter(e => e.name === 'ad_lifecycle' && e.params.action === 'failed').length, 6);
    // iOS forwards console.log, not console.info, to the device console (#2871 real-device check).
    const logged = output.log.join('\n');
    assert.match(logged, /"error_code":3/);
    assert.equal(output.log.filter(l => /"error_code":"unavailable"/.test(l)).length, 5);
    // No console channel may carry the native message, IDs or invalid codes.
    assert.doesNotMatch(JSON.stringify(mon.events) + JSON.stringify(output), /ca-app-pub|No fill|com\.google|secret/);
});

// emi-indo-cordova-plugin-admob 3.0.4 Android: initialize() calls back success immediately, then UMP updates
// asynchronously and fires on.consent.status.*; the SDK starts only if a cached status allows ads at initialize.
function consentDevice({ios = false, updateMs = 1500, cachedAtStart = false, failUpdate = false, privacy} = {}) {
    let factory, now = 0, cached = cachedAtStart, sdkStarts = 0, initializeCalls = 0;
    const listeners = new Map(), timers = [], logged = [], statuses = [], execs = [];
    const document = {
        addEventListener(n, fn) { if (!listeners.has(n)) listeners.set(n, new Set()); listeners.get(n).add(fn); },
        removeEventListener(n, fn) { listeners.get(n)?.delete(fn); }
    };
    const fire = (n, data) => { for (const fn of [...(listeners.get(n) || [])]) fn(Object.assign({type: n}, data)); };
    const later = (ms, fn) => timers.push({at: now + ms, fn});
    const emi = {
        metaData() {},
        initialize(options, success, error) {
            initializeCalls++;
            if (cached && sdkStarts === 0) { sdkStarts++; later(100, () => fire('on.sdkInitialization', {})); }
            later(updateMs, () => {
                if (failUpdate) { if (ios) { error('network'); } else { fire('on.consent.info.update.failed', {}); } return; }
                cached = true; fire('on.consent.info.update'); fire('on.consent.status.not_required');
                if (ios) { success(); }
            });
            if (!ios) { success(); }
        }
    };
    // twAdPrivacyState is the read-only action the iOS prepare hook adds to the plugin (#2945).
    const cordova = {plugins: {emiAdmobPlugin: emi}, exec(ok, fail, service, action, args) {
        execs.push([service, action, args]);
        if (privacy) { privacy(ok, fail); } else { fail('Invalid action'); }
    }};
    vm.runInNewContext(read('www/js/service.admobemi.js'), {
        angular: {module() { return {factory(n, fn) { factory = fn; }}; }}, document, window: {cordova}, cordova,
        ionic: {Platform: {isIOS: () => ios, isAndroid: () => !ios}},
        console: {log: x => logged.push(x), info() {}, warn() {}}, setTimeout: (fn, ms) => later(ms, fn), clientConfig: {releaseAds: true}
    });
    let ready = 0;
    factory({ga: {trackException() {}}}, {track() {}, setAdTrackingStatus: s => statuses.push(s)})
        .init({bannerAdUnit: 'fixture'}, () => ready++, () => {});
    const run = until => { for (;;) { timers.sort((a, b) => a.at - b.at); const t = timers[0]; if (!t || t.at > until) break; timers.shift(); now = t.at; t.fn(); } };
    return {run, state: () => ({ready, sdkStarts, initializeCalls}), logged, statuses, execs};
}

test('first launch starts the Ads SDK once UMP reports its result, on Android and iOS', () => {
    for (const ios of [false, true]) {
        for (const updateMs of [300, 1500, 4000]) {
            const d = consentDevice({ios, updateMs});
            d.run(30000);
            const {ready, sdkStarts, initializeCalls} = d.state();
            assert.equal(sdkStarts, 1, `${ios ? 'iOS' : 'Android'} update ${updateMs} ms: SDK never started`);
            assert.equal(ready, 1);
            assert.ok(initializeCalls <= 3, `bounded re-initialization, got ${initializeCalls}`);
        }
    }
});

// #2945: UMP shows the GDPR message, the IDFA explainer and the system ATT prompt inside the plugin's initialize call.
test('iOS reports ready only after the consent flow answered, also when cached consent starts the SDK first', () => {
    const d = consentDevice({ios: true, cachedAtStart: true, updateMs: 4000});
    d.run(3999);
    assert.deepEqual(d.state(), {ready: 0, sdkStarts: 1, initializeCalls: 1}, 'no banner while a prompt may be open');
    d.run(30000);
    assert.equal(d.state().ready, 1);
    // Android has no ATT prompt and keeps its start from cached consent.
    const a = consentDevice({cachedAtStart: true, updateMs: 4000});
    a.run(200);
    assert.equal(a.state().ready, 1);
    assert.deepEqual(a.execs, []);
});

test('a failed iOS consent update keeps ads from cached consent and requests none without it', () => {
    const cached = consentDevice({ios: true, cachedAtStart: true, failUpdate: true});
    cached.run(30000);
    assert.equal(cached.state().ready, 1);
    const fresh = consentDevice({ios: true, failUpdate: true});
    fresh.run(30000);
    assert.deepEqual(fresh.state(), {ready: 0, sdkStarts: 0, initializeCalls: 1});
});

test('the iOS adapter logs the ATT status and request mode once and hands the status to measurement', () => {
    const line = d => d.logged.filter(l => /"operation":"request_policy"/.test(l)).map(l => JSON.parse(l));
    for (const [att, personalized] of [['authorized', true], ['denied', false], ['restricted', false], ['not_determined', false]]) {
        const d = consentDevice({ios: true, privacy: ok => ok({att_status: att, personalized})});
        d.run(30000);
        assert.deepEqual(line(d), [{component: 'admob', operation: 'request_policy', att_status: att, personalized, result: 'applied'}]);
        assert.deepEqual(d.statuses, [att]);
        assert.deepEqual(d.execs.map(e => [e[0], e[1], e[2].length]), [['emiAdmobPlugin', 'twAdPrivacyState', 0]]);
        assert.equal(d.state().ready, 1);
    }
    // A build without the action, a native error or an unexpected answer never blocks ads and never logs raw values.
    for (const privacy of [undefined, (ok, fail) => fail('private'), () => { throw new Error('private'); }, () => {},
        ok => ok({att_status: 'idfa-1234', personalized: 'yes'}), ok => ok(null)]) {
        const d = consentDevice({ios: true, privacy});
        d.run(30000);
        assert.deepEqual(line(d), [{component: 'admob', operation: 'request_policy', att_status: 'unavailable', result: 'not_reported'}]);
        assert.deepEqual(d.statuses, ['unavailable']);
        assert.equal(d.state().ready, 1);
        assert.doesNotMatch(d.logged.join('\n'), /private|idfa-1234/);
    }
});

test('the app code never raises the ATT prompt itself', () => {
    for (const file of fs.readdirSync(path.join(root, 'www/js')).filter(f => /^(service|controller|app)\b.*\.js$/.test(f))) {
        assert.doesNotMatch(read('www/js/' + file), /requestIDFA|requestTrackingAuthorization/, file);
    }
});

test('ATT status reaches Analytics only as an allowlisted user property after the Analytics choice', () => {
    const on = harness(); on.m.init();
    on.m.setAdTrackingStatus('authorized'); on.m.setAdTrackingStatus('authorized');
    on.m.setAdTrackingStatus('idfa-1234'); on.m.setAdTrackingStatus(3); on.m.setAdTrackingStatus(undefined);
    assert.deepEqual(on.props, [['att_status', 'authorized']]);
    on.m.setAdTrackingStatus('denied');
    assert.deepEqual(on.props.at(-1), ['att_status', 'denied']);
    const off = harness({enabled: false}); off.m.init();
    off.m.setAdTrackingStatus('denied');
    assert.deepEqual(off.props, [], 'nothing before the choice');
    off.m.setCollectionEnabled(true);
    assert.deepEqual(off.props, [['att_status', 'denied']], 'applied once the user opts in');
    off.m.setCollectionEnabled(false); off.m.setAdTrackingStatus('authorized');
    assert.equal(off.props.length, 1, 'nothing after withdrawal');
    const sql = read('analytics/ios-att-monetization.sql');
    assert.match(sql, /user_properties[\s\S]*'att_status'/);
    assert.match(sql, /GROUP BY event_date, app_version, att_status/);
});

test('monetization queries count impressions from the app ad_lifecycle event, not the unexported automatic one', () => {
    // GA4 does not export the automatic AdMob ad_impression to BigQuery, and the default integration carries no value.
    for (const file of ['analytics/daily-monetization.sql', 'analytics/ios-att-monetization.sql']) {
        const sql = read(file);
        assert.doesNotMatch(sql, /'ad_impression'|event_value_in_usd/, file);
        for (const format of ['banner', 'native', 'interstitial']) {
            assert.match(sql, new RegExp(`event_name = 'ad_lifecycle' AND action = 'impression' AND ad_format = '${format}'`), `${file} ${format}`);
        }
        assert.match(sql, /event_name = 'ad_lifecycle' AND action = 'request' AND ad_format = 'banner'/, file);
        assert.match(sql, /event_name = 'ad_lifecycle' AND action = 'failed' AND ad_format = 'banner'/, file);
        assert.match(sql, /impressions_per_reporting_installation/, file);
        // Older Cordova builds and analytics-off sessions send automatic events but no measurement events.
        assert.match(sql, /EXISTS\(SELECT 1 FROM UNNEST\(event_params\) WHERE key = 'measurement_version'\) AS reporting/, file);
        assert.match(sql, /COUNT\(DISTINCT IF\(is_active_user AND reporting, user_pseudo_id, NULL\)\) AS reporting_installations/, file);
    }
    const daily = read('analytics/daily-monetization.sql');
    assert.doesNotMatch(daily, /@app_version/, 'compares version groups instead of one version');
    assert.match(daily, /GROUP BY event_date, platform, version_group/);
    assert.match(daily, /next_day_return_rate/);
    assert.match(daily, /ELSE 'other' END AS version_group/, 'older or missing versions stay out of the native group');
    assert.match(daily, /LEFT JOIN exported_days x ON x\.day = DATE_ADD\(d\.day, INTERVAL 1 DAY\)/, 'no return rate before the next table');
});

test('reporting queries exclude development, internal and pre-release installations over the whole export (#3228)', () => {
    const lists = [];
    for (const file of ['analytics/daily-monetization.sql', 'analytics/ios-att-monetization.sql', 'analytics/retention.sql']) {
        const sql = read(file);
        assert.doesNotMatch(sql, /team_installations/, `${file}: no manual list`);
        assert.match(sql, /WHERE e\._TABLE_SUFFIX >= '20261001' AND REGEXP_CONTAINS\(e\._TABLE_SUFFIX, r'\^\[0-9\]\{8\}\$'\)\n/,
            `${file}: every daily table since the export began, past the reported range, no streaming tables`);
        assert.match(sql, /UNNEST\(e\.event_params\) WHERE key = 'traffic_type'\) IN \('development', 'internal'\)/, `${file}: tags in any table`);
        assert.match(sql, /UNNEST\(e\.event_params\) WHERE key = 'debug_mode'\) = 1/, file);
        assert.match(sql, /u\.released_at IS NULL OR TIMESTAMP_MICROS\(e\.event_timestamp\) < u\.released_at\s+OR PARSE_DATE\('%Y%m%d', e\.event_date\) < DATE\(u\.released_at, 'Asia\/Seoul'\)/, file);
        assert.match(sql, /LEFT JOIN excluded x ON x\.user_pseudo_id = r\.user_pseudo_id\s+WHERE r\.user_pseudo_id IS NOT NULL AND x\.user_pseudo_id IS NULL/, `${file}: anti-join (BigQuery rejects NOT IN here)`);
        const list = sql.match(/release_dates AS \(([\s\S]*?)\n\), excluded AS/);
        assert.ok(list, `${file} lists the release dates`);
        lists.push(list[1]);
    }
    assert.equal(new Set(lists).size, 1, 'the three queries carry the same release list');
    const retention = read('analytics/retention.sql');
    assert.match(retention, /x\.user_pseudo_id IS NULL AND r\.app_version = @app_version/, 'cohorts count the queried version');
    // The list changes at every release (docs/operations/android-release.md, ios/README.md): check its form and that the
    // doc table names the same versions and days, not a fixed list.
    const body = lists[0].split('\n').filter(line => !/^\s*--/.test(line)).join('\n');
    const rows = [...body.matchAll(/'(ANDROID|IOS)'(?: AS platform)?, '([0-9]+\.[0-9]+\.[0-9]+)'(?: AS version)?, (?:TIMESTAMP '(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2}\+09'|CAST\(NULL AS TIMESTAMP\))/g)]
        .map(m => ({platform: m[1], version: m[2], day: m[3] || null}));
    assert.equal(rows.length, (body.match(/SELECT /g) || []).length, 'every row has a platform, a version and a KST time or NULL');
    assert.ok(rows.length > 0);
    assert.equal(new Set(rows.map(r => `${r.platform} ${r.version}`)).size, rows.length, 'no version twice');
    const doc = fs.readFileSync(path.join(__dirname, '../../docs/operations/monetization.md'), 'utf8');
    const table = doc.slice(doc.indexOf('| Platform | Version | Production release (KST) | Source |'));
    const docRows = [...table.matchAll(/^\| (Android|iOS) \| ([0-9.]+) \| ([^|]+) \|/gm)].map(m => ({platform: m[1].toUpperCase(), version: m[2], when: m[3].trim()}));
    assert.deepEqual(docRows.map(r => `${r.platform} ${r.version}`).sort(), rows.map(r => `${r.platform} ${r.version}`).sort(), 'the doc table lists the same versions');
    for (const row of rows) {
        const docRow = docRows.find(r => r.platform === row.platform && r.version === row.version);
        if (row.day) assert.ok(docRow.when.startsWith(row.day), `${row.platform} ${row.version}: doc says ${docRow.when}, query ${row.day}`);
        else assert.match(docRow.when, /^not released/, `${row.platform} ${row.version}: NULL in the queries`);
    }
});

test('the analytics contract documents native first-session weather display', () => {
    const contract = read('analytics/events.md');
    assert.match(contract, /\| `weather_display` \| Native iOS and Android/);
    assert.match(contract, /linked-displayed \/ eligible installations/);
});

const {summarizeFirstWeather} = require('./first-weather-display.cjs');
const us = timestamp => Date.parse(timestamp) * 1000;
const start = us('2027-01-02T08:00:00+09:00');
const rawParam = (key, value) => ({
    key, value: {[typeof value === 'boolean' ? 'boolean_value' : typeof value === 'number' ? 'int_value' : 'string_value']: value},
});
function fact(user_pseudo_id, event_name, {platform = 'IOS', t = start, id = 7, number, params = [], ...overrides} = {}) {
    return {
        app_info: {id: 'net.wizardfactory.todayweather', version: '99.1'},
        stream_id: 'fixture-stream', platform, user_pseudo_id, event_name, event_timestamp: t,
        event_date: new Date((t / 1000) + 9 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, ''),
        event_params: [
            ...(id == null ? [] : [rawParam('ga_session_id', id)]),
            ...(number == null ? [] : [rawParam('ga_session_number', number)]),
            ...params,
        ],
        ...overrides,
    };
}
function firstWeather(rows, overrides = {}) {
    const dailyTables = new Map(['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']
        .map(day => [day, []]));
    for (const row of rows) {
        const day = row.event_date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        if (!dailyTables.has(day)) dailyTables.set(day, []);
        dailyTables.get(day).push(row);
    }
    const releaseDates = new Map([...read('analytics/retention.sql').matchAll(
        /SELECT '(ANDROID|IOS)'(?: AS platform)?, '([^']+)'(?: AS version)?, (?:TIMESTAMP '([^']+)'|CAST\(NULL AS TIMESTAMP\))/g,
    )].map(([, platform, version, timestamp]) => [platform + '/' + version, timestamp ? us(timestamp) : null]));
    const supported = new Set(['IOS/99.1', 'ANDROID/99.1']);
    for (const build of supported) releaseDates.set(build, us('2027-01-01T00:00:00+09:00'));
    releaseDates.set('IOS/99.2', null);
    return summarizeFirstWeather({dailyTables, releaseDates, supported, exportStart: '2027-01-01',
        reportStart: '2027-01-02', reportEnd: '2027-01-05', asOf: '2027-01-09', ...overrides});
}

test('first weather display retains a deferred-only closed pair on each platform', () => {
    for (const platform of ['IOS', 'ANDROID']) {
        const params = [rawParam('deferred_analytics_collection', 1)];
        const result = firstWeather([
            fact('a', 'first_open', {platform, params}), fact('a', 'weather_display', {platform, t: start + 1}),
            fact('b', 'first_open', {platform, params}),
            fact('prior', 'first_open', {platform, params: [...params, rawParam('previous_first_open_count', 1)]}),
        ]);
        assert.equal(result.rate, 1 / 2);
        assert.equal(result.numerator, 1);
        assert.equal(result.denominator, 2);
        assert.equal(result.buckets.missing, 1);
        assert.equal(result.reasons.prior, 1);
        assert.deepEqual(result.deferred, {positive: 2, negative: 0, missing: 0, malformed: 0});
    }
});

test('first weather display scans newer daily tables for team evidence only', () => {
    const newer = us('2027-01-06T00:00:00+09:00');
    const result = firstWeather([
        fact('team', 'first_open'), fact('team', 'weather_display', {t: start + 1}),
        fact('team', 'screen_view', {t: newer, params: [rawParam('traffic_type', 'internal')]}),
        fact('missing', 'first_open'), fact('missing', 'weather_display', {t: newer}),
        fact('new-open', 'first_open', {t: newer}),
        fact('intraday', 'first_open'),
        fact('intraday', 'screen_view', {t: newer, params: [rawParam('debug_mode', 1)], event_date: 'intraday_20270106'}),
    ]);
    assert.equal(result.buckets.team, 1);
    assert.equal(result.buckets.missing, 2);
    assert.equal(result.denominator, 2);
    assert.equal(result.rate, 0);
});

test('first weather deferred diagnostics partition the denominator without changing it', () => {
    const deferred = value => [rawParam('deferred_analytics_collection', value)];
    function summarize(deferredValues) {
        return firstWeather([
            fact('positive', 'first_open', {params: [...deferred(1), ...deferred(true)]}),
            fact('positive', 'weather_display'),
            fact('negative', 'first_open', {params: [...deferred(0), ...deferred(false)]}),
            fact('absent', 'first_open'),
            ...deferredValues.map(params => fact('malformed', 'first_open', {params})),
        ]);
    }
    for (const values of [[deferred(2)], [deferred('1')], [[...deferred(1), ...deferred(0)]],
        [deferred(1), deferred(0)]]) {
        const result = summarize(values);
        assert.deepEqual(result.deferred, {positive: 1, negative: 1, missing: 1, malformed: 1});
        assert.equal(Object.values(result.deferred).reduce((a, b) => a + b), result.denominator);
        assert.equal(result.rate, 1 / 4);
    }
    const equal = summarize([deferred(1), deferred(true)]);
    assert.equal(equal.deferred.positive, 2);
    assert.equal(equal.rate, 1 / 4);
});

test('first weather cohort excludes acquisitions and uses the earliest open before cohort and build filters', () => {
    function open(user, ...parameters) {
        return fact(user, 'first_open', {params: parameters.map(([key, value]) => rawParam(key, value))});
    }
    const result = firstWeather([
        open('sdk-spelling', ['update_with_analytics', 1]),
        open('help-spelling', ['updated_with_analytics', 1]),
        open('equal', ['update_with_analytics', true], ['updated_with_analytics', 1]),
        open('negative', ['updated_with_analytics', false], ['updated_with_analytics', 0]),
        open('conflict', ['update_with_analytics', 1], ['updated_with_analytics', 0]),
        open('duplicate-conflict', ['update_with_analytics', 1], ['update_with_analytics', 0]),
        open('bad-key-value', ['update_with_analytics', '1']),
        open('prior', ['previous_first_open_count', 2]),
        open('reset', ['reset_analytics_cause', 'fixture-reset']),
        open('multi', ['reset_analytics_cause', 2], ['previous_first_open_count', 1]),
        open('unknown'),
        fact('outside', 'first_open', {t: start - 86_400_000_000}),
        open('outside'),
        fact('unknown-build', 'first_open', {t: start - 1, app_info: {id: 'net.wizardfactory.todayweather', version: '96.0'}}),
        open('unknown-build'),
        fact('prerelease', 'first_open', {app_info: {id: 'net.wizardfactory.todayweather', version: '99.2'}}),
        fact('known-public-old', 'first_open', {app_info: {id: 'net.wizardfactory.todayweather', version: '2.2.1'}}),
        fact('wrong-app', 'first_open', {app_info: {id: 'other.fixture', version: '99.1'}}),
        fact('wrong-platform', 'first_open', {platform: 'WEB'}),
        fact('missing-stream', 'first_open', {stream_id: undefined}),
        fact(undefined, 'first_open'),
    ]);
    assert.deepEqual(result.buckets, {displayed: 0, missing: 2, team: 1, unsupported: 2, outside: 1, flagged: 6,
        ambiguous: 3, unlinked: 0, incomplete: 0});
    assert.deepEqual(result.reasons, {update: 3, prior: 2, reset: 2});
    assert.equal(result.unknown.reset, 6);
    assert.equal(result.missingKeyOpens, 2);
});

test('first weather uses exact first-session linkage and matching installation keys across midnight', () => {
    const nextDay = us('2027-01-03T00:01:00+09:00');
    const anchor = fact('direct', 'first_open');
    const result = firstWeather([
        anchor, anchor, fact('direct', 'session_start', {t: start - 1000, number: 1}),
        fact('direct', 'weather_display', {t: nextDay}), fact('direct', 'weather_display', {t: nextDay + 1}),
        fact('earlier-other', 'first_open'), fact('earlier-other', 'session_start', {id: 6, t: start - 1000}),
        fact('linked', 'first_open', {id: null}), fact('linked', 'session_start', {number: 1}),
        fact('linked', 'session_start', {number: 1}), fact('linked', 'weather_display', {t: start + 1}),
        ...[1, 30_000_000].flatMap(delta => [
            fact('offset-' + delta, 'first_open', {id: null}), fact('offset-' + delta, 'session_start', {number: 1, t: start + delta}),
        ]),
        fact('competing', 'first_open', {id: null}), fact('competing', 'session_start', {number: 1}),
        fact('competing', 'session_start', {id: 8, number: 1}),
        fact('direct-conflict', 'first_open'), fact('direct-conflict', 'session_start', {id: 8, number: 1}),
        fact('linked-conflict', 'first_open'), fact('linked-conflict', 'weather_display', {number: 2}),
        fact('tied', 'first_open'), fact('tied', 'first_open', {id: 8}),
        fact('invalid', 'first_open', {id: 0}),
        fact('later-only', 'first_open'), fact('later-only', 'session_start', {id: 9, number: 2, t: start + 1000}),
        fact('later-only', 'weather_display', {id: 9, number: 2, t: start + 1001}),
        fact('wrong-key', 'first_open'), fact('wrong-key', 'weather_display', {stream_id: 'other'}),
        fact('wrong-key', 'weather_display', {platform: 'ANDROID'}),
        fact('wrong-key', 'weather_display', {t: start - 1}),
    ]);
    assert.equal(result.buckets.displayed, 2);
    assert.equal(result.buckets.missing, 2);
    assert.equal(result.buckets.unlinked, 2);
    assert.equal(result.buckets.ambiguous, 5);
    assert.equal(result.reasons.prior, 1);
    assert.equal(result.rate, 1 / 2);
});

test('first weather rejects simultaneous competing starts on either linkage path, with or without a display', () => {
    for (const platform of ['IOS', 'ANDROID']) {
        for (const fallback of [true, false]) {
            for (const displayed of [true, false]) {
                const rows = [fact('one', 'first_open', {platform, id: fallback ? null : 7})];
                if (fallback) rows.push(fact('one', 'session_start', {platform, number: 1}));
                if (displayed) rows.push(fact('one', 'weather_display', {platform, t: start + 2}));
                for (const number of [1, 2, undefined]) {
                    for (const delay of [0, 1]) {
                        const other = fact('one', 'session_start', {platform, id: 88, number, t: start + delay});
                        const result = firstWeather([...rows, other]);
                        const ambiguous = delay === 0 || number === 1;
                        const label = JSON.stringify({platform, fallback, displayed, number, delay});
                        assert.equal(result.buckets.ambiguous, Number(ambiguous), label);
                        assert.equal(result.denominator, Number(!ambiguous), label);
                        assert.equal(result.numerator, Number(!ambiguous && displayed), label);
                        assert.equal(result.rate, ambiguous ? null : Number(displayed), label);
                    }
                }
            }
        }
    }
});

test('first weather distinguishes a conflicting exact start from insufficient linkage', () => {
    const result = firstWeather([
        fact('no-id', 'first_open', {id: null}), fact('no-id', 'session_start', {id: 88, number: 2}),
        fact('missing', 'first_open', {id: null}), fact('missing', 'session_start'),
        fact('no-number', 'first_open', {id: null}), fact('no-number', 'session_start'),
        fact('no-number', 'session_start', {id: 88}),
        fact('same', 'first_open'), fact('same', 'session_start', {number: 2}),
        fact('bad', 'first_open'), fact('bad', 'session_start', {id: 0}),
        fact('absent', 'first_open'), fact('absent', 'session_start', {id: null, number: 2}),
    ]);
    assert.equal(result.buckets.ambiguous, 5);
    assert.equal(result.buckets.unlinked, 1);
    assert.equal(result.denominator, 0);
});

test('first weather keeps reset causes distinct from missing and malformed parameters', () => {
    function open(user, ...causes) {
        return fact(user, 'first_open', {params: causes.map(value => rawParam('reset_analytics_cause', value))});
    }
    const rows = [
        open('literal', 'missing', 'missing'), open('literal', 'missing'),
        open('other', 'malformed'), open('other', 'malformed'),
        open('absent'), open('zero', 0), open('invalid', ''),
        open('conflict', 'missing'), open('conflict', 'malformed'),
        open('typed', '1'), open('typed', 1),
        open('partial'), open('partial', 'missing'),
        open('repeated', 'reset', 'other'),
    ];
    const result = firstWeather(rows);
    assert.equal(result.reasons.reset, 2);
    assert.equal(result.unknown.reset, 1);
    assert.equal(result.buckets.ambiguous, 5);
    assert.equal(result.denominator, 2);
    assert.deepEqual(firstWeather([...rows, ...rows].reverse()), result);
});

test('first weather requires a complete KST next day and strict inactivity for successes and misses', () => {
    const cutoff = us('2027-01-06T00:00:00+09:00');
    const lastDay = us('2027-01-05T12:00:00+09:00');
    const lastActivity = cutoff - 30 * 60 * 1_000_000;
    const rows = [];
    for (const displayed of [true, false]) {
        for (const offset of [-1, 0, 1]) {
            const user = displayed + '/' + offset;
            rows.push(fact(user, 'first_open'));
            if (displayed) rows.push(fact(user, 'weather_display', {t: start + 1}));
            rows.push(fact(user, 'screen_view', {t: lastActivity + offset}));
        }
    }
    rows.push(fact('no-next-day', 'first_open', {t: lastDay}));
    rows.push(fact('no-next-day', 'weather_display', {t: lastDay + 1}));
    const result = firstWeather(rows);
    assert.equal(result.buckets.incomplete, 5);
    assert.equal(result.numerator, 1);
    assert.equal(result.denominator, 2);
    assert.equal(result.rate, 1 / 2);
    assert.equal(firstWeather([], {dailyTables: new Map()}).withheld, 'daily-gap');
    assert.equal(firstWeather([], {reportStart: '2026-12-31'}).withheld, 'truncated');
    assert.equal(firstWeather([]).rate, null);
});
