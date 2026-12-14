'use strict';

// Catalog time template input: "06월 29일 저녁". Other timeStr values are free-form Korean (#2612 translates them).
var timePattern = /^(\d{1,2})월\s*(\d{1,2})일\s*(새벽|아침|오전|낮|오후|저녁|밤)$/;

function shouldLocalize(trans) {
    return trans.localeInfo && trans.localeInfo.language !== 'ko';
}

function words(situation, trans) {
    var weather = situation.weather;
    var level = situation.level;
    return {
        weatherStr: weather === 0 && level === 0 && situation.weatherStr === '없음' ? trans.__('LOC_WARN_NONE') :
            weather >= 1 && weather <= 13 ? trans.__('LOC_WARN_HAZARD_' + weather) : situation.weatherStr,
        levelStr: level >= 1 && level <= 4 ? trans.__('LOC_WARN_LEVEL_' + level) : situation.levelStr
    };
}

function title(situation, trans) {
    if (situation.weather === 0 && situation.warnVar > 0) return trans.__('LOC_WARN_ACTIVE');
    if (!shouldLocalize(trans)) return situation.weatherStr + situation.levelStr;
    var labels = words(situation, trans);
    if (!labels.levelStr) return labels.weatherStr;
    return trans.__('LOC_WARN_NAME').replace(/\{(hazard|level)\}/g, function (slot, name) {
        return name === 'hazard' ? labels.weatherStr : labels.levelStr;
    });
}

function localizeSituation(situation, trans) {
    if (!shouldLocalize(trans)) return;
    situation.title = title(situation, trans);
    Object.assign(situation, words(situation, trans));
    (situation.info || []).forEach(function (item) {
        var time = timePattern.exec(item.timeStr);
        if (!time) return;
        var values = {month: time[1], day: time[2], part: trans.__('LOC_PART_OF_DAY_' + time[3])};
        item.timeStr = trans.__('LOC_WARN_TIME').replace(/\{(month|day|part)\}/g, function (slot, name) {
            return values[name];
        });
    });
}

module.exports = {title: title, localizeSituation: localizeSituation, shouldLocalize: shouldLocalize,
    timePattern: timePattern};
