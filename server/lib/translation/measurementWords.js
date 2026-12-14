'use strict';

var NEGATIVE = '영하|마이너스|氷点下|零下|マイナス|\\b(?:minus|negative|moins|menos|négati(?:f|ve)|negativ[ao]?)\\b';
var BELOW_ZERO = '\\b(?:below zero|under zero|beneath zero|below freezing|(?:sous|en dessous de|au-dessous de) z[ée]ro|unter null|bajo cero|abaixo de zero)\\b';
var ABOVE_ZERO = '영상|\\b(?:above zero|au-dessus de z[ée]ro|über null|sobre cero|acima de zero)\\b';
var NEGATIVE_LEAD = new RegExp('(' + NEGATIVE + '|' + BELOW_ZERO + ')\\s*$', 'i');
var POSITIVE_LEAD = new RegExp('(' + ABOVE_ZERO + ')\\s*$', 'i');
var NEGATIVE_TAIL = new RegExp('^\\s*(' + BELOW_ZERO + ')', 'i');
var POSITIVE_TAIL = new RegExp('^\\s*(' + ABOVE_ZERO + ')', 'i');
var UNATTACHED_SIGN = /영하|마이너스|氷点下|零下|マイナス|\b(?:minus|negative|négati(?:f|ve)|negativ[ao]?|(?:below|under|beneath|above) zero|below freezing|(?:sous|en dessous de|au-dessous de) z[ée]ro|(?:unter|über) null|(?:bajo|sobre) cero|(?:abaixo|acima) de zero)\b/i;

function signWords(before, after) {
    var lead = NEGATIVE_LEAD.exec(before);
    // au moins, al menos and pelo menos are lower bounds.
    if (lead && /^(?:moins|menos)$/i.test(lead[1]) &&
        /\b(?:au|al|pelo)\s*$/i.test(before.slice(0, lead.index))) lead = null;
    var tail = NEGATIVE_TAIL.exec(after);
    // Freezing is neither a degree sign nor always zero in the reported unit.
    if ((lead && /freezing/i.test(lead[1])) || (tail && /freezing/i.test(tail[1]))) return {invalid: true};
    var negative = !!(lead || tail);
    lead = lead || POSITIVE_LEAD.exec(before);
    tail = tail || POSITIVE_TAIL.exec(after);
    return {negative: negative, lead: lead, tail: tail, invalid: !!(lead && tail)};
}

var RATE_HOUR = /^(?:hourly\b|(?:stündlich|stdl\.)(?![\p{L}])|à\s+l[’']heure\b|hora a hora\b|chaque heure\b|toutes les heures\b|毎時|一時間ごと|시간마다)/iu;
var RATE_DAY = /^(?:daily\b|täglich(?![\p{L}])|chaque jour\b|cada d[ií]a\b|a cada dia\b|毎日)/iu;
var HOUR_WINDOW = /^(?:(?:in|over|for|during|within|en|sur|pendant|durante|em|innerhalb|während)\s+(?:an?|one|una?|une|uma|ein(?:er|e)?)\s+(?:hours?|heures?|horas?|stunden?)\b|한\s*시간\s*동안|一時間(?:の間|で))/i;
var DAILY_WINDOW = /^(?:(?:in|over|for|during|within|en|sur|pendant|durante|em|innerhalb|während)\s+(?:an?|one|una?|une|uma|ein(?:er|e)?)\s+(?:days?|jours?|d[ií]as?|tage?)\b|하루\s*동안|一日(?:の間|で))/i;
var RAIN_WORDS = /^(?:(?:de pluie|of rain|regen|de lluvia|de precipitación|de chuva|降水量|강수량)\s+)/i;
var PERIOD_HINT = /시간당|시간마다|한\s*시간\s*동안|하루\s*동안|毎時|毎時間|一時間(?:ごと|の間|で)|\b(?:hourly|daily|stündlich|täglich|chaque heure|chaque jour|toutes les heures|hora a hora)\b|à\s+l[’']heure\b|\b(?:(?:each|every|per|cada|par|por|pro|je|jede[nms]?)\s+(?:(?:one|an?|un[a]?|une|uma|\d+)\s+)?(?:hours?|heures?|horas?|stunden?|days?|jours?|d[ií]as?|tage?|seconds?|secondes?|segundos?|sekunden?|minutes?|minutos?|fortnights?|weeks?))\b/i;

var NAMED_PERIODS = [[RATE_HOUR, 'h'], [RATE_DAY, 'day'], [HOUR_WINDOW, 'over-h'], [DAILY_WINDOW, 'over-day']];

function namedPeriod(text) {
    for (var entry of NAMED_PERIODS) {
        var match = entry[0].exec(text);
        if (match) return {text: match[0], unit: entry[1]};
    }
    return null;
}

function suffixPeriod(text) {
    var spacing = /^\s*/.exec(text)[0].length;
    var rain = RAIN_WORDS.exec(text.slice(spacing));
    var offset = spacing + (rain ? rain[0].length : 0);
    var phrase = namedPeriod(text.slice(offset));
    return phrase && {text: text.slice(0, offset + phrase.text.length), unit: phrase.unit};
}

// The caller passes only prose outside recognized measurement, clock, duration
// and period spans. A remaining time-unit noun cannot be bound to a fact.
var TIME_UNIT_NOUN = /(?:^|[^\p{L}\p{M}])(?:hours?|heures?|horas?|stunden?|minutes?|minuten|minutos?|seconds?|secondes?|segundos?|sekunden?|days?|jours?|d[ií]as?|tag(?:en?)?|weeks?|fortnights?|semaines?|semanas?|wochen?)(?![\p{L}\p{M}])/iu;
var CJK_TIME_UNIT_NOUN = /時間|分間|秒間|日間|週間|一日(?:の間|で)|(?:^|[^가-힣]|한|두|세|네|몇)(?:시간|분간|초간|일간|하루)/;

// Short forms such as “h” can also be labels. Require a nearby time cue;
// numeric durations and rates have already been removed by the binder.
var HOUR_ABBREVIATION = /(?:^|[^\p{L}\p{M}\d])((?:hrs?|hrly|h)\.?|std\.)(?:(?![\p{L}\p{M}\d]|[-.][\p{L}\p{M}\d])|(?=이내|동안|이후|以内|以降|後))/iu;
var TIME_PREPOSITION = /(?:within|during|before|after|under|over|for|per|since|until|in|dans|pendant|avant|après|en|sur|d[’']ici|por|dentro|durante|em|até|innerhalb|binnen|nach|vor|pro|je|bis)/i;
var TIME_PHRASE_START = '(?:^|[^\\p{L}\\p{M}])' + TIME_PREPOSITION.source;
var QUALIFIED_HOUR_BEFORE = new RegExp(TIME_PHRASE_START +
    '(?:\\s+(?:de|of|the|an?|one|two|three|le|la|une?|una?|uma|der|die|dem|den|ein(?:e|er|em)?|menos|moins|less|than|under|about|approximately|next|last|prochaine?|nächste[nr]?|próxim[ao]|siguiente)){0,5}\\s+$', 'iu');
// Lowercase hr/hrs is less ambiguous than a single h. Within a time
// construction tolerate modifiers and spelled-out amounts before it.
var HR_PHRASE_BEFORE = new RegExp(TIME_PHRASE_START + '(?:\\s+[\\p{L}\\p{M}]+){0,5}\\s+$', 'iu');
var HOUR_BEFORE = /(?:^|[^\p{L}\p{M}])(?:next|last|previous|한|두|세|네|몇|次の|一)\s+$|(?:^|[^\p{L}\p{M}])(?:dans|en|sur|avant|après)\s+l[’']$/iu;
var GERMAN_HOUR_BEFORE = /\b(?:(?:innerhalb|binnen|nach|vor|pro|je|bis)\s+(?:(?:der|die|einer?)\s+)?|(?:eine[rnm]?|nächste[nr]?|letzte[nr]?)\s+)$/i;
var HOUR_AFTER = /^\s*(?:later\b|ago\b|plus tard\b|später\b|zuvor\b|despu[eé]s\b|depois\b|안에|이내|동안|이후|以内|以降|後)/iu;

function hasUnmatchedHourAbbreviation(prose) {
    var finder = new RegExp(HOUR_ABBREVIATION, 'giu');
    var match;
    while ((match = finder.exec(prose))) {
        var abbreviation = match[1];
        if (/^hrly\.?$/i.test(abbreviation)) return true;
        var start = match.index + match[0].length - abbreviation.length;
        var before = prose.slice(Math.max(0, start - 60), start);
        if (HOUR_AFTER.test(prose.slice(finder.lastIndex, finder.lastIndex + 24))) return true;
        if (/^std\.$/i.test(abbreviation)) {
            if (GERMAN_HOUR_BEFORE.test(before)) return true;
        } else {
            if (HOUR_BEFORE.test(before) || (/^hrs?\.?$/.test(abbreviation) && HR_PHRASE_BEFORE.test(before))) return true;
            if (QUALIFIED_HOUR_BEFORE.test(before) &&
                !(/^(?:H|HR)\.?$/.test(abbreviation) && /\b(?:in|en|em|dans)\s*$/i.test(before))) return true;
        }
    }
    return false;
}

function unmatchedPeriod(prose) {
    return TIME_UNIT_NOUN.test(prose) || CJK_TIME_UNIT_NOUN.test(prose) || PERIOD_HINT.test(prose) ||
        hasUnmatchedHourAbbreviation(prose);
}

module.exports = {
    signWords: signWords, unattachedSign: UNATTACHED_SIGN, suffixPeriod: suffixPeriod, unmatchedPeriod: unmatchedPeriod
};
