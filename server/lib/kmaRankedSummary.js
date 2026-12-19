'use strict';

const forecast = require('./midForecastPolicy');
const history = require('./history/policy');
const observations = require('./history/observations');
const regions = require('./kmaForecastRegions');
const UnitConverter = require('./unitConverter');
const {POLLUTANTS} = require('./air/observation');
const {groupOf, weatherRisks, precipitationTopics, warningTopics} = require('./solarTerms/summary');
const nightOutlook = require('./kmaNightOutlook');
const airForecastSummary = require('./kmaAirForecastSummary');
const precipitation = require('./kmaPrecipitationSummary');
const weatherText = require('./kmaWeatherText');
const observedWeather = require('./kmaObservedWeather');
const WeatherDescription = require('../controllers/controller.weather.desc');
const {slotTime} = precipitation;
const HOUR = 3600000;
const WEATHER_FRESHNESS = 3 * HOUR;
const AIR_FRESHNESS = 8 * HOUR;
const MAX_LIFETIME = 600;
const MAX_ROW_LENGTH = 20;
const rows = ['summary1st', 'summary2nd'];
const activeWarningLevels = new Set([1, 2, 4]);
const kinds = new Set(['air', 'warning', 'weather', 'thermal', 'uv', 'term', 'range', 'comparison']);
const skyKeys = ['LOC_CLEAR', 'LOC_PARTLY_CLOUDY', 'LOC_MOSTLY_CLOUDY', 'LOC_CLOUDY'];
const ordinaryVisibility = new Set([4, 5, 6, 7, 10, 11]);
const wetTopics = new Set(['rain', 'sleet', 'snow']);

function clear(current) {
    if (!current) return;
    for (const row of rows) {
        delete current[row];
        delete current[row + 'Meta'];
    }
}

function wallTime(value) {
    const parts = typeof value === 'string' &&
        /^(\d{4})([-.])(\d{2})\2(\d{2})[ .](\d{2}):(\d{2})$/.exec(value);
    return parts ? slotTime(parts[1] + parts[3] + parts[4], parts[5] + parts[6]) : NaN;
}

function temperatureReadings(current, grid, stationTemperatureSelected) {
    const readings = [];
    if (stationTemperatureSelected) {
        // The merged station clock advances with the minute row even when temperature comes from the hourly row.
        const minute = current.cityMinAws;
        const fromMinute = minute && Object.prototype.hasOwnProperty.call(minute, 't1h');
        const reading = fromMinute ? minute : current.cityHourAws;
        if (reading && forecast.temperature(reading.t1h)) {
            const at = fromMinute ? observedWeather.minuteTime(reading.date) : observedWeather.cityTime(reading);
            readings.push({at, value: reading.t1h});
        }
    }
    if (grid && !grid.overwrite && forecast.temperature(grid.t1h)) {
        readings.push({at: slotTime(grid.date, grid.time), value: grid.t1h});
    }
    return readings;
}

function humidityTimes(current, grid) {
    if (!history.valid('reh', current.reh)) return [];
    const times = [];
    if (grid && !grid.overwrite && grid.reh === current.reh) times.push(slotTime(grid.date, grid.time));
    const {cityMinAws, cityHourAws} = current;
    if (cityMinAws && cityMinAws.reh === current.reh) times.push(observedWeather.minuteTime(cityMinAws.date));
    if (cityHourAws && cityHourAws.reh === current.reh) times.push(observedWeather.cityTime(cityHourAws));
    return times;
}

// Take only the canonical fields needed by the selector. convertUnits mutates
// current, yesterday, shortest and dailyData in place.
function capture(req, res) {
    const current = req.current;
    const coord = req.gCoord;
    if (req.version !== 'v000903' || !current || !Array.isArray(req.currentList) || !req.currentList.length ||
        !regions.forProvince(req.params.region) || (req.params.loc && req.kmaGeocodeCountry !== 'KR') ||
        typeof res.getLocale !== 'function' || res.getLocale() !== 'ko' ||
        !coord || !Number.isFinite(coord.lat) || Math.abs(coord.lat) > 90 ||
        !Number.isFinite(coord.lon) || Math.abs(coord.lon) > 180) return null;

    const observedAt = slotTime(current.date, current.time);
    const date = forecast.date(observedAt);
    // A synthesized current row may reuse a forecast. It needs a real
    // station observation when the grid observation was overwritten.
    const stationAt = wallTime(current.stnDateTime);
    const grid = current.dongnae || current;
    const source = current.fieldObservations && current.fieldObservations.t1h;
    const stationTemperatureSelected = Boolean(source && source.source === 'KMA_STATION_LIVE');
    const stationSelected = Boolean(current.liveTime) || stationTemperatureSelected;
    if (!date || (grid.overwrite && !stationSelected)) return null;
    const observationGrid = stationSelected && !current.dongnae ? undefined : grid;

    const daily = req.midData && req.midData.dailyData && req.midData.dailyData.find(row => row && row.date === date);
    const range = forecast.complete(daily) ? {min: daily.taMin, max: daily.taMax} : null;
    const tomorrow = req.midData && req.midData.dailyData && req.midData.dailyData.find(
        row => row && row.date === forecast.addDays(date, 1));
    const tomorrowRange = forecast.complete(tomorrow) ? {min: tomorrow.taMin, max: tomorrow.taMax} : null;
    const yesterday = current.yesterday;
    const t1h = forecast.temperature(current.t1h) ? current.t1h : undefined;
    const comparison = t1h !== undefined && yesterday && forecast.temperature(yesterday.t1h) &&
        slotTime(yesterday.date, yesterday.time) === observedAt - 24 * HOUR &&
        observations.canCompare(current, yesterday);
    const station = req.kmaRankedStationWeather;
    const districtSky = (req.kmaRankedDistrictWeather || []).reduce((latest, reading) =>
        reading.sky && (!latest || reading.at > latest.at) ? reading : latest, null);
    return {
        date, observedAt, stationAt, stationSelected, hasStationDate: current.stnDateTime != null,
        currentPublication: req.currentPubDate,
        temperatureReadings: temperatureReadings(current, observationGrid, stationTemperatureSelected),
        t1h, delta: comparison ? t1h - yesterday.t1h : undefined,
        feels: current.sensorytem, wsd: current.wsd, reh: current.reh,
        humidityTimes: humidityTimes(current, observationGrid),
        dspls: current.dspls, dsplsGrade: current.dsplsGrade,
        sky: current.sky, pty: current.pty, weather: current.weather, weatherType: current.weatherType,
        districtSky,
        stationWeather: station && {type: station.type, at: wallTime(station.dateTime), text: station.text, raw: station.raw},
        observedWeather: req.kmaRankedObservation,
        range, tomorrowRange, uv: daily && daily.ultrv, sunrise: daily && daily.sunrise, sunset: daily && daily.sunset,
        shortestPublication: req.shortestPubDate,
        shortest: (req.shortestList || []).filter(Boolean)
            .map(row => ({at: slotTime(row.date, row.time), pty: row.pty, issue: row.pubDate})),
        dailyShort: req._dailyShort,
        airForecast: airForecastSummary.capture(req.airInfoList),
        warningCoverage: req.solarTermWarningsCovered,
        warnings: current.specialInfo
    };
}

function freshOnDate(at, date, now) {
    const age = now - at;
    return age >= 0 && age < WEATHER_FRESHNESS && forecast.date(at) === date;
}

function eligible(input, now) {
    if (!input || !freshOnDate(input.observedAt, input.date, now) || input.date !== forecast.date(now)) return false;
    if (input.stationSelected && !freshOnDate(input.stationAt, input.date, now)) return false;
    if (input.currentPublication != null) {
        const publication = forecast.timestamp(input.currentPublication);
        if (!(publication <= now)) return false;
    }
    return true;
}

function warningFact(input, validFrom) {
    if (input.warningCoverage !== true || !Array.isArray(input.warnings)) return null;
    const active = input.warnings.filter(w => w && Number.isInteger(w.weather) && w.weather > 0 &&
        activeWarningLevels.has(w.level) && w.weatherStr && w.levelStr &&
        Math.floor(warningExpiry(w) / 1000) > validFrom)
        .sort((a, b) => b.level - a.level || b.weather - a.weather);
    if (!active.length) return null;

    const lead = active[0];
    const hazards = new Set(active.map(w => w.weather));
    const count = hazards.size - 1;
    return {
        kind: 'warning', topic: 'warning', key: lead.weather + '-' + lead.level,
        warningWeather: lead.weather, compound: count > 0,
        render: () => lead.weatherStr + lead.levelStr + (count ? ' 외 ' + count + '건' : ''),
        // A typhoon already signals strong wind. Rain timing and marine hazards carry separate information.
        blocks: new Set(Array.from(hazards, weather => weather === 10 ? 'wind' : warningTopics[weather])),
        until: Math.min(...active.map(warningExpiry))
    };
}

function warningExpiry(warning) {
    return warning.expiresAt == null ? Infinity : typeof warning.expiresAt === 'number' ?
        warning.expiresAt * 1000 : forecast.timestamp(warning.expiresAt);
}

function airFact(air, scale, now, res) {
    if (!air) return null;
    const koreaScale = scale === 'airkorea' || scale === 'airkorea_who';
    if (!koreaScale && scale !== 'airnow' && scale !== 'aqicn') return null;
    const observedAt = wallTime(air.dataTime);
    const until = air.dataTime == null ? Infinity : observedAt + AIR_FRESHNESS;
    if (air.dataTime != null && !(observedAt <= now && now < until)) return null;

    const bad = koreaScale ? 3 : 4;
    const max = koreaScale ? 4 : 6;
    let worst;
    for (const code of [...POLLUTANTS, 'aqi', 'khai']) {
        const grade = air[code + 'Grade'];
        const value = forecast.number(air[code + 'Value']);
        if (Number.isInteger(grade) && grade >= bad && grade <= max && value >= 0 && (!worst || grade > worst.grade)) {
            worst = {code, grade};
        }
    }
    if (!worst) return null;
    const code = worst.code === 'khai' ? 'aqi' : worst.code;
    return {kind: 'air', topic: 'air', key: code, grade: worst.grade, priority: worst.grade > bad ? 7 : 6,
        seasonal: code === 'pm25' || code === 'pm10' ? 'pm' : 'air',
        until, render: () => res.__('LOC_' + code.toUpperCase()) + ' ' + UnitConverter.airGrade2Str(scale, worst.grade, res)};
}

function stationFact(type, text, until) {
    const risk = weatherRisks.get(type);
    const topic = risk || (ordinaryVisibility.has(type) && 'visibility');
    if (!topic || typeof text !== 'string' || !text.trim()) return null;
    return {kind: 'weather', topic, family: wetTopics.has(topic) ? 'precipitation' : topic,
        key: type, until, priority: risk ? 7 : 4, render: () => text};
}

function snowTiming(source, event, severe) {
    if (!source.snowBase || !event) return null;
    const label = source.snowBase + (source.observedOnly ? ' 관측' : '');
    let text;
    if (event.kind === 'end' || event.kind === 'pause' || (severe && event.kind === 'resumption')) {
        text = weatherText.pattern(event.kind, {...event, label}, 'ko');
    } else if (severe && event.kind === 'intermittent') {
        text = label + ', 이후 오락가락';
    } else if (severe && event.kind === 'period' && event.first) {
        text = label + ', ' + weatherText.pattern('period', {...event, first: null}, 'ko');
    }
    return text && Array.from(text).length <= MAX_ROW_LENGTH ? text : null;
}

// Ranked-only compact wording retains both periods and precipitation types.
function rankedPrecipitation(event) {
    let text = weatherText.pattern(event.kind, event, 'ko');
    if (!text || Array.from(text).length <= MAX_ROW_LENGTH) return text;
    if (event.kind === 'resumption' && event.at.tomorrow && event.resume.tomorrow) {
        text = weatherText.pattern('resumption', {...event, resume: {...event.resume, tomorrow: false}}, 'ko');
    } else if (event.kind === 'period' && event.first) {
        text = weatherText.pattern('period', {...event, again: false}, 'ko');
        if (Array.from(text).length > MAX_ROW_LENGTH) text = text.replace(/, /g, ',').replace(/ (?=[^ ,]+(?:,|$))/g, '');
    }
    return text;
}

function precipitationFact(evidence, event, wetHazard) {
    const source = evidence && evidence.weather;
    const current = !wetHazard && source && source.family && source.text && {
        kind: 'weather', topic: source.family, family: 'precipitation',
        key: 'observed-' + source.type + '-' + history.key(source.at),
        until: source.until, render: () => source.text
    };
    if (event && event.kind === 'forecast' && !wetHazard) {
        const {hour, tomorrow} = event.at;
        const forecastText = (tomorrow ? '내일 ' : '') + hour + '시 ' + weatherText.pattern('ongoing', event, 'ko') + ' 예보';
        const text = (evidence.untypedWet ? '강수 감지, ' : '') + forecastText;
        if (Array.from(text).length <= MAX_ROW_LENGTH) {
            return {kind: 'weather', topic: evidence.untypedWet ? 'precipitation' : precipitationTopics[event.pty],
                family: 'precipitation', timedOnset: !evidence.untypedWet, key: 'forecast-' + history.key(event.eventAt) + '-' + event.pty,
                until: evidence.untypedWet ? Math.min(evidence.wetUntil, event.until) : event.until,
                render: () => text};
        }
    }
    if (evidence && evidence.untypedWet) {
        if (wetHazard) return null;
        return {kind: 'weather', topic: 'precipitation', family: 'precipitation',
            key: 'ongoing-' + history.key(evidence.wetAt), until: evidence.wetUntil, render: () => '강수'};
    }
    if (wetHazard && event && (event.kind === 'ongoing' || event.kind === 'allDay')) return null;
    if (!event || (current && (event.kind === 'ongoing' || event.kind === 'allDay'))) return current;
    const topic = precipitationTopics[event.pty];
    const key = [event.kind, history.key(event.eventAt), event.pty, event.first && event.first.pty,
        ...[event.firstEventAt, event.resumeAt]
            .filter(Number.isFinite).map(at => history.key(at))].filter(Boolean).join('-');
    // Keep a verified current description beside compatible timing without
    // applying its intensity or continuity to the forecast after the break.
    if (current && !source.text.includes(',') && topic === current.topic) {
        const text = source.snowBase ? snowTiming(source, event, false) :
            event.kind === 'end' && weatherText.pattern('end', {...event, label: source.text.replace(/ 계속$/, '')}, 'ko');
        if (text && Array.from(text).length <= MAX_ROW_LENGTH) return {...current, key: current.key + '-' + key,
            until: Math.min(current.until, event.until), render: () => text};
    }
    return {kind: 'weather', topic, family: 'precipitation', key,
        otherTopic: event.first && precipitationTopics[event.first.pty],
        until: evidence ? Math.min(event.until, evidence.wetUntil) : event.until,
        timedOnset: event.kind === 'start' || (event.kind === 'period' && !event.first),
        compound: event.kind === 'resumption' || (event.kind === 'period' && Boolean(event.first)),
        render: () => rankedPrecipitation(event)};
}

function uvFact(input, now) {
    if (input.pty !== 0 || !Number.isFinite(input.uv) || input.uv < 6 || input.uv > 25) return null;
    const rise = wallTime(input.sunrise);
    const set = wallTime(input.sunset);
    if (forecast.date(rise) !== input.date || forecast.date(set) !== input.date) return null;
    const start = Math.max(rise, forecast.timestamp(input.date + '0900'));
    const until = Math.min(set, forecast.timestamp(input.date + '1600'));
    return now >= start && now < until ? {
        kind: 'uv', topic: 'uv', until,
        render: () => '예상 최고 자외선 ' + (input.uv >= 11 ? '위험' : input.uv >= 8 ? '매우 높음' : '높음')
    } : null;
}

function seasonalWeight(date, topic) {
    const month = Number(date.slice(4, 6));
    if (month >= 6 && month <= 8) return Number(topic === 'heat' || topic === 'uv');
    if (month >= 9 && month <= 11) return Number(topic === 'swing');
    if (month >= 3 && month <= 5) return Number(topic === 'air' || topic === 'pm');
    return Number(topic === 'cold' || topic === 'pm');
}

function fillRows(selected, complements, skyFresh) {
    const used = new Set(selected.reduce((topics, row) => topics.concat(row.topic, row.usedTopics || []), []));
    const options = selected.map(row => {
        if (row.topic === 'range' || row.compound || row.text.includes(',')) return [];
        const matches = [];
        for (const fact of complements) {
            if (typeof fact.text !== 'string' || !fact.text.trim() || used.has(fact.topic) ||
                (fact.thermalWarning && warningTopics[row.warningWeather] !== 'temperature-risk') ||
                (fact.excludeWarning && row.kind === 'warning') ||
                (row.noSkyComplement && fact.topic === 'sky') ||
                (fact.topic === 'humidity' && !(row.topic === 'comparison' || row.key === 'feels' ||
                    (row.topic === 'sky' && row.measuredSky && skyFresh) || row.warningWeather === 1))) continue;
            const text = fact.text;
            const combined = row.topic === 'comparison' && row.zero ? text + ', ' + row.text : row.text + ', ' + text;
            if (!selected.some(primary => primary.text === text) && Array.from(combined).length <= MAX_ROW_LENGTH) {
                matches.push({topic: fact.topic, text: combined, zero: fact.zero});
            }
        }
        return matches;
    });
    const [firstOptions = [], secondOptions = []] = options;
    let first = firstOptions[0];
    let second = secondOptions.find(fact => !first || fact.topic !== first.topic);
    if (first && first.zero && selected[1] && selected[1].topic === 'temperature-risk' &&
        (selected[1].key === 'feels' || selected[1].key === 't1h')) {
        const preferred = secondOptions.find(fact => fact.zero);
        if (preferred && selected[0].timedOnset && !second) { first = firstOptions.find(fact => !fact.zero); second = preferred; }
    }
    // Free the second row's sole option when the first row has another fit.
    if (first && !second && secondOptions.length && firstOptions.length > 1) {
        second = secondOptions[0];
        first = firstOptions[1];
    }
    if (first) { selected[0].text = first.text; selected[0].usedTopics = [...(selected[0].usedTopics || []), first.topic]; }
    if (second) { selected[1].text = second.text; selected[1].usedTopics = [...(selected[1].usedTopics || []), second.topic]; }
}

function nightTextWithHigh(outlook, input, lead, degrees) {
    const point = outlook.point;
    if (!point || (point.date === input.date && lead.topic === 'range')) return outlook.text;
    const today = point.date === input.date;
    const dailyRange = today ? input.range : input.tomorrowRange;
    const high = dailyRange && dailyRange.max;
    if (!dailyRange || !forecast.complete({taMin: dailyRange.min, taMax: high}) ||
        high <= point.low || degrees(high) === degrees(point.low)) return outlook.text;
    const labels = ['최고 ', '최고'];
    for (const label of labels) {
        const joined = outlook.text + ', ' + label + degrees(high);
        if (Array.from(joined).length <= MAX_ROW_LENGTH) return joined;
    }
    return outlook.text;
}

function select(input, air, units, term, now, res) {
    if (!eligible(input, now)) return {};
    const validFrom = Math.floor(now / 1000);
    const fahrenheit = units.temperatureUnit === 'F';
    const symbol = fahrenheit ? '℉' : '℃';
    const degrees = (c, round = Math.round) => round(fahrenheit ? c * 1.8 + 32 : c) + symbol;
    const difference = c => Math.sign(c) * Math.round(Math.abs(c) * (fahrenheit ? 1.8 : 1));
    const delta = Number.isFinite(input.delta) ? {
        kind: 'comparison', topic: 'comparison', zero: difference(input.delta) === 0,
        render() {
            const change = difference(input.delta);
            return change === 0 ? res.__('LOC_SIMILAR_TO_YESTERDAY') :
                '어제보다 ' + (change > 0 ? '+' : '') + change + symbol;
        }
    } : null;
    const range = input.range && {kind: 'range', topic: 'range',
        render: () => '최고 ' + degrees(input.range.max) + ', 최저 ' + degrees(input.range.min)};
    const candidates = [];
    const warning = warningFact(input, validFrom);
    const evidence = input.observedWeather && observedWeather.resolve(input.observedWeather, now, input.pty);
    function validUntil(until) {
        return until == null || Math.floor(until / 1000) > validFrom;
    }
    const forecastEvent = evidence && evidence.forecastOnly ? precipitation.nextWetForecast(input, now) :
        precipitation.describe(evidence ? {...input, pty: evidence.pty} : input, now);
    const precipitationEvent = forecastEvent && validUntil(forecastEvent.until) ? forecastEvent : null;
    function add(priority, fact) {
        if (!fact || !validUntil(fact.until)) return false;
        if (warning && (warning.blocks.has(fact.topic) || (fact.otherTopic && warning.blocks.has(fact.otherTopic)) ||
            (fact.topic === 'precipitation' && [...wetTopics].some(topic => warning.blocks.has(topic))))) return false;
        candidates.push({...fact, priority, order: candidates.length});
        return true;
    }

    const pollution = airFact(air, units.airUnit, now, res);
    const airForecast = airForecastSummary.select(input.airForecast, air, pollution, units.airUnit, input.date, now, res);
    add(9, warning);
    if (airForecast) add(airForecast.priority, {...airForecast, timedOnset: !airForecast.compound});
    else if (pollution) add(pollution.priority, pollution);
    let wetHazard = false;
    if (evidence) {
        const source = evidence.weather;
        if (source) {
            const label = source.text || WeatherDescription.getWeatherStr(source.type, res);
            let text = label && source.observedOnly ? label.replace(/^가끔 | 계속$/g, '') + ' 관측' : label;
            let until = source.until;
            if (source.snowBase && weatherRisks.get(source.type) === 'snow') {
                const laterTopic = precipitationEvent && precipitationTopics[precipitationEvent.pty];
                const timing = !(warning && laterTopic && warning.blocks.has(laterTopic)) &&
                    snowTiming(source, precipitationEvent, true);
                if (timing) {
                    text = timing;
                    until = Math.min(until, precipitationEvent.until);
                } else if (precipitationEvent && precipitationEvent.kind !== 'ongoing' &&
                    precipitationEvent.kind !== 'allDay' && !source.observedOnly) {
                    text = source.snowBase;
                }
            }
            const fact = stationFact(source.type, text, until);
            if (fact) {
                const added = add(fact.priority, {...fact, key: 'observed-' + source.type + '-' + history.key(source.at)});
                wetHazard = added && fact.priority === 7 && source.wet === true;
            }
        }
    } else {
        const station = input.stationWeather;
        if (station && freshOnDate(station.at, input.date, now)) {
            const label = observedWeather.fogLabel(station.type, station.raw, station.text);
            const fact = stationFact(station.type, label, station.at + WEATHER_FRESHNESS);
            if (fact) add(fact.priority, fact);
        }
        const currentWeather = !input.hasStationDate || freshOnDate(input.stationAt, input.date, now);
        if (currentWeather && weatherRisks.has(input.weatherType) && (!station || station.type !== input.weatherType)) {
            const label = observedWeather.fogLabel(input.weatherType, null, input.weather);
            add(7, stationFact(input.weatherType, label,
                input.hasStationDate ? input.stationAt + WEATHER_FRESHNESS : Infinity));
        }
    }
    const t = forecast.temperature(input.t1h) ? input.t1h : undefined;
    const validHumidity = history.valid('reh', input.reh);
    // Absent humidity leaves valid wind chill. Invalid supplied humidity can fold a heat-index sentinel into feels-like.
    const feels = t !== undefined && (input.reh === undefined || validHumidity) &&
        forecast.temperature(input.feels) && history.valid('wsd', input.wsd) ? input.feels : undefined;
    const thermal = (value, key, labelKey) => ({
        kind: 'thermal', topic: 'temperature-risk', key, seasonal: value < 0 ? 'cold' : 'heat',
        render: () => res.__(labelKey) + ' ' + degrees(value)
    });
    if (feels >= 33 || feels <= -10) add(7, thermal(feels, 'feels', 'LOC_FEELS_LIKE'));
    else if (t >= 33 || t <= -12) add(7, thermal(t, 't1h', 'LOC_TEMP'));
    else if (Math.abs(feels - t) >= 3) add(4, thermal(feels, 'feels', 'LOC_FEELS_LIKE'));

    const precip = precipitationFact(evidence, precipitationEvent, wetHazard);
    // A measured dry sky describes now. Only an independently timed start
    // may share its row, and never at the expense of the start or a hazard.
    if (precip && precipitationEvent && precipitationEvent.kind === 'start' &&
        evidence && evidence.pty === 0 && !warning && !wetHazard &&
        skyKeys[evidence.sky - 1] && validUntil(evidence.skyUntil) &&
        !(evidence.weather && evidence.weather.text && !evidence.weather.sky)) {
        const text = res.__(skyKeys[evidence.sky - 1]) + ', ' + precip.render();
        if (Array.from(text).length <= MAX_ROW_LENGTH) {
            precip.usedTopics = ['sky'];
            precip.render = () => text;
            precip.until = Math.min(precip.until, evidence.skyUntil);
        }
    }
    add(5, precip);
    // The legacy wind grade is computed after unit conversion. Use the same
    // 9 and 14 m/s cutoffs on the captured metric wind.
    if (history.valid('wsd', input.wsd) && input.wsd >= 9) {
        add(4, {kind: 'weather', topic: 'wind',
            render: () => res.__(input.wsd >= 14 ? 'LOC_VERY_STRONG_WIND' : 'LOC_STRONG_WIND')});
    }
    // The dry header can qualify a daily UV forecast when local wetness is unknown.
    const uvFromHeader = input.pty === 0 && evidence && evidence.forecastOnly && !evidence.untypedWet;
    const uv = uvFact(evidence && !uvFromHeader ? {...input, pty: evidence.pty} : input, now);
    if (uv && evidence && !uvFromHeader) uv.until = Math.min(uv.until, evidence.wetUntil);
    add(4, uv);
    if (t !== undefined && validHumidity && Number.isFinite(input.dspls) &&
        input.dspls >= 80 && input.dspls <= 140 && input.dsplsGrade === 3) {
        add(4, {kind: 'thermal', topic: 'temperature-risk', key: 'dspls', seasonal: 'heat',
            render: () => res.__('LOC_DISCOMFORT_INDEX') + ' ' + res.__('LOC_VERY_HIGH')});
    }
    if (Math.abs(input.delta) >= 3) add(3, {...delta, family: 'temperature-risk'});
    const swing = range && input.range.max - input.range.min;
    if (swing >= 12) add(3, {kind: 'range', topic: 'swing', family: 'temperature-risk',
        render: () => '일교차 ' + difference(swing) + symbol});
    if (input.warningCoverage === true && term && term.date === isoDate(input.date) &&
        typeof term.nameKo === 'string' && /^[가-힣]+$/.test(term.nameKo)) {
        const group = groupOf(term.id);
        if (group === 'featured' || group === 'spare') {
            add(group === 'featured' ? 2 : 1, {kind: 'term', topic: 'term', key: term.id, render: () => term.nameKo});
        }
    }

    candidates.sort((a, b) => b.priority - a.priority ||
        seasonalWeight(input.date, b.seasonal || b.topic) - seasonalWeight(input.date, a.seasonal || a.topic) ||
        a.order - b.order);
    const selected = [];
    function append(fact) {
        if (!validUntil(fact.until)) return;
        const id = ['kr', input.date, fact.topic, fact.key].filter(Boolean).join(':');
        const text = fact.render();
        if (!text || selected.some(other => other.id === id || other.text === text ||
            (other.family || other.topic) === (fact.family || fact.topic))) return;
        selected.push({...fact, id, text});
    }
    for (const fact of candidates) {
        append(fact);
        if (selected.length === 2) break;
    }
    const districtSky = input.districtSky;
    const measuredSky = evidence ? evidence.sky : districtSky === undefined ? input.sky :
        districtSky && districtSky.at <= now && districtSky.sky;
    const sky = Number.isInteger(measuredSky) && (!evidence || validUntil(evidence.skyUntil)) && skyKeys[measuredSky - 1];
    const skyUntil = evidence ? evidence.skyUntil : districtSky ? districtSky.at + observedWeather.FRESHNESS : Infinity;
    const measuredSkyLabel = Number.isInteger(measuredSky) && validUntil(skyUntil) && skyKeys[measuredSky - 1];
    if (!selected.length) {
        const source = evidence && evidence.weather;
        if (source && source.text && (source.sky || source.ended) && validUntil(source.until)) {
            append({kind: 'weather', topic: source.sky ? 'sky' : 'weather',
                key: 'observed-' + source.type + '-' + history.key(source.at), until: source.until,
                measuredSky: source.sky === measuredSky,
                render: () => source.text});
        } else if (delta || sky) {
            const base = delta && delta.render();
            // Keep the existing resolved observation path. A district-only
            // complement must survive the already-selected pair's deadline.
            const label = delta && !evidence && districtSky !== undefined ? undefined : sky;
            const skyText = label && res.__(label);
            const both = base && skyText && Array.from(base + ', ' + skyText).length <= MAX_ROW_LENGTH;
            append({kind: delta ? 'comparison' : 'weather', topic: delta ? delta.topic : 'sky',
                until: both || !delta ? skyUntil : Infinity,
                usedTopics: both ? ['sky'] : [], zero: delta && delta.zero,
                measuredSky: sky === measuredSkyLabel,
                render: () => both ? (delta.zero ? skyText + ', ' + base : base + ', ' + skyText) : base || skyText});
        }
    }
    if (selected.length < 2 && range) append(range);
    let expiresAt = Math.min(validFrom + MAX_LIFETIME, Math.floor(Math.min(
        forecast.timestamp(input.date + '0000') + 24 * HOUR,
        input.observedAt + WEATHER_FRESHNESS,
        input.stationSelected ? input.stationAt + WEATHER_FRESHNESS : Infinity,
        ...selected.map(fact => fact.until || Infinity)
    ) / 1000));
    const output = {};
    if (expiresAt <= validFrom) return output;
    const complements = [];
    if (warning && warningTopics[warning.warningWeather] === 'temperature-risk' && feels !== undefined) {
        complements.push({topic: 'temperature-risk', text: thermal(feels, 'feels', 'LOC_FEELS_LIKE').render(),
            thermalWarning: true});
    }
    if (delta && difference(input.delta) !== 0) {
        complements.push({topic: delta.topic, text: delta.render()});
    }
    const dry = (evidence ? evidence.pty : input.pty) === 0;
    const weatherConflict = row => row.kind === 'weather' &&
        (row.family === 'precipitation' || row.topic === 'visibility' || row.priority === 7);
    const singleWind = warning && warning.warningWeather === 1 && !warning.compound;
    const measuredHumidity = validHumidity && input.humidityTimes &&
        input.humidityTimes.some(at => at <= now && at + observedWeather.FRESHNESS >= expiresAt * 1000);
    const dryWithoutHazards = (singleWind || !warning) && dry && !precipitationEvent &&
        !candidates.some(weatherConflict) && !precipitation.nextWetForecast(input, now);
    const skyCompatible = warning ? singleWind && dryWithoutHazards : dry && !selected.some(weatherConflict);
    const skyFresh = measuredSkyLabel && skyUntil >= expiresAt * 1000;
    if (skyCompatible && skyFresh) {
        complements.push({topic: 'sky', text: res.__(measuredSkyLabel)});
    }
    if (feels !== undefined && Math.abs(feels - t) >= 2) {
        complements.push({topic: 'temperature-risk', text: thermal(feels, 'feels', 'LOC_FEELS_LIKE').render(),
            excludeWarning: true});
    }
    if (delta && difference(input.delta) === 0) {
        complements.push({topic: delta.topic, text: delta.render(), zero: true, excludeWarning: true});
    }
    const futureRain = fact => fact.family === 'precipitation' && fact.timedOnset;
    const dryBeforeRain = !warning && dry && selected.some(futureRain) &&
        !candidates.some(fact => weatherConflict(fact) && !futureRain(fact));
    if ((dryWithoutHazards || dryBeforeRain) && measuredHumidity) {
        complements.push({topic: 'humidity', text: '습도 ' + Math.round(input.reh) + '%'});
    }
    fillRows(selected, complements, skyFresh);

    // Freeze ranked facts and their complements before using the spare slot.
    // A shorter night forecast deadline must never enable a new sky prefix.
    const [lead, second] = selected;
    if (lead && (!second || second.topic === 'range') &&
        lead.topic !== 'temperature-risk' && lead.topic !== 'swing' &&
        !(warning && warning.blocks.has('temperature-risk'))) {
        const outlook = nightOutlook(input, now, degrees, difference, symbol);
        if (outlook && validUntil(outlook.until) && outlook.text !== lead.text) {
            const text = nightTextWithHigh(outlook, input, lead, degrees);
            selected[1] = {kind: 'thermal', id: 'kr:' + input.date + ':night:' + outlook.key, text};
            expiresAt = Math.min(expiresAt, Math.floor(outlook.until / 1000));
        }
    }
    // A spare row requires two supported, unused facts and never displaces a primary.
    if (selected.length < 2 && !warning && dryWithoutHazards && !precipitationEvent &&
        !candidates.some(weatherConflict)) {
        const used = new Set(selected.reduce((topics, row) => topics.concat(row.topic, row.usedTopics || []), []));
        const possibilities = [];
        if (skyFresh && !used.has('sky')) possibilities.push({kind:'weather', topic:'sky', measuredSky:true,
            text:res.__(measuredSkyLabel), until:skyUntil});
        if (feels !== undefined && Math.abs(feels - t) >= 2 && !used.has('temperature-risk') &&
            !used.has('swing')) possibilities.push({...thermal(feels, 'feels', 'LOC_FEELS_LIKE'),
                text:thermal(feels, 'feels', 'LOC_FEELS_LIKE').render()});
        if (delta && !used.has('comparison')) possibilities.push({...delta, text:delta.render()});
        const initialCount = selected.length;
        for (const candidate of possibilities) {
            const matches = complements.filter(fact => !used.has(fact.topic) && fact.topic !== candidate.topic);
            for (const fact of matches) {
                if (fact.topic === 'humidity' && !(candidate.topic === 'sky' || candidate.topic === 'comparison' || candidate.key === 'feels')) continue;
                const text = candidate.zero ? fact.text + ', ' + candidate.text : candidate.text + ', ' + fact.text;
                if (Array.from(text).length > MAX_ROW_LENGTH) continue;
                selected.push({...candidate, id:['kr', input.date, candidate.topic, candidate.key].filter(Boolean).join(':'), text,
                    usedTopics:[fact.topic]});
                break;
            }
            if (selected.length > initialCount) break;
        }
    }
    selected.forEach((fact, index) => {
        const row = rows[index];
        output[row] = fact.text;
        output[row + 'Meta'] = {kind: fact.kind, id: fact.id, validFrom, expiresAt};
    });
    return output;
}

function isoDate(date) {
    return date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6);
}

function termForDate(input, now) {
    if (!eligible(input, now) || input.warningCoverage !== true) return null;
    const year = require('./solarTerms/calendar').readYear(Number(input.date.slice(0, 4)));
    return year && year.terms.find(term => term && term.date === isoDate(input.date));
}

// undefined means no ranked fields. Any malformed or expired pair is immediately stale.
function remainingSeconds(current, now) {
    if (!current) return undefined;
    const present = rows.map(row => Object.prototype.hasOwnProperty.call(current, row) ||
        Object.prototype.hasOwnProperty.call(current, row + 'Meta'));
    if (!present.some(Boolean)) return undefined;
    if (!present[0]) return 0;
    const first = current.summary1stMeta;
    for (const [i, row] of rows.entries()) {
        if (!present[i]) continue;
        const meta = current[row + 'Meta'];
        if (typeof current[row] !== 'string' || !current[row].trim() ||
            !meta || !kinds.has(meta.kind) || typeof meta.id !== 'string' || !meta.id.trim() ||
            !Number.isSafeInteger(meta.validFrom) || !Number.isSafeInteger(meta.expiresAt) ||
            meta.validFrom < 0 || meta.validFrom * 1000 > now || meta.expiresAt <= meta.validFrom ||
            meta.expiresAt - meta.validFrom > MAX_LIFETIME ||
            meta.validFrom !== first.validFrom || meta.expiresAt !== first.expiresAt) return 0;
    }
    const day = forecast.date(first.validFrom * 1000);
    const midnight = forecast.timestamp(day + '0000') + 24 * HOUR;
    return Math.max(0, Math.floor((Math.min(first.expiresAt * 1000, midnight) - now) / 1000));
}

module.exports = {capture, clear, remainingSeconds, select, termForDate};
