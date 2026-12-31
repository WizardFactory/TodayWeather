/**
 * Created by aleckim on 2016. 2. 19..
 * controllerTown에서 short의 time table을 0~21 에서 3~24시로 변경한 클래스임.
 */

'use strict';

var async = require('async');
var request = require('request');

var ControllerTown = require('../controllers/controllerTown');
var kmaTimeLib = require('../lib/kmaTimeLib');
var precipitation = require('../lib/kmaPrecipitation');
var observations = require('../lib/history/observations');
var UnitConverter = require('../lib/unitConverter');
var AqiConverter = require('../lib/aqi.converter');
var KecoController = require('../controllers/kecoController');
var AirkoreaHourlyForecastCtrl = require('../controllers/airkorea.hourly.forecast.controller');
var KaqHourlyForecastCtrl = require('../controllers/kaq.hourly.forecast.controller');
var KmaSpecialWeatherController = require('../controllers/kma.specialweather.controller');
var rankedSummary = require('../lib/kmaRankedSummary');
var observedWeather = require('../lib/kmaObservedWeather');
var ControllerWeatherDesc = require('./controller.weather.desc');
var AirFallback = require('../lib/AQI/airFallback');

var config = require('../config/config');

/**
 *
 * @constructor
 */
function ControllerTown24h() {
    var self = this;

    ControllerTown.call(this);

    this.checkQueryValidation = function(req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;

        /**
         *
         * temperatureUnit(C,F), windSpeedUnit(mph,km/h,m/s,bft,kr), pressureUnit(mmHg,inHg,hPa,mb),
         * distanceUnit(km,mi), precipitationUnit(mm,in), airUnit(airkorea,airkorea_who,airnow,aqicn),
         * airForecastSource(kaq, airkorea)
         */
        if(!req.hasOwnProperty('query')) {
            req.query = {};
        }

        try {

            if (req.baseUrl) {
                req.version = req.baseUrl.split('/')[1];
                if (req.version.indexOf('v') !== 0) {
                    log.warn("Fail to find version base url=",req.baseUrl);
                    delete req.version;
                }
            }

            /**
             * #1978
             * client에서 airUnit이 없으면 (null)로 전달됨
             */
            UnitConverter.getUnitList().forEach(function (value) {
                if (!req.query.hasOwnProperty(value) || req.query[value] == '(null)') {
                    req.query[value] = UnitConverter.getDefaultValue(value);
                }
            });

            if (!req.query.hasOwnProperty('airForecastSource') || req.query.airForecastSource == '(null)') {
                req.query.airForecastSource = 'airkorea';
            }

            log.info({sId:req.sessionID, reqQuery: req.query});
        }
        catch(err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
        }

        next();
        return this;
    };

    /**
     * adjust tmn, tmx and reorganize position of tmn and tmx
     * @param req
     * @param res
     * @param next
     */
    this.adjustShort = function(req, res, next) {
        var regionName = req.params.region;
        var cityName = req.params.city;
        var townName = req.params.town;

        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'adjustShort';
        meta.region = regionName;
        meta.city = cityName;
        meta.town = townName;
        log.info(meta);

        if (!req.hasOwnProperty('short')) {
            log.error("Short forecast data hasn't attached on req", meta);
            next();
            return this;
        }

        //t3h, tmx, tmn로부터 일별 taMax, taMin을 만들고 tmx, tmn을 초기화 한다.
        var daySummaryList = [];
        req.short.forEach(function (short, index) {

            //과거 short가 없는 경우 -1로 client로 넘어가는 것을 방지함. 이것은 short에 대한 merge가 완료된 후에 해야 함.
            if (short.pop == undefined || short.pop == -1) {
                short.pop = 0;
            }

            var daySummary = self._createOrGetDaySummaryList(daySummaryList, short.date);
            daySummary.taMax = daySummary.taMax === undefined ? -50:daySummary.taMax;
            daySummary.taMin = daySummary.taMin === undefined ? -50:daySummary.taMin;

            if (daySummary.taMax < short.t3h) {
                daySummary.taMax = short.t3h;
            }
            if (daySummary.taMax < short.tmx) {
                daySummary.taMax = short.tmx;
                log.verbose(index+" tmx clear");
                //clear tmx
            }

            short.tmx = -50;

            if (daySummary.taMin === -50 && short.t3h !== -50) {
                daySummary.taMin = short.t3h;
            }
            else if (daySummary.taMin > short.t3h && short.t3h !== -50) {
                daySummary.taMin = short.t3h;
            }

            if (daySummary.taMin === -50 && short.tmn !== -50) {
                daySummary.taMin = short.tmn;
            }
            else if (daySummary.taMin > short.tmn && short.tmn !== -50) {
                daySummary.taMin = short.tmn;
                short.tmn = -50;
                log.verbose(index+" tmn clear");
            }
            short.tmn = -50;
        });

        // r06/s06 are already slot totals of hourly forecasts (getShort) or labelled RSS
        // six-hour amounts. In the shortest window, a complete 3-hour rn1 total replaces
        // r06; it is precipitation in mm and never goes to s06 (#2583).
        req.short.forEach(function (short) {
            var shortestRain = precipitation.get(short, 'shortestRn1');
            if (shortestRain) {
                precipitation.assign(short, 'r06', shortestRain);
            }
            precipitation.finalize(short, 'r06');
            precipitation.finalize(short, 's06');
        });

        //client 하위 버전 지원 못함.
        req.short.forEach(function (short, index) {

            var daySum = self._createOrGetDaySummaryList(daySummaryList, short.date);
            daySum.taMax = daySum.taMax === undefined ? -50:daySum.taMax;
            daySum.taMin = daySum.taMin === undefined ? -50:daySum.taMin;
            if (daySum.taMax === -50 || daySum.taMin === -50) {
                log.warn("short date:"+short.date+" fail to get daySummary");
                return;
            }
            var tmxDiff = Math.abs(daySum.taMax - short.t3h);
            var tmnDiff = Math.abs(daySum.taMin - short.t3h);

            if (!daySum.hasOwnProperty("tmxDiff")) {
                daySum.tmxDiff = tmxDiff;
                short.tmx = daySum.taMax;
                daySum.tmxIndex = index;
            }
            else {
                if (daySum.tmxDiff === tmxDiff) {
                    if(short.time === "1500")  {
                        req.short[daySum.tmxIndex].tmx = -50;

                        daySum.tmxDiff = tmxDiff;
                        short.tmx = daySum.taMax;
                        daySum.tmxIndex = index;
                        log.verbose("put index:"+index+" tmx:"+short.tmx);
                    }
                    else if (req.short[daySum.tmxIndex].time === "1500") {
                        //skip
                    }
                    else {
                        //날짜와 무관하게 비교값들의 앞과 뒤 값 중에 큰쪽을 최대온도로 표기
                        var prvTmx;
                        var nextTmx;
                        if (daySum.tmnIndex > 0 && req.short[daySum.tmnIndex-1].t3h > req.short[daySum.tmnIndex].t3h) {
                           prvTmx = req.short[daySum.tmnIndex-1].t3h;
                        }
                        else {
                            prvTmx = req.short[daySum.tmnIndex].t3h;
                        }
                        if (index < req.short.length-1 && req.short[index+1].t3h > short.t3h)  {
                            nextTmx = req.short[index+1].t3h;
                        }
                        else {
                            nextTmx = short.t3h;
                        }
                        if (prvTmx > nextTmx) {
                           //skip
                        }
                        else {
                             //nearest from 1500
                            //late time
                            req.short[daySum.tmxIndex].tmx = -50;

                            daySum.tmxDiff = tmxDiff;
                            short.tmx = daySum.taMax;
                            daySum.tmxIndex = index;
                            log.verbose("put index:"+index+" tmx:"+short.tmx);
                        }
                    }
                }
                else if (daySum.tmxDiff > tmxDiff) {
                    req.short[daySum.tmxIndex].tmx = -50;

                    daySum.tmxDiff = tmxDiff;
                    short.tmx = daySum.taMax;
                    daySum.tmxIndex = index;
                    log.verbose("put index:"+index+" tmx:"+short.tmx);
                }
            }

            if (!daySum.hasOwnProperty("tmnDiff")) {
                daySum.tmnDiff = tmnDiff;
                short.tmn = daySum.taMin;
                daySum.tmnIndex = index;
            }
            else {
                if (daySum.tmnDiff === tmnDiff) {
                    if(short.time === "0600")  {
                        req.short[daySum.tmnIndex].tmn = -50;

                        daySum.tmnDiff = tmnDiff;
                        short.tmn = daySum.taMin;
                        daySum.tmnIndex = index;
                        log.verbose("put index:"+index+" tmn:"+short.tmn);
                    }
                    else if (req.short[daySum.tmnIndex].time === "0600") {
                        //skip
                    }
                    else {
                        //날짜와 무관하게 비교값들의 앞과 뒤 값 중에 작은 쪽을 최저온도로 표기
                        var prvTmn;
                        var nextTmn;
                        if (daySum.tmnIndex > 0 && req.short[daySum.tmnIndex-1].t3h < req.short[daySum.tmnIndex].t3h) {
                           prvTmn = req.short[daySum.tmnIndex-1].t3h;
                        }
                        else {
                            prvTmn = req.short[daySum.tmnIndex].t3h;
                        }
                        if (index < req.short.length-1 && req.short[index+1].t3h < short.t3h)  {
                            nextTmn = req.short[index+1].t3h;
                        }
                        else {
                            nextTmn = short.t3h;
                        }
                        if (prvTmn > nextTmn) {
                            req.short[daySum.tmnIndex].tmn = -50;

                            daySum.tmnDiff = tmnDiff;
                            short.tmn = daySum.taMin;
                            daySum.tmnIndex = index;
                            log.verbose("put index:"+index+" tmn:"+short.tmn);
                        }
                        else {
                            //nearest from 0600
                            //early time
                        }
                    }
                }
                else if (daySum.tmnDiff > tmnDiff) {
                    req.short[daySum.tmnIndex].tmn = -50;

                    daySum.tmnDiff = tmnDiff;
                    short.tmn = daySum.taMin;
                    daySum.tmnIndex = index;
                    log.verbose("put index:"+index+" tmn:"+short.tmn);
                }
            }
        });

        //앞의 invalid한 날씨정보를 제거
        var i = req.short.length - 1;
        for(;i>=0;i--) {
            if(req.short[i].t3h !== -50) {
                break;
            }
        }
        req.short.splice(i+1, (req.short.length-(i+1)));

        next();
        return this;
    };

    this._makeDailyPmStr = function (dustFcst) {
        var pmStr;
        var pmGrade;
        if (dustFcst == undefined) {
            return;
        }

        if (dustFcst.PM10Grade && dustFcst.PM25Grade) {
            pmStr = dustFcst.PM10Grade>=dustFcst.PM25Grade?dustFcst.PM10Str:dustFcst.PM25Str;
            pmGrade = dustFcst.PM10Grade>=dustFcst.PM25Grade?dustFcst.PM10Grade:dustFcst.PM25Grade;
        }
        else if (dustFcst.PM10Grade) {
            pmStr = dustFcst.PM10Str;
            pmGrade = dustFcst.PM10Grade;
        }
        else if (dustFcst.PM25Grade) {
            pmStr = dustFcst.PM25Str;
            pmGrade = dustFcst.PM25Grade;
        }
        return {"pmGrade": pmGrade, "pmStr": pmStr};
    };

    this.makeDailySummary = function (req, res, next) {
        var regionName = req.params.region;
        var cityName = req.params.city;
        var townName = req.params.town;

        var meta = {};
        meta.method = "makeDailySummary";
        meta.region = regionName;
        meta.city = cityName;
        meta.town = townName;
        log.info('>sID=',req.sessionID, meta);

        var todayDate = req.current.date;
        var yD = kmaTimeLib.convertStringToDate(todayDate);
        yD.setDate(yD.getDate()-1);
        var yesterdayDate = kmaTimeLib.convertDateToYYYYMMDD(yD);
        var tD = kmaTimeLib.convertStringToDate(todayDate);
        tD.setDate(tD.getDate()+1);
        var tomorrowDate = kmaTimeLib.convertDateToYYYYMMDD(tD);

        var time = parseInt(req.current.time.substr(0, 2));
        req.current.skyIcon = self._parseSkyState(req.current.sky, req.current.pty, req.current.lgt, time < 7 || time > 18);
        var current = req.current;

        var today;
        var yesterday;
        var tomorrow;

        var dailyDataLen = req.midData.dailyData.length;
        var pmObject;
        for (var i=0; i<dailyDataLen; i++) {
            var dailyData =  req.midData.dailyData[i];
            if (dailyData.date === yesterdayDate) {
                yesterday = req.midData.dailyData[i];
            }
            else if (dailyData.date === todayDate) {
                today = req.midData.dailyData[i];
                today.skyIcon = self._parseSkyState(today.sky, today.pty, 0, false);
                today.skyIconAm = self._parseSkyState(today.skyAm, today.ptyAm, 0, false);
                today.skyIconPm = self._parseSkyState(today.skyPm, today.ptyPm, 0, false);
                pmObject = self._makeDailyPmStr(today.dustForecast);
                if (pmObject) {
                    today.pmStr = pmObject.pmStr;
                    today.pmGrade = pmObject.pmGrade;
                }
            }
            else if (dailyData.date === tomorrowDate) {
                tomorrow = req.midData.dailyData[i];
                tomorrow.skyIcon = self._parseSkyState(tomorrow.sky, tomorrow.pty, 0, false);
                tomorrow.skyIconAm = self._parseSkyState(tomorrow.skyAm, tomorrow.ptyAm, 0, false);
                tomorrow.skyIconPm = self._parseSkyState(tomorrow.skyPm, tomorrow.ptyPm, 0, false);
                pmObject = self._makeDailyPmStr(tomorrow.dustForecast);
                if (pmObject) {
                    tomorrow.pmStr = pmObject.pmStr;
                    tomorrow.pmGrade = pmObject.pmGrade;
                }
            }
        }

        //update pop
        if (req.short) {
            today.pop = 0;
            var len = req.short.length;
            for (i=0; i<len; i++) {
                var w3h = req.short[i];
                if (w3h.date === today.date && w3h.time > req.current.time) {
                   if (w3h.pop > today.pop) {
                       today.pop = w3h.pop;
                   }
                }
            }
        }

        var dailyArray = [];
        var dailySummary = "";

        var location = "";
        if (townName && townName != "") {
            location += townName+" ";
        }
        else if (cityName && cityName != "") {
            location += cityName+" ";
        }
        else if (regionName && regionName != "") {
            location += regionName+" ";
        }

        var theDay;
        if (time < 18) {
            theDay = today;
            dailySummary += "오늘: ";
        }
        else {
            theDay = tomorrow;
            dailySummary += "내일: ";
        }

        if (theDay.skyIconAm && theDay.skyIconPm) {
            dailyArray.push(self._getWeatherEmoji(theDay.skyIconAm)+self._getEmoji("RightwardsArrow")+self._getWeatherEmoji(theDay.skyIconPm));
        }
        else if (theDay.skyIcon) {
            dailyArray.push(self._getWeatherEmoji(theDay.skyIcon));
        }

        if (theDay.taMin != undefined && theDay.taMax != undefined) {
            dailyArray.push(theDay.taMin+"˚/"+theDay.taMax+"˚");
        }
        if (theDay.pty && theDay.pty > 0) {
            if (theDay.pop && current.pty <= 0) {
                dailyArray.push("강수확률"+" "+theDay.pop+"%");
            }
        }
        if (theDay.pmGrade && theDay.pmGrade > 1) {
            if (theDay.pmStr) {
                dailyArray.push("미세먼지" + " " + theDay.pmStr);
            }
        }
        if (theDay.ultrvGrade && theDay.ultrvGrade >= 2) {
            dailyArray.push("자외선"+" "+theDay.ultrvStr);
        }
        if (theDay.dustForecast && theDay.dustForecast.O3Grade && theDay.dustForecast.O3Grade >= 2) {
            dailyArray.push("오존"+" "+theDay.dustForecast.O3Str);
        }

        //불쾌지수

        dailySummary += dailyArray.toString();

        var hourlyArray = [];
        var hourlySummary = "";
        hourlySummary += time+"시: ";

        if (current.skyIcon) {
            var weather = self._getWeatherEmoji(current.skyIcon);
            //if (current.weather) {
            //    weather += " "+current.weather;
            //}
            hourlyArray.push(weather);
        }
        if (current.t1h) {
            var str = current.t1h+"˚";

            //if (current.yesterday && current.yesterday.t1h !== undefined) {
            //    str += " ";
            //    var diffTemp = Math.round(current.t1h - current.yesterday.t1h);
            //
            //    str += "어제";
            //    if (diffTemp == 0) {
            //        str += "와 동일";
            //    }
            //    else {
            //        str += "보다 " + Math.abs(diffTemp);
            //        if (diffTemp < 0) {
            //            str += "˚낮음";
            //        }
            //        else if (diffTemp > 0) {
            //            str += "˚높음";
            //        }
            //    }
            //}
            hourlyArray.push(str);
        }

        if (current.arpltn && current.arpltn.khaiGrade) {
            hourlyArray.push("대기"+" "+ current.arpltn.khaiStr);
        }
        if (current.pty && current.pty > 0 && current.rn1 != undefined) {
            hourlyArray.push(current.ptyStr+" "+ current.rn1Str);
        }
        hourlySummary += hourlyArray.toString();
        //불쾌지수

        var date = current.stnDateTime?current.stnDateTime:req.currentPubDate;

        req.dailySummary = {title: location+hourlySummary, text: dailySummary, date: date, icon: current.skyIcon,
                            current: current, yesterday: yesterday, today: today, tomorrow: tomorrow};

        return next();
    };

    /**
     *
     * @param dailyList
     * @param date YYYYMMDD
     * @param time HHMM
     * @returns {boolean}
     * @private
     */
    function _isNight(dailyList, date, time) {
        var dayInfo = dailyList.find(function (data) {
            return data.date === date;
        });

        var sunrise = 700;
        var sunset = 1800;

        if (dayInfo == undefined) {
            log.error({func:"isnight", msg:"Fail to find date="+date});
        }
        else {
            if (dayInfo.hasOwnProperty('sunrise')) {
                sunrise = kmaTimeLib.convertYYYYoMMoDDoHHoMMtoHHMM(dayInfo.sunrise);
            }
            if (dayInfo.hasOwnProperty('sunset')) {
                sunset = kmaTimeLib.convertYYYYoMMoDDoHHoMMtoHHMM(dayInfo.sunset);
            }
        }

        var isNight = false;
        if (sunrise <= time && time <= sunset) {
            isNight = false;
        }
        else {
            isNight = true;
        }

        //log.verbose({date:date, time:time, sunrise:sunrise, sunset:sunset, night:isNight});

        return isNight;
    }

    this.insertSkyIcon = function (req, res, next) {
        var isNight = false;

        try {
            if(req.short){
                req.short.forEach(function (data) {
                    isNight = _isNight(req.midData.dailyData, data.date, data.time);
                    data.night = isNight;
                    data.skyIcon = self._parseSkyState(data.sky, data.pty, data.lgt, isNight);
                });
            }
            if(req.shortest){
                req.shortest.forEach(function (data) {
                    isNight = _isNight(req.midData.dailyData, data.date, data.time);
                    data.night = isNight;
                    data.skyIcon = self._parseSkyState(data.sky, data.pty, data.lgt, isNight);
                });
            }
            if(req.current){
                var data = req.current;
                var time;
                if (data.liveTime) {
                   time = data.liveTime;
                }
                else {
                    time = data.time;
                }
                isNight = _isNight(req.midData.dailyData, data.date, time);
                data.night = isNight;
                data.skyIcon = self._parseSkyState(data.sky, data.pty, data.lgt, isNight);
            }
            if(req.midData){
                req.midData.dailyData.forEach(function (data) {
                    if (data.sky) {
                        data.skyIcon = self._parseSkyState(data.sky, data.pty, data.lgt, false);
                    }
                    if (data.skyAm) {
                        data.skyAmIcon = self._parseSkyState(data.skyAm, data.ptyAm, data.lgtAm, false);
                    }
                    if (data.skyPm) {
                        data.skyPmIcon = self._parseSkyState(data.skyPm, data.ptyPm, data.lgtPm, false);
                    }
                });
            }
        }
        catch(err) {
            return next(err);
        }

        next();
        return this;
    };

    this.insertSkyIconLowCase = function (req, res, next) {
        var isNight = false;

        try {
            if(req.short){
                req.short.forEach(function (data) {
                    isNight = _isNight(req.midData.dailyData, data.date, data.time);
                    data.night = isNight;
                    data.skyIcon = self._parseSkyStateLowCase(data.sky, data.pty, data.lgt, isNight);
                });
            }
            if(req.shortest){
                req.shortest.forEach(function (data) {
                    isNight = _isNight(req.midData.dailyData, data.date, data.time);
                    data.night = isNight;
                    data.skyIcon = self._parseSkyStateLowCase(data.sky, data.pty, data.lgt, isNight);
                });
            }
            if(req.current){
                var data = req.current;
                var time;
                if (data.liveTime) {
                   time = data.liveTime;
                }
                else {
                    time = data.time;
                }
                isNight = _isNight(req.midData.dailyData, data.date, time);
                data.night = isNight;
                data.skyIcon = self._parseSkyStateLowCase(data.sky, data.pty, data.lgt, isNight);
            }
            if(req.midData){
                req.midData.dailyData.forEach(function (data) {
                    if (data.sky) {
                        data.skyIcon = self._parseSkyStateLowCase(data.sky, data.pty, data.lgt, false);
                    }
                    if (data.skyAm) {
                        data.skyAmIcon = self._parseSkyStateLowCase(data.skyAm, data.ptyAm, data.lgtAm, false);
                    }
                    if (data.skyPm) {
                        data.skyPmIcon = self._parseSkyStateLowCase(data.skyPm, data.ptyPm, data.lgtPm, false);
                    }
                });
            }
        }
        catch(err) {
            return next(err);
        }

        next();
        return this;
    };

    function _getHourlyAqiData(airInfo, date) {
       var obj;
       var pollutants = airInfo.pollutants;
       if (!pollutants.hasOwnProperty('aqi')) {
           pollutants.aqi = {};
       }
       if (!pollutants.aqi.hasOwnProperty('hourly')) {
           pollutants.aqi.hourly = [];
       }

       var hourly = pollutants.aqi.hourly;

       obj = hourly.find(function (aqiHourlyObj) {
          return aqiHourlyObj.date === date;
       });
       if (obj == undefined)  {
           obj = {date: date};
           hourly.push(obj);
       }
       return obj;
    }

    function _insertHourlyAqiData(airInfo, newData) {
       var obj = _getHourlyAqiData(airInfo, newData.date);
       if (obj.hasOwnProperty('val')) {
           if (obj.val >= newData.val) {
              return false;
           }
       }
       for (var key in newData) {
           obj[key] = newData[key];
       }
       return true;
    }

    function _lastAirObservationTime(airInfo) {
        var latestPastDate = '1970-01-01';

        if (airInfo.last && airInfo.last.dataTime) {
            latestPastDate = airInfo.last.dataTime;
        }
        else if (airInfo.pollutants) {
            for (var key in airInfo.pollutants) {
                var pollutant = airInfo.pollutants[key];
                if (pollutant.hourly && pollutant.hourly.length) {
                    var newDate = pollutant.hourly[pollutant.hourly.length-1].date;
                    if (latestPastDate < newDate) {
                        latestPastDate = newDate;
                    }
                }
            }
        }

        return latestPastDate;
    }

    this._insertForecastPollutants = function (airInfo, hourlyForecasts, source, airUnit, window) {
        var latestPastDate = _lastAirObservationTime(airInfo);
        airInfo.forecastSource = source;
        var futureRows = hourlyForecasts.filter(function (row) {
            var epoch = KecoController._parseDateTime(row.dataTime);
            return epoch > window.start && epoch <= window.end;
        });
        airInfo.forecastPubDate = futureRows[futureRows.length-1].pubDate;

        var lastEpoch = window.start;
        var endForecastEpoch = window.end;

        hourlyForecasts.forEach(function (forecast) {
            if (forecast == null) {
                return;
            }
            var forecastEpoch = KecoController._parseDateTime(forecast.dataTime);
            if (!isFinite(forecastEpoch) || forecastEpoch <= lastEpoch || forecastEpoch > endForecastEpoch) {
                return;
            }

            var forecastTime = _formatAirKstTime(forecastEpoch);
            var code = forecast.code;
            var pollutant = airInfo.pollutants[code];
            if (pollutant == undefined) {
                pollutant = airInfo.pollutants[code] = {};
            }

            //과거 데이터가 없으므로 빈껍데기 추가하고, 예보정보 추가함.
            if (pollutant.hourly == undefined) {
                var hourlyObj = {date: latestPastDate};
                pollutant.hourly = [];
                pollutant.hourly.push(hourlyObj);
            }

            var hourlyData = pollutant.hourly.find(function (hourlyObj) {
                return hourlyObj.date === forecastTime;
            });

            if (hourlyData) {
                if (hourlyData._isForecast) {
                    var altGrade = AqiConverter.value2grade(airUnit, code, forecast.val);
                    var altRow = {date: forecastTime, val: forecast.val, grade: altGrade, pubDate: forecast.pubDate};
                    if (!hourlyData._altForecasts) {
                        Object.defineProperty(hourlyData, '_altForecasts', {value: [], configurable: true});
                    }
                    hourlyData._altForecasts.push(altRow);
                }
                //skip past data
                return;
            }
            forecast.grade = AqiConverter.value2grade(airUnit, code, forecast.val);
            hourlyData = {date: forecastTime, val: forecast.val, grade: forecast.grade, pubDate: forecast.pubDate};
            Object.defineProperty(hourlyData, '_isForecast', {value: true, configurable: true});

            pollutant.hourly.push(hourlyData);

            var aqiVal = AqiConverter.value2index(airUnit, code, forecast.val);
            var aqiData = {date: forecastTime, code: code, pubDate: forecast.pubDate,
                val: aqiVal,
                grade: AqiConverter.value2grade(airUnit, 'aqi', aqiVal)};
            _insertHourlyAqiData(airInfo, aqiData);
        });


        if (source === 'kaq') {
            //make daily forecast
            var dailyArray = [];
            hourlyForecasts.forEach(function (forecast) {
                var day = forecast.dataTime.slice(0, 10);
                var dayForecast = self._createOrGetDaySummaryList(dailyArray, day);
                if (dayForecast[forecast.code] == undefined) {
                    dayForecast[forecast.code] = {};
                }
                if (dayForecast[forecast.code].hourly == undefined) {
                    dayForecast[forecast.code].hourly = [];
                }
                dayForecast[forecast.code].hourly.push(forecast.val);
            });

            //remove old data and last it does not have full time
            let strToday = latestPastDate.slice(0, 10);
            dailyArray = dailyArray.filter(obj => {
               return obj.date >= strToday;
            });
            dailyArray.pop();

            dailyArray.forEach(function (dayForecast) {
                var date = dayForecast.date;
               ['pm10', 'pm25', 'o3', 'no2', 'co', 'so2'].forEach(function (code) {

                   var forecast = dayForecast[code];
                   if (forecast == undefined) {
                       return;
                   }

                   var pollutant = airInfo.pollutants[code];
                   if (pollutant == undefined) {
                       pollutant = airInfo.pollutants[code] = {};
                   }
                   if (pollutant.daily == undefined) {
                       pollutant.daily = [];
                   }

                   var dayData = pollutant.daily.find(function (hourlyObj) {
                       return hourlyObj.date === date;
                   });
                   if (dayData == undefined) {
                       dayData = {};
                       pollutant.daily.push(dayData);
                   }

                   /**
                    * 평균이 중요한게 아니라, 각 grade를 넘어서는 경우가 몇번인가로 구분해야 한다.
                    * 최악을 12번이상 넘긴다면 최악, 최악이 1~12번이다 한때 최악
                    * 매우나쁨을 12번이상 넘긴다면 매우나쁨, 매우나쁨이 1~12번이다 한때 매우나쁨
                    */
                   dayData.date = date;
                   dayData.maxVal = self._max(forecast.hourly, -1);
                   dayData.minVal = self._min(forecast.hourly, -1);
                   dayData.val = self._average(forecast.hourly, -1, 0);
                   dayData.grade = AqiConverter.value2grade(airUnit, code, dayData.val);
                   dayData.maxGrade = AqiConverter.value2grade(airUnit, code, dayData.maxVal);
                   dayData.minGrade = AqiConverter.value2grade(airUnit, code, dayData.minVal);
                   //forecast.overUnhealthyCount = self._countOverLimit()

                   var aqiVal = AqiConverter.value2index(airUnit, code, dayData.val);
                   var aqiMinVal = AqiConverter.value2index(airUnit, code, dayData.minVal);
                   var aqiMaxVal = AqiConverter.value2index(airUnit, code, dayData.maxVal);
                   var aqiData = {date: dayData.date, code: code,
                       val: aqiVal,
                       minVal: aqiMinVal,
                       maxVal: aqiMaxVal,
                       grade: AqiConverter.value2grade(airUnit, 'aqi', aqiVal),
                       minGrade: AqiConverter.value2grade(airUnit, 'aqi', aqiMinVal),
                       maxGrade: AqiConverter.value2grade(airUnit, 'aqi', aqiMaxVal)};
                   _insertDailyAqiData(airInfo, aqiData);
               });
            });
            log.debug('_insertForecastPollutants', JSON.stringify(airInfo));
            //_insertDailyAqiData(airInfo, aqiData);
        }
    };

    function _formatAirKstTime(epoch) {
        return new Date(epoch + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
    }

    this._insertEmptyPollutantHourlyObj = function (lastDataTime) {
        var list = [];
        try {
            var epoch = KecoController._parseDateTime(lastDataTime);
            if (!isFinite(epoch)) {
                return list;
            }
            epoch -= 24 * 3600000;
            for (var i=0; i<=24; i++) {
                var hourlyObj = {date: _formatAirKstTime(epoch)};
                list.push(hourlyObj);
                epoch += 3600000;
            }
        }
        catch (err) {
            log.error(err);
        }

       return list;
    };

    /**
     *
     * @param pollutants
     * @param arpltnList
     * @param airUnit
     * @private
     */
    this._insertHourlyPollutants = function (pollutants, arpltnList, airUnit, lastDataTime) {
        arpltnList.forEach(function (arpltn) {

            arpltn = KecoController.recalculateValue(arpltn, airUnit);
            if (arpltn.dataTime.indexOf("24:00") > 0) {
                arpltn.dataTime = _formatAirKstTime(KecoController._parseDateTime(arpltn.dataTime));
            }

            ['pm25', 'pm10', 'o3', 'no2', 'co', 'so2', 'aqi'].forEach(function (propertyName) {
                if (arpltn[propertyName+"Value"] == undefined)  {
                    log.debug("Fail to find "+propertyName+"Value");
                    return;
                }

                var pollutant = pollutants[propertyName];
                if (pollutant == undefined) {
                    pollutant = pollutants[propertyName] = {};
                }
                if (!Array.isArray(pollutant.hourly)) {
                    pollutant.hourly = self._insertEmptyPollutantHourlyObj(lastDataTime);
                    //insert empty object
                }

                var hourlyData = pollutant.hourly.find(function (hourlyObj) {
                    return hourlyObj.date === arpltn.dataTime;
                });
                if (hourlyData == undefined) {
                    log.debug("Fail to find arpltn dataTime: "+arpltn.dataTime+", code: "+propertyName);
                    return;
                }
                hourlyData.val = arpltn[propertyName+"Value"];
                hourlyData.grade = arpltn[propertyName+"Grade"];
            });
        });
    };

    function _getDailyAqiData(airInfo, date) {
        var obj;
        if (!airInfo.pollutants.hasOwnProperty('aqi')) {
            airInfo.pollutants.aqi = {};
        }
        if (!airInfo.pollutants.aqi.hasOwnProperty('daily')) {
            airInfo.pollutants.aqi.daily = [];
        }

        obj = airInfo.pollutants.aqi.daily.find(function (aqiHourlyObj) {
            return aqiHourlyObj.date === date;
        });
        if (obj == undefined)  {
            obj = {date: date};
            airInfo.pollutants.aqi.daily.push(obj);
        }
        return obj;
    }

    /**
     * val(평균)우선하고, 없는 경우 maxVal사용함.
     * @param airInfo
     * @param newData
     * @returns {boolean}
     * @private
     */
    function _insertDailyAqiData(airInfo, newData) {
        var obj = _getDailyAqiData(airInfo, newData.date);
        if (obj.hasOwnProperty('val')) {
            if (obj.val >= newData.val) {
                return false;
            }
        }
        else if (obj.hasOwnProperty('maxVal')) {
            if (obj.maxVal >= newData.maxVal) {
                return false;
            }
        }
        for (var key in newData) {
            obj[key] = newData[key];
        }
        return true;
    }

    this._insertDailyPollutants = function (airInfo, dailyList, airUnit) {
        var pollutants = airInfo.pollutants;

        dailyList.forEach(function (dayObj) {
            if ( !dayObj.hasOwnProperty('dustForecast') ) {
                return;
            }
            ['pm25', 'pm10', 'o3'].forEach(function (propertyName) {
                if (dayObj.dustForecast[propertyName.toUpperCase()+"Grade"] == undefined) {
                    return;
                }

                var pollutant = pollutants[propertyName];
                if (pollutant == undefined) {
                    pollutant = pollutants[propertyName] = {};
                }
                if (!Array.isArray(pollutant.daily)) {
                    pollutant.daily = [];
                }

                var dailyData = pollutant.daily.find(function (obj) {
                    var date = kmaTimeLib.convertYYYYMMDDtoYYYY_MM_DD(dayObj.date);
                    return obj.date === date;
                });

                if (dailyData == undefined) {
                    dailyData = {date: kmaTimeLib.convertYYYYMMDDtoYYYY_MM_DD(dayObj.date)};
                }
                var grade = dayObj.dustForecast[propertyName.toUpperCase()+"Grade"]+1;
                dailyData.minVal = AqiConverter.grade2minMaxValue('airkorea', propertyName, grade).min;
                dailyData.maxVal = AqiConverter.grade2minMaxValue('airkorea', propertyName, grade).max;
                dailyData.val = Math.round((dailyData.maxVal+dailyData.minVal)/2);
                dailyData.minGrade = AqiConverter.value2grade(airUnit, propertyName, dailyData.minVal);
                dailyData.maxGrade = AqiConverter.value2grade(airUnit, propertyName, dailyData.maxVal);
                dailyData.grade = AqiConverter.value2grade(airUnit, propertyName, dailyData.val);
                pollutant.daily.push(dailyData);

                var aqiMinVal = AqiConverter.value2index(airUnit, propertyName, dailyData.minVal);
                var aqiMaxVal = AqiConverter.value2index(airUnit, propertyName, dailyData.maxVal);
                var aqiVal = Math.round((aqiMinVal+aqiMaxVal)/2);
                var aqiData = {date: dailyData.date, code: propertyName, val: aqiVal,
                            minVal: aqiMinVal,
                            maxVal: aqiMaxVal,
                            grade: AqiConverter.value2grade(airUnit, 'aqi', aqiVal),
                            minGrade: AqiConverter.value2grade(airUnit, 'aqi', aqiMinVal),
                            maxGrade: AqiConverter.value2grade(airUnit, 'aqi', aqiMaxVal)};
                _insertDailyAqiData(airInfo, aqiData);
            });
        });
    };

    this._getAirInfo = function (req) {
        if (req.airInfo == undefined) {
            req.airInfo = {source: "airkorea"};
        }
        return req.airInfo;
    };

    // History is display-only: it must never participate in current selection/freshness.
    function _restoreAirHistory(airInfo, rows, airUnit) {
        if (!airInfo || airInfo.source === 'airkorea' || !Array.isArray(rows)) {
            return;
        }
        var currentEpoch = KecoController._parseDateTime(airInfo.last.dataTime);
        var currentHour = Math.floor(currentEpoch / 3600000) * 3600000;
        var station = rows.find(function (row) {
            return row && (!row.source || row.source === 'airkorea') &&
                typeof row.stationName === 'string' && row.stationName.trim();
        });
        if (!station || !isFinite(currentHour)) {
            return;
        }
        var codes = ['pm10', 'pm25', 'o3', 'no2', 'co', 'so2'];
        var hours = {};
        rows.filter(function (row) {
            if (!row || row.stationName !== station.stationName || (row.source && row.source !== 'airkorea')) {
                return false;
            }
            var epoch = KecoController._parseDateTime(row.dataTime);
            return isFinite(epoch) && epoch % 3600000 === 0 && epoch <= Date.now() &&
                epoch >= currentHour - 24 * 3600000 && epoch < currentHour;
        }).slice().sort(function (a, b) {
            return KecoController._parseDateTime(b.dataTime) - KecoController._parseDateTime(a.dataTime);
        }).forEach(function (row) {
            var epoch = KecoController._parseDateTime(row.dataTime);
            var hour = Math.floor(epoch / 3600000) * 3600000;
            var data = hours[hour] || (hours[hour] = {stationName: station.stationName, source: 'airkorea', dataTime: _formatAirKstTime(hour)});
            codes.forEach(function (code) {
                var value = row[code + 'Value'];
                if (data[code + 'Value'] === undefined && typeof value === 'number' && isFinite(value) && value >= 0) {
                    data[code + 'Value'] = value;
                }
            });
        });
        Object.keys(hours).forEach(function (hour) {
            // Recalculate a new object; neither stored rows nor provider current are mutated.
            var data = KecoController.recalculateValue(hours[hour], airUnit);
            codes.concat(['aqi']).forEach(function (code) {
                var value = data[code + 'Value'];
                if (typeof value !== 'number' || !isFinite(value) || value < 0) {
                    return;
                }
                var pollutant = airInfo.pollutants[code] || (airInfo.pollutants[code] = {});
                var hourly = pollutant.hourly || self._insertEmptyPollutantHourlyObj(airInfo.last.dataTime);
                // Provider clocks can contain minutes; replace the past placeholder in this hour.
                pollutant.hourly = hourly.filter(function (slot) {
                    return Math.floor(KecoController._parseDateTime(slot.date) / 3600000) * 3600000 !== Number(hour);
                });
                pollutant.hourly.push({date: data.dataTime, val: value, grade: data[code + 'Grade'],
                    source: 'airkorea', stationName: data.stationName});
                pollutant.hourly.sort(function (a, b) { return a.date.localeCompare(b.date); });
            });
        });
    }

    function _currentStationRows(rows, now) {
        if (!Array.isArray(rows)) {
            return [];
        }
        // Rows are newest first; apply the age limit once to the station's first valid row.
        var selected = rows.filter(function (row) {
            return row && ((row.source && row.source !== 'airkorea') ||
                isFinite(KecoController._parseDateTime(row.dataTime)));
        });
        var first = selected[0];
        return first && ((first.source && first.source !== 'airkorea') ||
            KecoController._checkDateTime(first, now)) ? selected : [];
    }

    this.makeAirInfo = function (req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'makeAirInfo';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        try {
            var airInfo;
            var airUnit = req.query.airUnit || 'airkorea';
            var arpltnList = _currentStationRows(req.arpltnList, new Date());
            if(arpltnList.length > 0) {
                if (airInfo == undefined) {
                    airInfo = self._getAirInfo(req);
                }
                airInfo.last = arpltnList[0];
                airInfo.source = airInfo.last.source || 'airkorea';
                airInfo.pollutants = {};
                self._insertHourlyPollutants(airInfo.pollutants, arpltnList, airUnit, airInfo.last.dataTime);
                _restoreAirHistory(airInfo, req.airHistoryList, airUnit);
            }
            if ( req.midData && Array.isArray(req.midData.dailyData) ) {
                var dailyList = req.midData.dailyData.filter(function (value) {
                    return value.hasOwnProperty('dustForecast');
                });

                if (dailyList && dailyList.length > 0) {
                    if (airInfo == undefined) {
                        airInfo = self._getAirInfo(req);
                    }
                    airInfo.pollutants = airInfo.pollutants || {};
                    self._insertDailyPollutants(airInfo, dailyList, airUnit);
                }
            }
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
        }
        next();
        return this;
    };

    function _hasAirValue(arpltn) {
        if (!arpltn) {
            return false;
        }
        return ['pm10', 'pm25', 'o3', 'no2', 'co', 'so2', 'khai'].some(function (name) {
            var value = arpltn[name+'Value'];
            return typeof value === 'number' && isFinite(value) && value !== -1;
        });
    }

    /**
     * When no nearby AirKorea station has a current observation, ask the air provider chain
     * (#2622 WAQI, #2628 Google/OpenWeather/Visual Crossing/WAQI). The observation replaces the
     * (stale) AirKorea station lists for current assembly; retain history for past chart slots.
     */
    this.getAirFallback = function (req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'getAirFallback';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;

        var called = false;
        function done() {
            if (!called) {
                called = true;
                next();
            }
        }

        try {
            if (req.airSelection || !req.current || _hasAirValue(req.current.arpltn)) {
                return done();
            }
            var gCoord = req.gCoord || req.airGCoord;
            if (!gCoord) {
                log.info('skip air fallback: no coordinate', meta);
                return done();
            }
            AirFallback.getArpltn(gCoord, new Date(), function (err, arpltn, reason) {
                try {
                    if (err) {
                        err.message += ' ' + JSON.stringify(meta);
                        log.error(err);
                    }
                    else if (arpltn) {
                        req.airHistoryList = req.arpltnList || (req.arpltnStnList && req.arpltnStnList[0]);
                        req.current.arpltn = arpltn;
                        req.arpltnList = [arpltn];
                        req.arpltnStnList = [[arpltn]];
                    }
                    else {
                        log.info('no air fallback reason=' + reason, meta);
                    }
                }
                catch (e) {
                    e.message += ' ' + JSON.stringify(meta);
                    log.error(e);
                }
                done();
            });
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
            done();
        }
        return this;
    };

    /**
     * make 3 objects
     * @param req
     * @param res
     * @param next
     * @returns {ControllerTown24h}
     */
    this.makeAirInfoList = function (req, res, next) {
        if (req.airSelection) {
            next();
            return this;
        }
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'makeAirInfoList';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        try {
            var airUnit = req.query.airUnit || 'airkorea';
            if(req.arpltnStnList) {
                var airInfoList = [];
                var now = new Date();
                for (var i=0; i<req.arpltnStnList.length; i++) {
                    var arpltnList = _currentStationRows(req.arpltnStnList[i], now);
                    if (arpltnList.length === 0) {
                        continue;
                    }
                    var airInfo = {source: arpltnList[0] && arpltnList[0].source ? arpltnList[0].source : 'airkorea'};
                    airInfo.last = arpltnList[0];
                    airInfo.pollutants = {};
                    self._insertHourlyPollutants(airInfo.pollutants, arpltnList, airUnit, airInfo.last.dataTime);
                    _restoreAirHistory(airInfo, req.airHistoryList, airUnit);

                    /**
                     * airkorea의 경우 예보가 측정소별이 아니라 시/도 단위이므로,
                     * 첫번째 측정소를 제외하고는 거리가 너무 멀 경우 예보가 측정소 위치랑 맞지 않을 수 있음
                     */
                    if ( req.midData && Array.isArray(req.midData.dailyData) ) {
                        var dailyList = req.midData.dailyData.filter(function (value) {
                            return value.hasOwnProperty('dustForecast');
                        });

                        if (dailyList && dailyList.length > 0) {
                            airInfo.pollutants = airInfo.pollutants || {};
                            self._insertDailyPollutants(airInfo, dailyList, airUnit);
                        }
                    }
                    airInfoList.push(airInfo);
                }
                if (airInfoList.length > 0) {
                    req.airInfoList = airInfoList;
                }
                else {
                    log.error('fail to make air info list', meta);
                }
            }
            else {
                log.error('arpltnList is undefined', meta);
            }
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
        }
        next();
        return this;
    };

    this._getAirForecast = function(airInfo, forecastSource, airUnit, callback, nearbyStationName) {
        // Only AirKorea observations identify an AirKorea station. Other providers use
        // the independently retained nearby metadata, never their own location name.
        if (!airInfo || !airInfo.last || !airInfo.pollutants) {
            return callback(null, airInfo);
        }
        var isAirkorea = !airInfo.source || airInfo.source === 'airkorea';
        var stnName = isAirkorea ? airInfo.last.stationName : nearbyStationName;
        if (typeof stnName !== 'string' || !stnName.trim()) {
            return callback(null, airInfo);
        }
        forecastSource = forecastSource || 'airkorea';
        if (forecastSource !== 'kaq' && forecastSource !== 'airkorea') {
            return callback(new Error('Unknown air forecast source=' + forecastSource));
        }
        var now = Date.now();
        var lastEpoch = KecoController._parseDateTime(_lastAirObservationTime(airInfo));
        if (!isFinite(lastEpoch)) {
            return callback(null, airInfo);
        }
        var window = {
            start: Math.max(now, lastEpoch),
            end: (isAirkorea ? lastEpoch : Math.floor(now / 3600000) * 3600000) + 24 * 3600000
        };
        function insertIfAvailable(results, source) {
            // Keep valid history for existing KAQ daily summaries; insertion and
            // availability share the same future window for hourly rows.
            var rows = (Array.isArray(results) ? results : []).filter(function (row) {
                return row && ['pm10', 'pm25', 'o3', 'no2', 'co', 'so2'].indexOf(row.code) >= 0 &&
                    typeof row.val === 'number' && isFinite(row.val) && row.val >= 0 &&
                    isFinite(KecoController._parseDateTime(row.dataTime));
            }).map(function (row) {
                return Object.assign({}, row, {dataTime: _formatAirKstTime(KecoController._parseDateTime(row.dataTime))});
            });
            var available = rows.some(function (row) {
                var epoch = KecoController._parseDateTime(row.dataTime);
                return epoch > window.start && epoch <= window.end;
            });
            if (available) {
                self._insertForecastPollutants(airInfo, rows, source, airUnit, window);
                airInfo.forecastStationName = stnName;
            }
            return available;
        }
        function readAirkorea() {
            new AirkoreaHourlyForecastCtrl().getForecast(stnName, function (err, results) {
                if (err) {
                    err.message += ' stnName:' + stnName;
                    return callback(err);
                }
                try {
                    insertIfAvailable(results, 'airkorea');
                }
                catch (error) {
                    return callback(error);
                }
                callback(null, airInfo);
            });
        }
        if (forecastSource === 'airkorea') {
            return readAirkorea();
        }
        new KaqHourlyForecastCtrl().getForecast(stnName, function (err, results) {
            try {
                if (!err && insertIfAvailable(results, 'kaq')) {
                    return callback(null, airInfo);
                }
                if (err) {
                    log.warn('KAQ forecast unavailable stnName:' + stnName, err);
                }
                readAirkorea();
            }
            catch (error) {
                callback(error);
            }
        });
    };

    this.AirForecast = function (req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'AirForecast';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        var forecastSource = req.query.airForecastSource;
        var airInfo = self._getAirInfo(req);

        self._getAirForecast(airInfo, forecastSource, req.query.airUnit, function (err) {
            if (err) {
                err.message += ' ' + JSON.stringify(meta);
                log.error(err);
            }
            next();
        }, req.airForecastStationName);
    };

    this.AirForecastList = function (req, res, next) {
        if (req.airSelection) {
            return next();
        }
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'AirForecastList';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        var forecastSource = req.query.airForecastSource;
        var airUnit = req.query.airUnit;
        async.map(req.airInfoList,
            function (airInfo, callback) {
               self._getAirForecast(airInfo, forecastSource, airUnit, callback, req.airForecastStationName)
            },
            function (err) {
                if (err) {
                    err.message += ' ' + JSON.stringify(meta);
                    log.error(err);
                }
                next();
            });
    };

    this.sendDailySummaryResult = function (req, res) {
        var meta = {};

        var result = {};
        var regionName = req.params.region;
        var cityName = req.params.city;
        var townName = req.params.town;

        meta.method = '/:region/:city/:town';
        meta.region = regionName;
        meta.city = cityName;
        meta.town = townName;
        log.info('## - ' + decodeURI(req.originalUrl) + ' sID=' + req.sessionID);

        result.regionName = regionName;
        result.cityName = cityName;
        result.townName = townName;
        result.dailySummary = req.dailySummary;
        res.json(result);

        return this;
    };

    this.setYesterday = function (req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'setYesterday';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        try {
            if (!req.current || !req.currentList)  {
                log.warn("Fail to find current weather or current list", meta);
                next();
                return this;
            }

            req.current.yesterday = observations.yesterday(req.current, req.currentList);
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
        }
        next();
        return this;
    };

    /**
     * WHO 경계 기준 PM2.5 25㎍/㎥, PM10 50㎍/㎥, O₃ 100㎍/㎥, SO₂ 20㎍/㎥, CO 25ppm, NO₂ 0.10
     * @param current
     * @param units
     * @param res
     */
    this.makeSummaryAir = function(current, units, res) {
        var str = "";
        var item;
        var itemList = [];
        var ts = res || global;
        var airInfo = current.arpltn;
        //대기 관측값이 없으면 current의 날씨/생활지수 grade(wsdGrade 등)를 대기 등급으로 쓰지 않음
        if (!airInfo) {
            log.debug("airInfo is empty!");
            return "";
        }
        airInfo.aqiValue = airInfo.khaiValue || airInfo.aqiValue;
        airInfo.aqiGrade = airInfo.khaiGrade || airInfo.aqiGrade;
        airInfo.aqiStr = airInfo.khaiStr || airInfo.aqiStr;

        //find over moderate pollutants
        var maxGrade = 0;
        for (var key in airInfo) {
            if (key.indexOf('Grade') >= 0) {
                if (key.indexOf('Grade24') >= 0) {
                    continue;
                }
                if (airInfo[key] > maxGrade) {
                    maxGrade = airInfo[key];
                }
            }
        }
        if (maxGrade <= 0) {
           log.warn("airInfo is invalid! ", {airInfo: airInfo});
           return "";
        }
        else if (maxGrade === 1) {
            //대기상태가 좋아요
            return ts.__('LOC_AIR_QUALITY_IS_GOOD');
        }
        else if (maxGrade === 2) {
            //대기상태는 보통입니다
            return ts.__('LOC_AIR_QUALITY_IS_MODERATE');
        }
        //grade가 3(민감군주의or나쁨)이상인 경우 오염물질 표시

        var locStr;
        if (airInfo.pm25Value) {
            locStr = ts.__('LOC_PM25');
            str = locStr + " " + airInfo.pm25Value + " " + airInfo.pm25Str;
            item = {str: str, grade: airInfo.pm25Index};
            itemList.push(item);
        }
        if (airInfo.pm10Value) {
            locStr = ts.__('LOC_PM10');
            str = locStr + " " + airInfo.pm10Value + " " + airInfo.pm10Str;
            item = {str: str, grade: airInfo.pm10Index};
            itemList.push(item);
        }
        if (airInfo.o3Value) {
            locStr = ts.__('LOC_O3');
            str = locStr + " " + airInfo.o3Value + " " + airInfo.o3Str;
            item = {str: str, grade: airInfo.o3Index};
            itemList.push(item);
        }
        if (airInfo.no2Grade) {
            locStr = ts.__('LOC_NO2');
            str = locStr + " " + airInfo.no2Value + " " + airInfo.no2Str;
            item = {str: str, grade: airInfo.no2Index};
            itemList.push(item);
        }
        if (airInfo.so2Grade) {
            locStr = ts.__('LOC_SO2');
            str = locStr + " " + airInfo.so2Value + " " + airInfo.so2Str;
            item = {str: str, grade: airInfo.so2Index};
            itemList.push(item);
        }
        if (airInfo.coGrade) {
            locStr = ts.__('LOC_CO');
            str = locStr + " " + airInfo.coValue + " " + airInfo.coStr;
            item = {str: str, grade: airInfo.coIndex};
            itemList.push(item);
        }

        itemList.sort(function (a, b) {
            if(a.grade > b.grade){
                return -1;
            }
            if(a.grade < b.grade){
                return 1;
            }
            return 0;
        });

        log.info(JSON.stringify(itemList));

        if (itemList.length === 0) {
            log.warn("Fail to make air summary");
            return "";
        }
        else {
            return itemList[0].str;
        }
    };

    /**
     * @param codedOnly take the phenomenon and the warning from reviewed weather codes, not from their text (#3534)
     */
    this.makeSummaryWeather = function(current, yesterday, units, res, codedOnly) {
        var str = "";
        var item;
        var itemList = [];
        var diffTemp;
        var tmpGrade;
        var ts = res;
        var terms = codedOnly && require('../lib/air/weatherTerms');
        var weatherText = terms ? terms.phenomenon(current.weatherType, ts) : self._hasWeatherText(current) && current.weather;
        var warning;

        /**
         * diff temp와 weather가 2.5로 특별한 날씨가 정보가 없으면 온도차와 날씨를 표시
         */
        if (observations.canCompare(current, yesterday)) {
            var obj = self._diffTodayYesterday(current, yesterday, ts);
            if (obj.grade <= 2) {
                obj.grade = 2.5;
            }
            item = {str: obj.str, grade: obj.grade};
            itemList.push(item);
        }

        if (weatherText) {
            tmpGrade = 2.5;
            if (current.weatherType > 3) {
                tmpGrade = 3;
            }
            item = {str: weatherText, grade: tmpGrade};
            itemList.push(item);
        }

        if (terms) {
            warning = terms.warning(current.specialInfo);
            if (warning) {
                itemList.push({str: warning.text, grade: warning.weather+5});
            }
        }
        else if (current.hasOwnProperty('specialInfo')) {
            var obj = current.specialInfo[0];
            item = {str: obj.weatherStr+obj.levelStr, grade: obj.weather+5};
            itemList.push(item);
        }

        if (current.rn1 && current.pty) {
            switch (current.pty) {
                case 1:
                    current.ptyStr = ts.__('LOC_RAINFALL');
                    break;
                case 2:
                    current.ptyStr = ts.__('LOC_PRECIPITATION');
                    break;
                case 3:
                    current.ptyStr = ts.__('LOC_SNOWFALL');
                    break;
                default :
                    current.ptyStr = "";
            }

            current.rn1Str = current.rn1 + units.precipitationUnit;
            item = {str: current.ptyStr + " " + current.rn1Str, grade: current.rn1+3};
            itemList.push(item);
        }

        if (current.dsplsGrade && current.dsplsGrade && current.t1h >= 20) {
            tmpGrade = current.dsplsGrade;
            str = ts.__('LOC_DISCOMFORT_INDEX') + " " + current.dsplsStr;
            item = {str:str, grade: tmpGrade};
            itemList.push(item);
        }

        if (current.sensorytem && current.sensorytem !== current.t1h) {
            diffTemp = Math.round(current.sensorytem - current.t1h);
            str = ts.__('LOC_FEELS_LIKE') + ' ' + current.sensorytem +"˚";
            item = {str : str, grade: Math.abs(diffTemp)};
            itemList.push(item);
        }

        if (current.ultrv && current.time <= 15) {
            tmpGrade = current.ultrvGrade;
            if (current.time >= 11) {
                tmpGrade++;
            }
            str = ts.__('LOC_UV') +' '+current.ultrvStr;
            item = {str:str, grade: tmpGrade};
            itemList.push(item);
        }

        if (current.wsdGrade && current.wsdStr) {
            //약함(1)을 보통으로 보고 보정 1함.
            item = {str: current.wsdStr, grade: current.wsdGrade+1};
            itemList.push(item);
        }

        // if (current.fsnGrade && current.fsnStr) {
        //     //주의(1)를 보통으로 보고 보정 1함.
        //     str = ts.__('LOC_FOOD_POISONING') + ' ' + current.fsnStr;
        //     item = {str: str, grade: current.fsnGrade+1};
        //     itemList.push(item);
        // }

        //감기

        itemList.sort(function (a, b) {
            if(a.grade > b.grade){
                return -1;
            }
            if(a.grade < b.grade){
                return 1;
            }
            return 0;
        });

        log.info(JSON.stringify(itemList));

        if (itemList.length === 0) {
            log.error("Fail to make weather summary");
            return "";
        }
        else if(itemList.length > 1) {
            return itemList[0].str+", "+itemList[1].str;
        }
        else {
            return itemList[0].str;
        }
    };

    /**
     * getSummary -> setYesterday + getSummaryAfterUnitConverter
     * @param req
     * @param res
     * @param next
     * @returns {ControllerTown24h}
     */
    this.getSummaryAfterUnitConverter = function(req, res, next){
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'getSummaryAfterUnitConverter';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        var current = req.current;
        if (current) delete current.summaryForDate;
        rankedSummary.clear(current);
        try {
            if (!current || !req.currentList)  {
                log.warn("Fail to find current weather or current list", meta);
                next();
                return this;
            }

            if (req.kmaRankedObservation && current.pty > 0) {
                var observed = observedWeather.resolve(req.kmaRankedObservation, Date.now());
                if (observed && observed.pty === 0) {
                    current.pty = 0;
                    delete current.ptyStr;
                    var rn1Total = precipitation.get(current, 'rn1');
                    if (!(rn1Total && rn1Total.amount > 0)) {
                        delete current.rn1Str;
                    }
                    if (Number.isInteger(observed.sky) && observed.sky >= 1 && observed.sky <= 4) {
                        current.sky = observed.sky;
                    }
                    var drySky = Number.isInteger(current.sky) && current.sky >= 1 && current.sky <= 4 ? current.sky : 4;
                    var dryWeather = observed.weather && Number.isInteger(observed.weather.type) &&
                        observed.weather.type >= 0 ? observed.weather : null;
                    if (dryWeather && (dryWeather.type === 55 || dryWeather.type === 56)) {
                        current.lgt = 1;
                    } else if (dryWeather && dryWeather.type === 57) {
                        current.lgt = 0;
                    } else if (!(current.dongnae && current.dongnae.lgt === 1)) {
                        current.lgt = current.dongnae && current.dongnae.lgt >= 0 ? current.dongnae.lgt : 0;
                    }
                    if (dryWeather) {
                        current.weatherType = dryWeather.type;
                        current.weather = (typeof res.getLocale === 'function' && res.getLocale() === 'ko' && dryWeather.text) ||
                            ControllerWeatherDesc.getWeatherStr(dryWeather.type, res);
                    } else {
                        current.weatherType = drySky - 1;
                        current.weather = ControllerWeatherDesc.getWeatherStr(current.weatherType, res);
                    }
                    current.skyIcon = self._parseSkyStateLowCase(drySky, 0, current.lgt, Boolean(current.night));
                }
            }

            if (req.airSelection) {
                // the only summary of an explicit air selection (#3534); airSelection.respond adds it
                req.weatherSummary = self.makeSummaryWeather(current, current.yesterday, req.query, res, true);
                next();
                return this;
            }
            current.summaryWeather = self.makeSummaryWeather(current, current.yesterday, req.query, res);
            current.summaryAir = self.makeSummaryAir(current, req.query, res);
            //앱 공유 문구가 hasOwnProperty('summaryAir')로 검사하므로 빈 값은 보내지 않음
            if (!current.summaryAir) {
                delete current.summaryAir;
            }
            current.summary = self.makeSummary(current, current.yesterday, req.query, res);
            if (req.version === 'v000903' && req.gCoord && (!req.params.loc || req.kmaGeocodeCountry === 'KR') &&
                current.summary) {
                req.kmaSummaryDate = require('../lib/history/policy').key(Date.now(), true)
                    .replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
            }
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
            req.current.summary = '';
        }
        if (req.kmaRankedSummaryInput) {
            var now = Date.now();
            var term;
            try {
                term = rankedSummary.termForDate(req.kmaRankedSummaryInput, now);
            } catch (err) {
                log.warn('Korean solar-term lookup unavailable', err.message);
            }
            try {
                Object.assign(current, rankedSummary.select(req.kmaRankedSummaryInput, current.arpltn, req.query, term, now, res));
            } catch (err) {
                log.warn('Korean ranked summary unavailable', err.message);
            }
        }
        next();
        return this;
    };

    this.makeResult = function (req, res, next) {
        var meta = {};

        var result;
        var regionName = req.params.region;
        var cityName = req.params.city;
        var townName = req.params.town;

        meta.sID = req.sessionID;
        meta.method = 'makeResult';
        meta.region = regionName;
        meta.city = cityName;
        meta.town = townName;

        try {
            if (req.result == undefined) {
                req.result = {};
            }
            result = req.result;
            if (req.historyStatus) { result.historyStatus = req.historyStatus; }
            result.regionName = regionName;
            result.cityName = cityName;
            result.townName = townName;

            if(req.shortPubDate) {
                result.shortPubDate = req.shortPubDate;
            }
            if(req.shortRssPubDate) {
                result.shortRssPubDate = req.shortRssPubDate;
            }
            if(req.short) {
                if (req.short == undefined || req.short.length == undefined || req.short.length < 33) {
                    log.error("short is invalid", meta);
                }
                result.short = require('../lib/history/policy').hourlyResponse(req.short);
            }
            if (req.shortestPubDate) {
                result.shortestPubDate = req.shortestPubDate;
            }
            if(req.shortest) {
                result.shortest = req.shortest.filter(function (shortest) {
                    return shortest.pubDate === result.shortestPubDate;
                });
            }
            if(req.currentPubDate) {
                result.currentPubDate = req.currentPubDate;
            }
            if(req.current) {
                if (req.current == undefined || req.current.t1h == undefined || req.current.yesterday == undefined) {
                    log.error("current is invalid", meta);
                }
                result.current = req.current;
            }
            if(req.midData) {
                if (req.midData.dailyData == undefined || req.midData.dailyData.length == undefined
                    || req.midData.dailyData.length < 17) {
                    log.error("daily data is invalid", meta, 'Detailed Info : ', JSON.stringify(req.midData));
                }

                //#2013 check date
                var daily = req.midData.dailyData;
                for (var i=0; i<daily.length-1; i++) {
                    if (daily[i].date === daily[i+1].date) {
                        var resInfo = {index: i, date: daily[i].date, regionName: regionName, cityName: cityName, townName: townName};
                        log.error('Same date in dailyData', JSON.stringify(resInfo), meta);
                    }

                    if (daily[i].dayOfWeek != undefined && daily[i].dayOfWeek === daily[i+1].dayOfWeek) {
                        resInfo = {index: i, date: daily[i].date, regionName: regionName, cityName: cityName, townName: townName};
                        log.error('Same day of week in dailyData', JSON.stringify(resInfo), meta);
                    }
                }

                result.midData = req.midData;
            }
            if (req.dailySummary) {
                result.dailySummary = req.dailySummary;
            }
            if (req.airInfoList) {
                result.airInfoList = req.airInfoList;
            }
            else if (req.airInfo) {
                result.airInfo = req.airInfo;
            }
            result.source = "KMA";

            var units ={};
            UnitConverter.getUnitList().forEach(function (value) {
                units[value] = req.query[value] || UnitConverter.getDefaultValue(value);
            });
            result.units = units;

            if (req.gCoord && req.version >= 'v000901') {
                result.location = {lat: parseFloat(req.gCoord.lat.toFixed(3)), long: parseFloat(req.gCoord.lon.toFixed(3))};
            }
        }
        catch(err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
            next(err);
            return this;
        }

        next();
        return this;
    };

    this.sendResult = function (req, res) {
        log.info('## - ' + decodeURI(req.originalUrl) + ' sID=' + req.sessionID);
        var regions = require('../lib/kmaForecastRegions');
        var office = req.result && req.result.source === 'KMA' && regions.forProvince(req.result.regionName);
        var narrative = require('../lib/kmaForecastNarrativeResponse');
        function send() {
            if (req.version === 'v000903') {
                // Direct domestic requests negotiate locale through i18n (including its cookie).
                if (res.vary) { res.vary('Accept-Language'); res.vary('Cookie'); }
            }
            if (req.airSelection) {
                return res.json(require('../lib/air/airSelection').respond(req, req.result));
            }
            if (req.version === 'v000903') {
                var date = req.kmaSummaryDate;
                var now = Date.now();
                var ttl = rankedSummary.remainingSeconds(req.result && req.result.current, now);
                if (date) {
                    var legacy = require('../lib/solarTerms/summaryCache').remainingSeconds(date, now);
                    ttl = ttl === undefined ? legacy : Math.min(ttl, legacy);
                }
                if (ttl !== undefined) {
                    narrative.capCache(res, ttl, true);
                }
            }
            res.json(req.result);
        }
        if (req.airSelection) {
            // KMA prose has no weather-only guarantee, so an explicit answer does not even read it (#3534).
            return send();
        }
        narrative.attach(req.result, office && office.stationId, res, send);
    };

    this._convertAirInfo = function (airInfo, airUnit, currentDate) {
        if (airInfo.hasOwnProperty('last')) {
            KecoController.recalculateValue(airInfo.last, airUnit);
        }
        if (airInfo.hasOwnProperty('pollutants')) {
            var pollutants = airInfo.pollutants;
            for (var pollutantName in pollutants) {
                if (pollutants[pollutantName].hasOwnProperty('daily')) {
                    pollutants[pollutantName].daily.forEach(function (value) {
                        value.fromToday = kmaTimeLib.getDiffDays(value.date, currentDate);
                        value.dayOfWeek = (new Date(value.date)).getDay();
                    });
                }
            }
        }
    };

    this.convertUnits = function (req, res, next) {
        var meta = {};
        meta.sID = req.sessionID;
        meta.method = 'convertUnits';
        meta.region = req.params.region;
        meta.city = req.params.city;
        meta.town = req.params.town;
        log.info(meta);

        try {
            if (!req.airSelection) {
                req.kmaRankedSummaryInput = rankedSummary.capture(req, res);
            }
        } catch (err) {
            log.warn('Korean ranked summary inputs unavailable', err.message);
        }
        try {
            var current = req.current;
            var currentDate;
            if (current.hasOwnProperty('stnDateTime')) {
                current.dateObj = kmaTimeLib.convertYYYYoMMoDDoHHoMMtoYYYYoMMoDD_HHoMM(current.stnDateTime);
            }
            else {
                current.dateObj = kmaTimeLib.convertYYYYMMDDHHMMtoYYYYoMMoDD_HHoMM(current.date+current.time);
            }
            currentDate = current.dateObj;
            current.time = parseInt(current.time.slice(0, -2));
            self._convertWeatherData(current, req.query);
            if (current.yesterday) {
                self._convertWeatherData(current.yesterday, req.query);
                if (typeof current.yesterday.time === 'string') {
                    current.yesterday.time = parseInt(current.yesterday.time.slice(0, -2));
                }
            }

            req.shortest.forEach(function (value) {
                value.dateObj = kmaTimeLib.convertYYYYMMDDHHMMtoYYYYoMMoDD_HHoMM(value.date+value.time);
                self._convertWeatherData(value, req.query);
            });
            var short = req.short;
            var foundCurrentIndex = false;
            short.forEach(function (value, index) {
                value.dateObj = kmaTimeLib.convertYYYYMMDDHHMMtoYYYYoMMoDD_HHoMM(value.date+value.time);
                value.time = parseInt(value.time.slice(0, -2));
                value.fromToday = kmaTimeLib.getDiffDays(value.dateObj, currentDate);
                if (foundCurrentIndex === false && value.dateObj <= currentDate) {
                    if (index === short.length-1) {
                        value.currentIndex = true;
                    }
                    else {
                        var nextObj = short[index+1];
                        var nextIndexDate = kmaTimeLib.convertYYYYMMDDHHMMtoYYYYoMMoDD_HHoMM(nextObj.date+nextObj.time);
                        if(currentDate <= nextIndexDate) {
                            value.currentIndex = true;
                        }
                    }
                }
                self._convertWeatherData(value, req.query);
            });
            req.midData.dailyData.forEach(function (value, index) {
                value.dateObj = kmaTimeLib.convertYYYYMMDDHHMMtoYYYYoMMoDD_HHoMM(value.date+"0000");
                value.skyAm = value.skyAmIcon;
                value.skyPm = value.skyPmIcon;
                value.tmx = value.taMax;
                value.tmn = value.taMin;
                value.fromToday = kmaTimeLib.getDiffDays(value.dateObj, currentDate);
                value.dayOfWeek = (new Date(value.dateObj)).getDay();
                if (value.date === current.date) {
                    current.todayIndex = index;
                }

                if (!(value.dustForecast == undefined)) {
                    var dustForecast = value.dustForecast;

                    if (!(dustForecast.PM10Grade == undefined)) {
                        dustForecast.pm10Grade = dustForecast.PM10Grade+1;
                        dustForecast.pm10Str = dustForecast.PM10Str;
                        delete dustForecast.PM10Grade;
                        delete dustForecast.PM10Str;
                    }
                    if (!(dustForecast.PM25Grade == undefined)) {
                        dustForecast.pm25Grade = dustForecast.PM25Grade+1;
                        dustForecast.pm25Str = dustForecast.PM25Str;
                        delete dustForecast.PM25Grade;
                        delete dustForecast.PM25Str;
                    }
                    if (!(dustForecast.O3Grade == undefined)) {
                        dustForecast.o3Grade = dustForecast.O3Grade+1;
                        dustForecast.o3Str = dustForecast.O3Str;
                        delete dustForecast.O3Grade;
                        delete dustForecast.O3Str;
                    }
                }
                delete value.skyAmIcon;
                delete value.skyPmIcon;
                delete value.taMax;
                delete value.taMin;
                self._convertWeatherData(value, req.query);
            });
            if (req.current.hasOwnProperty('arpltn')) {
                KecoController.recalculateValue(req.current.arpltn, req.query.airUnit);
            }
            if (req.hasOwnProperty('airInfoList')) {
                req.airInfoList.forEach(function (airInfo) {
                    self._convertAirInfo(airInfo, req.query.airUnit, currentDate);
                });
            }
            else if (req.hasOwnProperty('airInfo')) {
                self._convertAirInfo(req.airInfo, req.query.airUnit, currentDate);
            }
        }
        catch (err) {
            err.message += ' ' + JSON.stringify(meta);
            log.error(err);
        }
        return next();
    };

    function _request(url, lang, callback) {
        log.info({_request:{url:url}});
        let options = {json: true, timeout: 3000};
        if (lang) {
           options.headers =  {'Accept-Language' : lang};
        }
        request(url, options, (err, response, body) => {
            if (err) {
                return callback(err);
            }
            if (response.statusCode >= 400) {
                err = new Error("url=" + url + " statusCode=" + response.statusCode);
                return callback(err);
            }
            callback(err, body);
        });
    }

    function _retryRequest(url, lang, callback) {
        async.retry(3,
            (cb) => {
                _request(url, lang, (err, result) => {
                    if (err) {
                        return cb(err);
                    }
                    cb(null, result);
                });
            },
            (err, result) => {
                if (err) {
                    return callback(err);
                }
                callback(null, result);
            });
    }

    this.coord2addr = function (req, res, next) {
        var loc = req.params.loc;
        if (loc == undefined) {
           throw new Error("Invalid loc");
        }

        var lang;
        if (req.headers['accept-language']) {
            lang = req.headers['accept-language'];
        }

        var url = config.apiServer.url + '/geocode/v000903/coord/'+loc;
        _retryRequest(url, lang, (err, geoInfo)=> {
            if (err) {
                return next(err);
            }
            if (!geoInfo.kmaAddress) {
                return next(new Error('Fail to get kma address loc:'+loc));
            }

            req.kmaGeocodeCountry = geoInfo.country;
            var kmaAddress = geoInfo.kmaAddress;
            req.params.region = kmaAddress.name1;
            if (kmaAddress.name2) {
                req.params.city = kmaAddress.name2;
            }
            if (kmaAddress.name3) {
                req.params.town = kmaAddress.name3;
            }
            next();
        });
    };

    this.getSpecialInfo = function (req, res, next) {
        var kmaSpecial = new KmaSpecialWeatherController();
        var town;
        var stnName;
        try {
            town = {first:req.params.region, second:req.params.city, third:req.params.town};
            stnName = req.current.nearStnName;
        }
        catch (e) {
           log.error(e);
           return next();
        }

        kmaSpecial.getSpecialInfo(town, stnName, function(err, list, zonesChecked) {
            if (err) {
                log.error(err);
                return next();
            }
            req.solarTermWarningsCovered = zonesChecked === true;
            req.current = req.current || {};
            if (list && list.length > 0) {
                req.current.specialInfo = list;
            }
            return next();
        });
    };
}

// subclass extends superclass
ControllerTown24h.prototype = Object.create(ControllerTown.prototype);
ControllerTown24h.prototype.constructor = ControllerTown24h;

ControllerTown24h.prototype._parseSkyState = function (sky, pty, lgt, isNight) {
    var skyIconName = "";

    if (isNight) {
        skyIconName = "Moon";
    }
    else {
        skyIconName = "Sun";
    }

    switch (sky) {
        case 1:
            skyIconName;
            break;
        case 2:
            skyIconName += "SmallCloud";
            break;
        case 3:
            skyIconName += "BigCloud"; //Todo need new icon
            break;
        case 4:
            skyIconName = "Cloud"; //overwrite Moon/Sun
            break;
        default:
            log.error('Fail to parse sky='+sky);
            break;
    }

    switch (pty) {
        case 0:
            //nothing
            break;
        case 1:
            skyIconName += "Rain";
            break;
        case 2:
            skyIconName += "RainSnow"; //Todo need RainWithSnow icon";
            break;
        case 3:
            skyIconName += "Snow";
            break;
        default:
            log.error('Fail to parse pty='+pty);
            break;
    }

    if (lgt === 1) {
        skyIconName += "Lightning";
    }

    return skyIconName;
};

ControllerTown24h.prototype._parseSkyStateLowCase = function (sky, pty, lgt, isNight) {
    var skyIconName = "";

    if (isNight) {
        skyIconName = "moon";
    }
    else {
        skyIconName = "sun";
    }

    switch (sky) {
        case 1:
            skyIconName;
            break;
        case 2:
            skyIconName += "_smallcloud";
            break;
        case 3:
            skyIconName += "_bigcloud"; //Todo need new icon
            break;
        case 4:
            skyIconName = "cloud"; //overwrite Moon/Sun
            break;
        default:
            log.error('Fail to parse sky='+sky);
            break;
    }

    switch (pty) {
        case 0:
            //nothing
            break;
        case 1:
            skyIconName += "_rain";
            break;
        case 2:
            skyIconName += "_rainsnow"; //Todo need RainWithSnow icon";
            break;
        case 3:
            skyIconName += "_snow";
            break;
        default:
            log.error('Fail to parse pty='+pty);
            break;
    }

    if (lgt === 1) {
        skyIconName += "_lightning";
    }

    return skyIconName;
};

ControllerTown24h.prototype._getEmoji = function (name) {
    switch (name) {
        case 'UpwardsArrow':
            return '\u2191';
        case 'RightwardsArrow':
            return '\u2192';
        case 'DownwardsArrow':
            return '\u2193';
        case 'UpwardsArrowToBar':
            return '\u2912';
        case 'DownwardsArrowToBar':
            return '\u2913';
        default:
            log.error('Fail to find emoji name='+name);
    }
    return '';
};

ControllerTown24h.prototype._getWeatherEmoji = function (skyIcon) {
    var icon = skyIcon.toLowerCase();

    if (icon.indexOf('lightning') != -1) {
        return '\u26c8';
    }
    else if (icon.indexOf('rainsnow') != -1) {
        return '\u2614\u2603';
    }
    else if (icon.indexOf('rain') != -1) {
        return '\u2614';
    }
    else if (icon.indexOf('snow') != -1) {
        return '\u2603';
    }
    else if (icon.indexOf('cloud') != -1) {
        if (icon.indexOf('sun') != -1 || icon.indexOf('moon') != -1) {
            return '\u26c5';
        }
        else {
            return '\u2601';
        }
    }
    else if (icon.indexOf('sun') != -1 || icon.indexOf('moon') != -1) {
        return '\ud83c\udf1e';
    }

    log.error('Fail to find emoji icon='+icon);
    return '';
};

/**
 * temperatureUnit(C,F), windSpeedUnit(mph,km/h,m/s,bft,kr), pressureUnit(mmHg,inHg,hPa,mb),
 * distanceUnit(km,mi), precipitationUnit(mm,in), airUnit(airkorea,airkorea_who,airnow,aqicn)
 * @param wData
 * @param query
 * @returns {ControllerTown24h}
 * @private
 */
ControllerTown24h.prototype._convertWeatherData = function(wData, query) {
    var unitConverter = new UnitConverter();
    var toTempUnit;
    var toWindUnit;
    var toPressUnit;
    var toDistUnit;
    var toPrecipUnit;
    var defaultValueList;

    if (wData == undefined) {
        log.error('Invalid weather data for converting');
        return this;
    }
    if (query == undefined) {
        log.error('Invalid query for converting');
        return this;
    }

    toTempUnit = query.temperatureUnit;
    toPrecipUnit = query.precipitationUnit;
    toWindUnit = query.windSpeedUnit;
    toPressUnit = query.pressureUnit;
    toDistUnit = query.distanceUnit;

    defaultValueList = UnitConverter.getDefaultValueList();

    //convert cm to mm s06, sn1, s1d
    ['s06', 'sn1', 's1d'].forEach(function (name) {
        if (wData.hasOwnProperty(name)) {
            wData[name] *= 10;
        }
    });

    if (toTempUnit && toTempUnit !== defaultValueList['temperatureUnit']) {
        //client에서는 taMax,taMin은 tmx, tmn으로 변환해서 사용하고 있음.
        ['t1h', 'sensorytem', 'dpt', 'heatIndex', 't3h', 'tmx', 'tmn', 't1d'].forEach(function (name) {
            if (wData.hasOwnProperty(name) && wData[name] !== -50) {
                wData[name] = unitConverter.convertUnits(defaultValueList['temperatureUnit'], toTempUnit, wData[name]);
                if (toTempUnit === 'F') {
                    wData[name] = Math.floor(wData[name]);
                }
            }
        });
    }

    //will remove rs1h, rs1d
    if (toPrecipUnit && toPrecipUnit !== defaultValueList['precipitationUnit']) {
        ['rn1', 'rs1h', 'rs1d', 'r06', 's06', 'sn1', 's1d'].forEach(function (name) {
            if (wData.hasOwnProperty(name)) {
                wData[name] = unitConverter.convertUnits(defaultValueList['precipitationUnit'], toWindUnit, wData[name]);
            }
        });
    }

    if (wData.hasOwnProperty('wsd')) {
        wData.wsd = unitConverter.convertUnits(defaultValueList['windSpeedUnit'], toWindUnit, wData.wsd);
    }
    if (wData.hasOwnProperty('hPa')) {
        wData.hPa = unitConverter.convertUnits(defaultValueList['pressureUnit'], toPressUnit, wData.hPa);
    }
    if (wData.hasOwnProperty('visibility')) {
        wData.visibility = unitConverter.convertUnits(defaultValueList['distanceUnit'], toDistUnit, wData.visibility);
    }
};

module.exports = ControllerTown24h;
