/**
 * Created by aleckim on 2018. 7. 13..
 */

"use strict";

const async = require('async');
const KmaSpecialWeatherSituation = require('../models/modelKmaSpecialWeatherSituation');
const KmaSpecialWeatherZone = require('../models/modelKmaSpecialWeatherZone');
const warningText = require('../lib/i18n/kmaWarning');
const kmaWarningZones = require('../lib/kmaWarningZones');

class KmaSpecialWeatherController {
    /**
     * @param {{translationReader?: function}} [options] translationReader replaces the translation.cache reader
     *        (null disables it); by default the non-Korean request path reads lib/translation/warningTranslations.
     */
    constructor(options) {
        if (options && options.translationReader !== undefined) {
            this.translationReader = options.translationReader;
        }
    }

    /**
     * <, o, *, -, ※ 앞 \n\n, [ 앞 \n, 특보명 앞에 \n
     * Korean comment line structure. The warning translation collector (#2612) splits the same result into
     * lines, so both sides see identical segments.
     * @param strSituationList
     * @param string
     * @returns {string}
     */
    static formatKoreanComment(strSituationList, string, preserveMeasurements) {
        let result = '';
        for (let i=0;i<string.length;i++) {
            let findIt = ['<', '*', 'o', '-','※'].find(char => {
               return string[i] === char;
            });
            // The '-' in a signed value or range belongs to its line for prose validation.
            const measurementDash = preserveMeasurements && string[i] === '-' && /\d/.test(string[i + 1] || '');
            if (findIt && i !== 0 && !measurementDash) {
                result+='\n\n';
            }
            findIt = ['['].find(function(char) {
                return string[i] === char;
            });
            if (findIt) {
                result+='\n';
            }

            findIt = strSituationList.find(function (str) {
                let sub = string.substring(i, i+str.length);
                return str === sub;
            });
            if (findIt) {
                result+='\n';
            }
            result+=string[i];
        }
        return result;
    }

    /**
     * @param strSituationList
     * @param string
     * @returns {string}
     * @private
     */
    _insertLineChange(strSituationList, string, preserveMeasurements) {
        return KmaSpecialWeatherController.formatKoreanComment(strSituationList, string, preserveMeasurements);
    }

    /**
     * Korean structure shared by every language: type name (when trans is given), announcement instant and the
     * Korean comment line structure. Returns null for an expired weather flash.
     * @param specialWeatherSituation
     * @param [trans] the translation collector prepares without one
     * @private
     */
    _prepareSpecialWeatherSituation(specialWeatherSituation, trans, preserveMeasurements) {
        const names = {1: 'LOC_TYPE_SPECIAL_WEATHER', 2: 'LOC_TYPE_PRELIMINARY_SPECIAL',
            3: 'LOC_TYPE_WEATHER_INFORMATION', 4: 'LOC_TYPE_WEATHER_FLASH'};
        if (trans && names[specialWeatherSituation.type]) {
            specialWeatherSituation.name = trans.__(names[specialWeatherSituation.type]);
        }

        // announcement holds KST wall-clock time as UTC (lib/kmaWarningCollector.js).
        const stored = new Date(specialWeatherSituation.announcement).getTime();
        if (specialWeatherSituation.type === KmaSpecialWeatherSituation.TYPE_WEATHER_FLASH) {
            if (stored + 10*3600*1000 < Date.now()) { //조정 필요
                log.info('skip weather flash date='+ specialWeatherSituation.announcement);
                return null;
            }
        }

        //convert time to korea
        specialWeatherSituation.announcement = new Date(stored - 9*3600*1000);
        let strSituationList = [];
        if (Array.isArray(specialWeatherSituation.situationList)) {
            specialWeatherSituation.situationList.forEach(situation => {
                delete situation._id;
                if (Array.isArray(situation.info)) {
                    situation.info.forEach(info=> {
                        delete info._id;
                    });
                }
                if (situation.weatherStr != '없음') {
                    strSituationList.push(situation.weatherStr+situation.levelStr);
                }
            });
        }

        specialWeatherSituation.comment =
            this._insertLineChange(strSituationList, specialWeatherSituation.comment || '', preserveMeasurements);
        return specialWeatherSituation;
    }

    /**
     * Persisted prose translations first (non-Korean requests with a cache hit), then catalog words.
     * @param specialWeatherSituation prepared document
     * @param trans
     * @param translated {apply: function}|null from the translation.cache reader
     * @private
     */
    _localizeSpecialWeatherSituation(specialWeatherSituation, trans, translated) {
        if (translated) {
            translated.apply(specialWeatherSituation);
        }
        if (Array.isArray(specialWeatherSituation.situationList)) {
            specialWeatherSituation.situationList.forEach(situation => warningText.localizeSituation(situation, trans));
        }
        return specialWeatherSituation;
    }

    _parseSpecialWeatherSituation(specialWeatherSituation, trans) {
        const prepared = this._prepareSpecialWeatherSituation(specialWeatherSituation, trans);
        return prepared ? this._localizeSpecialWeatherSituation(prepared, trans, null) : null;
    }

    /**
     * Read-only translation.cache reader for non-Korean requests, or null when it cannot load.
     * @private
     */
    _translationReader() {
        if (this.translationReader !== undefined) {
            return this.translationReader;
        }
        try {
            return require('../lib/translation/warningTranslations').reader();
        }
        catch (err) {
            return null;
        }
    }

    getCurrent(trans, callback) {
        let queryList = [4,1,2,3];
        // Korean responses never read the translation cache and stay byte-identical.
        const reader = warningText.shouldLocalize(trans) ? this._translationReader() : null;
        async.map(queryList,
            (type, callback) => {
                KmaSpecialWeatherSituation
                    .find({type:type}, {_id:0, __v:0})
                    .sort({announcement: -1})
                    .limit(1)
                    .lean()
                    .exec((err, list)=> {
                        if (err) {
                            return callback(err);
                        }
                        if (list.length < 1) {
                            err = new Error('data is empty');
                            return callback(err);
                        }
                        let specialWeatherSituation;
                        try {
                            specialWeatherSituation = reader ? this._prepareSpecialWeatherSituation(list[0], trans, true) :
                                this._parseSpecialWeatherSituation(list[0], trans);
                        }
                        catch (e) {
                            return callback(e);
                        }
                        callback(null, specialWeatherSituation);
                    });
            },
            (err, results)=> {
                if (err) {
                    return callback(err);
                }
                results = results.filter(obj => {
                    return obj != null;
                });
                if (!reader) {
                    return callback(null, results);
                }
                // One bounded cache read for every segment; a miss, timeout or error keeps the Korean text.
                reader(results, trans.localeInfo.language, translated => {
                    try {
                        results.forEach(obj => this._localizeSpecialWeatherSituation(obj, trans, translated));
                    }
                    catch (e) {
                        return callback(e);
                    }
                    callback(null, results);
                }, trans.proseUnits, trans.localeInfo);
            });
    }

    /**
     *
     * @param {Object[]} specialList
     * @returns {*}
     * @private
     */
    _sort(specialList) {
        // Full comparator: Node 10's sort is not stable, so a hazard-only key could put a 주의보 before a 경보.
        return specialList.sort((a, b)=> {
            if (a.weather !== b.weather) {
                return b.weather - a.weather;
            }
            if (a.level !== b.level) {
                return b.level - a.level;
            }
            return a.locationName < b.locationName ? -1 : (a.locationName > b.locationName ? 1 : 0);
        });
    }

    /**
     * Active warnings of the town's warning zones (#2609). Zones come from the KMA zone table at
     * city/county level, so a town inside a split city or metropolitan area receives every sub-zone
     * warning of that parent.
     * @param {{first:string, second:string, third:string}} town
     * @param {string} stnName - unused since zone codes replaced the station-based text matching
     * @param callback (err, [{weather, weatherStr, level, levelStr, locationName}], zonesChecked)
     * zonesChecked is true only after a successful lookup covering at least one warning zone.
     */
    getSpecialInfo(town, stnName, callback) {
        if (town == undefined) {
            return callback(new Error('invalid town info'));
        }
        let areaCodes;
        try {
            areaCodes = kmaWarningZones.zonesForTown(town);
        }
        catch (err) {
            return callback(err);
        }
        if (areaCodes.length === 0) {
            return callback(null, [], false);
        }
        KmaSpecialWeatherZone
            .find({active: true, warnVar: {$gt: 0}, areaCode: {$in: areaCodes}}, {_id: 0, __v: 0})
            .lean()
            .exec((err, list) => {
                if (err) {
                    return callback(err);
                }
                callback(null, this._sort(kmaWarningZones.specialInfoFor(list, areaCodes)), true);
            });
    }
}

module.exports = KmaSpecialWeatherController;
