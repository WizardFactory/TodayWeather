'use strict';

var words = require('./measurementWords');

var RISE = /상승|오르|올라|높아|높겠|더 따뜻|上昇|上が|(?:\brises?|\brising|\brose|\bclimb(?:s|ed|ing)?|\bincreas\w*|\bhigher|\bwarmer)\b|anstieg|steigt|höher|augmente|hausse|monte|gagn(?:e|ent|era|eront)\b|plus (?:élev|chaud)[a-zé]*|sub[ei]r?|aument\w*|ascen\w*|asciend\w*|m[aá]s (?:alt|c[aá]lid)|mais (?:alt|quent)/i;
var FALL = /하강|하락|내려|떨어|낮아|낮겠|더 추|下降|下が|低下|\b(?:falls?|falling|fell|drops?|dropped|decreas\w*|lower|colder|cooler)\b|sinkt|fällt|niedriger|baisse|plus froid[a-zé]*|descend\w*|desciend\w*|desce(?:rá)?\b|diminu\w*|baj\w*|cai\w*|menos alt|m[aá]s fr[ií]|mais fri/i;

// These labels describe the facts rather than the translated words. Gaps are
// scanned only after the numeric scanner has claimed dates, decimals and ranges.
var TERMS = [
    ['low', /최저|最低(?:気温)?|tiefsttemperatur|tiefstwert|\b(?:lows?|minimum|minima)\b|minimales?|m[ií]nimas?|m[ií]nimos?/i],
    ['high', /최고|最高(?:気温)?|höchsttemperatur|höchstwert|\b(?:highs?|maximum|maxima)\b|maximales?|m[aá]ximas?|m[aá]ximos?/i],
    ['spread', /일교차|기온\s*(?:차|변화폭)|温度差|寒暖差|temperatur(?:spanne|unterschied)|(?:temperature|diurnal) (?:range|spread|difference|swing)|(?:écart|amplitude) (?:thermique|de température)|(?:amplitu[dt]|oscilaci[oó]n|oscila[çc][ãa]o) (?:térmica|térmico)|diferen[cç]a de temperatura/i],
    ['normal', /평년|平年|normal(?:e|es)?\b|lo habitual|o habitual|jahr(?:es)?mittel|üblich/i],
    ['prior', /이전|전날|前日|previous (?:day|period|reading)|prior (?:day|period|reading)|vortag|précédent|anterior/i],
    ['rise', RISE],
    ['fall', FALL],
    ['point', /\b(?:(?:rises?|rising|rose|falls?|falling|fell|drops?|dropping|dropped|increas(?:es?|ing|ed)|decreas(?:es?|ing|ed)|climbs?|climbing|climbed) (?:up |down )?to|to reach|reaches|bis auf|steigt auf|sinkt auf|(?:sube|subirá|baja|bajará|asciende|ascenderá|desciende|descenderá|aumenta|aumentará|disminuye|disminuirá) (?:a|hasta)|(?:sobe|desce) (?:para|até)|(?:monte(?:ra)?|descend(?:ra|ront|s|ent)?|baisse(?:ra)?) (?:à|jusqu[’']à))(?=\s|$)|로\s*(?:상승|하락|오르|올라|내려|떨어)/i],
    ['relative', /보다|より|compared (?:to|with)|(?:higher|lower|warmer|colder|cooler) than|qu[’']hier|(?:rise|fall|increase|decrease) of|gegenüber|als normal|par rapport|respecto|acima d[ao]|abaixo d[ao]/i],
    ['today', /오늘|きょう|今日|\btoday\b|\bheute\b|aujourd[’']hui|\bhoy\b|\bhoje\b/i],
    ['tomorrow', /내일|あす|明日|\btomorrow\b|\bmorgen\b(?!s)|\bdemain\b|\bmañana\b(?!\s*(?:por|de)\b)|\bamanhã\b/i],
    ['yesterday', /어제|きのう|昨日|\byesterday\b|\bgestern\b|\bhier\b|\bayer\b|\bontem\b/i],
    ['morning', /오전|아침|午前|朝|\bmorning\b|\bmorgens\b|\bvormittag|matin|por la mañana|de la mañana|de manhã|pela manhã/i],
    ['afternoon', /오후|午後|\bafternoon\b|nachmittag|après-midi|tarde/i],
    ['evening', /저녁|夕方|\bevening\b|\babends?\b|\bsoir\b|atardecer|anoitecer/i],
    ['night', /밤|夜|\bnight\b|\bnacht\b|nuit|noche|noite/i],
    ['gust', /순간풍속|돌풍|突風|\bgusts?\b|böen?|rafales?|rachas?|rajadas?/i],
    ['sustained', /평균풍|지속풍|平均風|持続風|sustained wind|mean wind|dauerwind|mittlerer wind|vent moyen|viento sostenido|vento sustentado/i],
    ['snow', /적설(?:량)?|쌓이|降雪|積雪|snow(?:fall| depth)?|schnee|neige|nieve|neve/i],
    ['rain', /강수량|강우량|강수|강우|호우|비(?=가|는| |$)|雨|降水|rain(?:fall)?|niederschlag|regen|pluie|pr[eé]cipitations?|lluvia|chuva/i],
    ['wave', /파고|波高|vagues?|waves?|wellen|olas?|ondas?/i],
    ['altitude', /해발|고도|높이|標高|elevation|altitud(?:e)?|Meeresspiegel|snow (?:level|above)|neige au-dessus|cota de nieve|schneefallgrenze|schneehöhe|höhenlage|Meeresspiegel/i],
    ['visibility', /가시거리|시정|視程|visibility|sichtweite|visibilit[eé]|visibilidad|visibilidade/i],
    ['distance', /거리|距離|\bdistance\b|entfernung|distancia|distância/i]
];
var DAYS = ['today', 'tomorrow', 'yesterday'];
var PERIODS = ['morning', 'afternoon', 'evening', 'night'];
// The city pairs use the same local names as the national air table.
var PLACE_ALIASES = new Map([['서울', 'seoul'], ['séoul', 'seoul'], ['부산', 'busan']]);
var KNOWN_PLACES = /서울|인천|광주|부산|강원영동|경북북동산지|경기북부|제주(?:도)?|전남|전북|충남|충북|(?:Seoul|Séoul|Madrid|Paris|Busan|Incheon|Gwangju)(?![A-Za-z])/gi;
var BOUNDARY = /[,;、，；。!?]|\.(?=\s|$)|(?:\b(?:and|with|avec|et|y|e|und)\b|그리고|および)/i;

function isQuantity(entry) {
    var fact = entry.fact;
    return fact[0] === 'quantity' || (fact[0] === 'range' && typeof fact[1] === 'string' && !!fact[3]);
}

function boundary(text, left, right, anchors) {
    var cursor = left;
    for (var anchor of anchors) {
        if (anchor.start < left || anchor.end > right) continue;
        var match = BOUNDARY.exec(text.slice(cursor, anchor.start));
        if (match) return cursor + match.index;
        cursor = anchor.end;
    }
    var match = BOUNDARY.exec(text.slice(cursor, right));
    return match ? cursor + match.index : -1;
}

function places(prose) {
    var names = new Set();
    function add(label) {
        var normalized = label.toLowerCase().trim().replace(/\s+/g, ' ');
        names.add(PLACE_ALIASES.get(normalized) || normalized);
    }
    var pair = /\(([^\d()]{1,60})\)/g;
    var match;
    while ((match = pair.exec(prose))) {
        if (match[1].trim() && !/^(?:overview|forecast|참고|개황|nota)$/i.test(match[1].trim())) add(match[1]);
    }
    prose = prose.replace(pair, ' ');
    var heading = /(?:^|[,;.!?])\s*([A-ZÀ-Þ][\p{L}'’ -]{1,39}|[가-힣]{2,20})\s*:/gu;
    while ((match = heading.exec(prose))) {
        var label = match[1].trim();
        if (!/^(?:temperatures?|wind|pressure|forecast|warning|기온|풍속|강풍|기압|예보|특보)$/i.test(label) &&
            !TERMS.some(function (term) { return term[1].test(label); })) add(label);
    }
    while ((match = KNOWN_PLACES.exec(prose))) add(match[0]);
    var named = /(?:\b(?:in|for|near|en|sur|em|bei|für|at|para)\s+|à\s+)([A-ZÀ-Þ][a-zà-ÿ][\p{L}'’-]*(?:\s+[A-ZÀ-Þ][a-zà-ÿ][\p{L}'’-]*){0,3})/gu;
    while ((match = named.exec(prose))) add(match[1]);
    var korean = /([가-힣]{2,20})\s+(?=최저|최고|강수량|적설|가시거리)/g;
    while ((match = korean.exec(prose))) {
        if (!/^(?:시간당|시속)$/.test(match[1]) && !TERMS.some(function (term) { return term[1].test(match[1]); })) add(match[1]);
    }
    var subject = /(?:^|[,;:]\s*|\s)([A-ZÀ-Þ][a-zà-ÿ][\p{L}'’-]*(?:\s+[A-ZÀ-Þ][a-zà-ÿ][\p{L}'’-]*){0,3})\s+(?=low|high|minim|maxim|tiefst|höchst|rain|snow|visibility)/gu;
    while ((match = subject.exec(prose))) {
        if (!/^(?:the|el|la|le|les|der|die|das|o|os|as)$/i.test(match[1]) &&
            !TERMS.some(function (term) { return term[1].test(match[1]); })) add(match[1]);
    }
    return Array.from(names).sort();
}

// An unlabelled temperature is not evidence that an offset applies. Admit
// common explicit reading phrases only when they lead directly to the value.
var READING = /(?:기온(?:은|는|이|가)?|気温(?:は|が)?|\b(?:temperatures?|temperatur(?:en)?|températures?|temperaturas?))(?:\s*(?:today|tomorrow|heute|morgen|hoy|hoje|demain|sont?|seront?|is|are|was|were|will be|at least|at most|about|around|under|above|below|at|de|es|é|liegt bei|au moins|au plus|al menos|pelo menos|mindestens|höchstens|오늘|내일|약)){0,4}\s*$/i;
var DIRECTION = '(?:' + RISE.source + '|' + FALL.source + ')';
var DIRECTION_BEFORE = new RegExp(DIRECTION +
    "(?:\\s*(?:by|to|of|up to|down to|at most|at least|about|approximately|jusqu[’']à|de|en|à|a|hasta|até|um|auf|bis|para|약|최대|최소)){0,4}\\s*$", 'i');
var DIRECTION_AFTER = new RegExp('^\\s*' + DIRECTION, 'i');
var DIRECTION_REFERENCE = /^\s*(?:above|below|por encima de|por debajo de|acima d[ao]|abaixo d[ao]|au-dessus de|en dessous de|über|unter)\b/i;
var UNRESOLVED_CHANGE = /변동|변화|증감|変化|変動|\b(?:chang(?:e|es|ed|ing)|fluctuat\w*|variat\w*|anomal\w*|departures?|deviat\w*|offsets?|gradients?|swing(?:s|ing)?|differ(?:s|ed|ing))\b|schwank\w*|variation|variaci[oó]n|variaç[ãa]o/i;

var ENDPOINT_WORDS = /(?:\b(?:up to|down to|to|hasta|até|bis)|jusqu[’']à)\s*$/i;
var CHANGE_BOUND = /\b(?:by|of|de|um)\s+(?:(?:up to|down to|hasta|até|bis)\b|jusqu[’']à)\s*$/i;
var UNRESOLVED_COMPARISON = /^\s*(?:더(?=\s|$)|(?:more|less|de plus|de moins|m[aá]s|menos|mehr|weniger)\b)/i;

function classify(unit, prose, leading, trailing, original) {
    var labels = new Set(TERMS.filter(function (term) { return term[1].test(term[0] === 'distance' ? prose.replace(/가시거리/g, '') : prose); }).map(function (term) { return term[0]; }));
    var day = DAYS.filter(function (key) { return labels.has(key); });
    var period = PERIODS.filter(function (key) { return labels.has(key); });
    var location = places(prose);
    if (day.length > 1 || period.length > 1 || location.length > 1) return null;
    var role = '';
    if (unit === '°c' || unit === '°f') {
        var low = labels.has('low'), high = labels.has('high');
        var spread = labels.has('spread');
        if (UNRESOLVED_CHANGE.test(prose) && !spread) return null;
        var reference = labels.has('normal') ? 'normal' : labels.has('prior') ? 'prior' :
            (labels.has('relative') && day[0] === 'yesterday' ? 'yesterday' : '');
        var rise = labels.has('rise') || !!reference &&
            /above|warmer|über|supérieur|au-dessus|por encima|acima|より高/i.test(prose);
        var fall = labels.has('fall') || !!reference &&
            /below|colder|cooler|unter|inférieur|en dessous|por debajo|abaixo|より低/i.test(prose);
        if (!rise && !fall && UNRESOLVED_COMPARISON.test(trailing)) return null;
        if ((low && high) || (rise && fall) || (spread && (rise || fall || low || high)) ||
            (labels.has('normal') && labels.has('prior'))) return null;
        role = low ? 'low' : high ? 'high' : spread ? 'spread' : '';
        if (rise || fall) {
            if (!DIRECTION_BEFORE.test(leading.slice(-96)) && !DIRECTION_AFTER.test(trailing.slice(0, 96)) &&
                !(reference && DIRECTION_REFERENCE.test(trailing))) return null;
            var direction = rise ? 'rise' : 'fall';
            var absolute = labels.has('point') || /(?:까지|まで)\s*(?:상승|하락|오르|올라|내려|떨어|上昇|低下|上が|下が)/.test(original);
            if (absolute && reference) return null;
            if (!absolute && ENDPOINT_WORDS.test(leading.slice(-96)) && !CHANGE_BOUND.test(leading.slice(-96))) return null;
            role = (role ? role + ':' : '') + (absolute ? 'point-' : 'delta-') + direction;
            if (reference) role += ':' + reference;
        } else if (labels.has('relative') || labels.has('normal')) {
            return null;
        } else if (!role && READING.test(leading.slice(-96))) {
            role = 'reading';
        }
    } else if (/^(m\/s|km\/h|mph|kt|bft)$/.test(unit)) {
        if (labels.has('gust') && labels.has('sustained')) return null;
        role = labels.has('gust') ? 'gust' : labels.has('sustained') ? 'sustained' : '';
    } else if (/^(m|km|mi)$/.test(unit)) {
        var lengths = ['visibility', 'distance', 'altitude', 'wave'].filter(function (key) { return labels.has(key); });
        if (lengths.length > 1) return null;
        role = lengths[0] || '';
    } else if (/^(mm|cm|in)(\/|$)/.test(unit)) {
        if (labels.has('snow') && labels.has('rain')) return null;
        role = labels.has('snow') ? 'snow' : labels.has('rain') ? 'rain' : '';
    }
    return {role: role, day: day[0] || '', period: period[0] || '', place: location[0] || ''};
}

function duration(entry) {
    return entry.fact[0] === 'quantity' && /^(s|min|h|day)$/.test(entry.fact[2]);
}

function bind(text, entries, remaining) {
    var quantities = entries.filter(function (entry) { return isQuantity(entry) && !duration(entry); });
    if (!quantities.length) return entries;
    var anchors = entries.filter(function (entry) { return !isQuantity(entry) || duration(entry); });
    var start = 0;
    var head = 0;
    // A group without a verified separator shares one scope. Competing labels
    // are rejected there instead of assigning the nearest noun to each value.
    while (head < quantities.length) {
        if (remaining && !remaining()) return null;
        var tail = head;
        var end = text.length;
        while (tail + 1 < quantities.length) {
            var split = boundary(text, quantities[tail].end, quantities[tail + 1].start, anchors);
            if (split !== -1) { end = split; break; }
            tail++;
        }
        var members = quantities.slice(head, tail + 1);
        var scope = anchors.filter(function (entry) { return entry.start >= start && entry.end <= end; });
        var spans = members.concat(scope);
        members.forEach(function (entry) {
            entry.tokens.forEach(function (token) {
                if (token.periodLead && token.periodLead.start >= start) spans.push(token.periodLead);
            });
        });
        spans.sort(function (a, b) { return a.start - b.start; });
        var cursor = start;
        var gaps = [];
        for (var span of spans) {
            if (span.start >= cursor) gaps.push(text.slice(cursor, span.start));
            cursor = Math.max(cursor, span.end);
        }
        gaps.push(text.slice(cursor, end));
        var prose = gaps.join(' ');
        var numeric = scope.map(function (entry) { return JSON.stringify(entry.fact); }).sort();
        var original = text.slice(start, end);
        var strayPeriod = words.unmatchedPeriod(prose);
        var straySign = words.unattachedSign.test(prose);
        for (var entry of members) {
            var unit = entry.fact[0] === 'range' ? entry.fact[3] : entry.fact[2];
            if (/^(?:°[cf]|m\/s|km\/h|mph|kt|bft|mm|cm|in)(?:\/|$)/.test(unit) && strayPeriod) return null;
            if (/^°[cf]$/.test(unit) && straySign) return null;
            var context = classify(unit, prose, text.slice(start, entry.start), text.slice(entry.end, end), original);
            if (!context) return null;
            entry.context = [context.role, context.day, context.period, context.place, numeric];
        }
        if (end < text.length) {
            var separator = BOUNDARY.exec(text.slice(end, end + 12));
            start = end + separator[0].length;
        }
        head = tail + 1;
    }
    // Distinct readings within a dimension require distinct provable bindings.
    var bindings = new Map();
    for (var item of quantities) {
        var unit = item.fact[0] === 'range' ? item.fact[3] : item.fact[2];
        var key = JSON.stringify([unit, item.context]);
        var signature = JSON.stringify(item.fact);
        if (bindings.has(key) && bindings.get(key) !== signature) return null;
        bindings.set(key, signature);
    }
    return entries;
}

module.exports = {bind: bind};
