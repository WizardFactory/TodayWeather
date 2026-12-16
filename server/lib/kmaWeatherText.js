'use strict';

const languages = ['ko', 'en', 'es', 'ja', 'de', 'pt', 'fr'];

// Keep the Korean source forms legible. Only the lookup key removes whitespace.
const observations = [
    ['맑음', 'Clear', 'Despejado', '快晴', 'Klar', 'Céu limpo', 'Dégagé'],
    ['흐림', 'Cloudy', 'Cubierto', '曇り', 'Bedeckt', 'Encoberto', 'Couvert'],
    ['구름많음', 'Mostly cloudy', 'Muy nuboso', '雲が多い', 'Stark bewölkt', 'Muito nublado', 'Très nuageux'],
    ['박무', 'Mist', 'Neblina', 'もや', 'Feuchter Dunst', 'Neblina', 'Brume'],
    ['약한 비 연속적', 'Persistent light rain', 'Lluvia débil continua', '弱い雨が続く', 'Anhaltender leichter Regen', 'Chuva fraca contínua', 'Pluie faible continue'],
    ['비 끝', 'Rain has stopped', 'Fin de la lluvia', '雨は止んだ', 'Regen aufgehört', 'Fim da chuva', 'Fin de la pluie'],
    ['약한 비 단속적', 'Intermittent light rain', 'Lluvia débil intermitente', '断続的に弱い雨', 'Zeitweise leichter Regen', 'Chuva fraca intermitente', 'Pluie faible intermittente'],
    ['안개 변화없음', 'Steady fog', 'Niebla sin cambios', '霧の濃さに変化なし', 'Unveränderter Nebel', 'Nevoeiro sem alteração', 'Brouillard stable'],
    ['안개 짙어짐', 'Thickening fog', 'Niebla cada vez más densa', '霧が濃くなる', 'Zunehmend dichter Nebel', 'Nevoeiro a ficar mais denso', 'Brouillard qui s’épaissit'],
    ['안개 끝', 'Fog has lifted', 'Niebla disipada', '霧が解消', 'Nebel aufgelöst', 'Nevoeiro dissipado', 'Brouillard dissipé'],
    ['연무', 'Haze', 'Calima', '煙霧', 'Trockener Dunst', 'Bruma seca', 'Brume sèche'],
    ['진눈깨비 끝', 'Sleet has stopped', 'Fin del aguanieve', 'みぞれは止んだ', 'Schneeregen aufgehört', 'Fim da chuva com neve', 'Fin de la neige mêlée de pluie'],
    ['약한 눈 연속적', 'Persistent light snow', 'Nevada débil continua', '弱い雪が続く', 'Anhaltender leichter Schneefall', 'Neve fraca contínua', 'Neige faible continue'],
    ['강한 진눈깨비', 'Heavy sleet', 'Aguanieve intensa', '強いみぞれ', 'Starker Schneeregen', 'Chuva intensa com neve', 'Neige et pluie mêlées fortes'],
    ['이슬비 끝', 'Drizzle has stopped', 'Fin de la llovizna', '霧雨は止んだ', 'Nieselregen aufgehört', 'Fim da garoa', 'Fin de la bruine'],
    ['약한 소낙눈', 'Light snow showers', 'Chubascos débiles de nieve', '弱いしゅう雪', 'Leichte Schneeschauer', 'Pancadas fracas de neve', 'Faibles averses de neige'],
    ['소낙눈 끝', 'Snow showers have stopped', 'Fin de los chubascos de nieve', 'しゅう雪は止んだ', 'Schneeschauer aufgehört', 'Fim das pancadas de neve', 'Fin des averses de neige'],
    ['약한 눈 단속적', 'Intermittent light snow', 'Nevada débil intermitente', '断続的に弱い雪', 'Zeitweise leichter Schneefall', 'Neve fraca intermitente', 'Neige faible intermittente'],
    ['보통 눈 연속적', 'Persistent moderate snow', 'Nevada moderada continua', '並の雪が続く', 'Anhaltender mäßiger Schneefall', 'Neve moderada contínua', 'Neige modérée continue'],
    ['약한 진눈깨비', 'Light sleet', 'Aguanieve débil', '弱いみぞれ', 'Leichter Schneeregen', 'Chuva fraca com neve', 'Neige et pluie mêlées faibles'],
    ['눈 끝', 'Snow has stopped', 'Fin de la nevada', '雪は止んだ', 'Schneefall aufgehört', 'Fim da neve', 'Fin de la neige'],
    ['약한 싸락눈', 'Light snow pellets', 'Nieve granulada débil', '弱い霰', 'Leichter Schneegriesel', 'Grãos de neve fracos', 'Faible neige roulée'],
    ['황사', 'Yellow dust', 'Polvo asiático', '黄砂', 'Asiatischer Staub', 'Poeira asiática', 'Poussière asiatique'],
    ['강한 소낙눈', 'Heavy snow showers', 'Chubascos intensos de nieve', '強いしゅう雪', 'Starke Schneeschauer', 'Pancadas fortes de neve', 'Fortes averses de neige'],
    ['안개 엷어짐', 'Thinning fog', 'Niebla en disminución', '霧が薄くなる', 'Nachlassender Nebel', 'Nevoeiro a diminuir', 'Brouillard qui se dissipe'],
    ['강한 이슬비 연속적', 'Persistent heavy drizzle', 'Llovizna intensa continua', '強い霧雨が続く', 'Anhaltender starker Nieselregen', 'Garoa forte contínua', 'Bruine forte continue'],
    ['약한 이슬비 단속적', 'Intermittent light drizzle', 'Llovizna débil intermitente', '断続的に弱い霧雨', 'Zeitweise leichter Nieselregen', 'Garoa fraca intermitente', 'Bruine faible intermittente'],
    ['강한 이슬비 단속적', 'Intermittent heavy drizzle', 'Llovizna intensa intermitente', '断続的に強い霧雨', 'Zeitweise starker Nieselregen', 'Garoa forte intermitente', 'Bruine forte intermittente'],
    ['약한 이슬비 연속적', 'Persistent light drizzle', 'Llovizna débil continua', '弱い霧雨が続く', 'Anhaltender leichter Nieselregen', 'Garoa fraca contínua', 'Bruine faible continue'],
    ['보통 비 연속적', 'Persistent moderate rain', 'Lluvia moderada continua', '並の雨が続く', 'Anhaltender mäßiger Regen', 'Chuva moderada contínua', 'Pluie modérée continue'],
    ['보통 이슬비 단속적', 'Intermittent moderate drizzle', 'Llovizna moderada intermitente', '断続的に並の霧雨', 'Zeitweise mäßiger Nieselregen', 'Garoa moderada intermitente', 'Bruine modérée intermittente'],
    ['보통 비 단속적', 'Intermittent moderate rain', 'Lluvia moderada intermitente', '断続的に並の雨', 'Zeitweise mäßiger Regen', 'Chuva moderada intermitente', 'Pluie modérée intermittente'],
    ['약한 천둥번개, 비', 'Weak thunderstorm with rain', 'Tormenta débil con lluvia', '弱い雷と雨', 'Schwaches Gewitter mit Regen', 'Trovoada fraca com chuva', 'Faible orage avec pluie'],
    ['천둥번개 끝, 강한 비', 'Thunderstorm ended, heavy rain continues', 'Fin de la tormenta, continúa la lluvia intensa', '雷はやみ、強い雨が続く', 'Gewitter vorbei, weiterhin starker Regen', 'Fim da trovoada, chuva forte continua', 'Orage terminé, forte pluie persistante'],
    ['천둥번개 끝', 'Thunderstorm has ended', 'Fin de la tormenta', '雷はやんだ', 'Gewitter vorbei', 'Fim da trovoada', 'Fin de l’orage'],
    ['천둥번개 끝, 약한 비', 'Thunderstorm ended, light rain continues', 'Fin de la tormenta, continúa la lluvia débil', '雷はやみ、弱い雨が続く', 'Gewitter vorbei, weiterhin leichter Regen', 'Fim da trovoada, chuva fraca continua', 'Orage terminé, faible pluie persistante'],
    ['소나기 끝', 'Rain showers have stopped', 'Fin de los chubascos', 'にわか雨は止んだ', 'Regenschauer aufgehört', 'Fim das pancadas de chuva', 'Fin des averses'],
    ['보통 이슬비 연속적', 'Persistent moderate drizzle', 'Llovizna moderada continua', '並の霧雨が続く', 'Anhaltender mäßiger Nieselregen', 'Garoa moderada contínua', 'Bruine modérée continue'],
    ['약한 소나기', 'Light rain showers', 'Chubascos débiles', '弱いにわか雨', 'Leichte Regenschauer', 'Pancadas fracas de chuva', 'Faibles averses'],
    ['강한 비 연속적', 'Persistent heavy rain', 'Lluvia intensa continua', '強い雨が続く', 'Anhaltender starker Regen', 'Chuva forte contínua', 'Pluie forte continue'],
    ['보통 소나기', 'Moderate rain showers', 'Chubascos moderados', '並のにわか雨', 'Mäßige Regenschauer', 'Pancadas moderadas de chuva', 'Averses modérées'],
    ['천둥번개, 강수없음', 'Thunderstorm without precipitation', 'Tormenta sin precipitación', '雷、降水なし', 'Gewitter ohne Niederschlag', 'Trovoada sem precipitação', 'Orage sans précipitations'],
    ['강한 비 단속적', 'Intermittent heavy rain', 'Lluvia intensa intermitente', '断続的に強い雨', 'Zeitweise starker Regen', 'Chuva forte intermitente', 'Pluie forte intermittente'],
    ['강한 소나기', 'Heavy rain showers', 'Chubascos intensos', '強いにわか雨', 'Starke Regenschauer', 'Pancadas fortes de chuva', 'Fortes averses'],
    ['얼음싸라기', 'Ice pellets', 'Gránulos de hielo', '凍雨', 'Eiskörner', 'Grãos de gelo', 'Granules de glace']
];

function observationKey(raw) {
    return typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
}

const observedByKey = new Map(observations.map(row => [observationKey(row[0]), row]));

function language(locale) {
    return typeof locale === 'string' && /^[a-z]{2}(?:[-_][a-z0-9]{2,8})*$/i.test(locale) ?
        locale.toLowerCase().split(/[-_]/)[0] : '';
}

function observation(raw, locale) {
    const row = observedByKey.get(observationKey(raw));
    return (row && row[languages.indexOf(language(locale))]) || null;
}

function periodForHour(hour) {
    if (hour < 6) return 'dawn';
    if (hour < 10) return 'morningCommute';
    if (hour < 12) return 'morning';
    if (hour < 17) return 'afternoon';
    if (hour < 20) return 'eveningCommute';
    return 'night';
}

const periods = ['dawn', 'morningCommute', 'morning', 'afternoon', 'eveningCommute', 'night'];
const clock = hour => String(hour).padStart(2, '0') + ':00';
const iberianClock = hour => hour === 1 ? '1:00' : clock(hour);
const portugueseAt = text => text.replace(/^a/, 'à');
const templates = {
    ko: {
        pty: ['비', '비/눈', '눈', '소나기', '빗방울', '빗방울/눈날림', '눈날림'],
        periods: ['새벽', '출근길', '오전', '오후', '퇴근길', '밤'],
        tomorrow: text => '내일 ' + text,
        clock: hour => hour + '시',
        start: (wet, at) => `${at}부터 ${wet}`,
        end: (wet, at) => `${wet}, ${at}까지`,
        pause: (wet, at) => `${wet}, ${at}쯤 잠시 그침`,
        intermittent(wet) {
            const name = wet.replace('/', '과 ').replace('비과 ', '비와 ');
            const finalConsonant = (name.charCodeAt(name.length - 1) - 0xac00) % 28;
            return name + (finalConsonant ? '이' : '가') + ' 오락가락';
        },
        resumption: (wet, at, resume, _nextStop, _nextReturn, observed) => observed ?
            `${observed} ${at} 그침, ${resume} 재개` : `${at} 그침, ${resume} 다시 ${wet}`,
        period: (wet, at, again) => at + (again ? ' 다시 ' : ' ') + wet,
        allDay: wet => '종일 ' + wet
    },
    en: {
        pty: ['Rain', 'Rain and snow', 'Snow', 'Showers', 'Raindrops', 'Raindrops and flurries', 'Flurries'],
        periods: ['in the early morning', 'during the morning commute', 'in the morning', 'in the afternoon', 'during the evening commute', 'at night'],
        tomorrow: text => text + ' tomorrow',
        clock,
        start: (wet, at) => `${wet} from ${at}`,
        end: (wet, at) => `${wet} until ${at}`,
        pause: (wet, at) => `${wet}, brief pause around ${at}`,
        intermittent: wet => wet + ' on and off',
        resumption: (wet, at, resume) => `Dry from ${at}, ${wet.toLowerCase()} again at ${resume}`,
        period: (wet, at, again) => `${wet}${again ? ' again' : ''} ${at}`,
        allDay: wet => wet + ' all day',
        join: '. '
    },
    es: {
        pty: ['Lluvia', 'Lluvia y nieve', 'Nieve', 'Chubascos', 'Gotas de lluvia', 'Gotas de lluvia y copos', 'Copos de nieve'],
        periods: ['de madrugada', 'en el trayecto matutino', 'por la mañana', 'por la tarde', 'en el trayecto de vuelta', 'por la noche'],
        tomorrow: (text, coarse) => coarse ? 'mañana ' + text : text,
        clock: hour => (hour === 1 ? 'la ' : 'las ') + iberianClock(hour),
        start: (wet, at, tomorrow) => `${wet} desde ${tomorrow ? 'mañana a ' : ''}${at}`,
        end: (wet, at, tomorrow) => `${wet} hasta ${tomorrow ? 'mañana a ' : ''}${at}`,
        pause: (wet, at, tomorrow) => `${wet}, breve pausa ${tomorrow ? 'mañana ' : ''}hacia ${at}`,
        intermittent: wet => wet + ' a intervalos',
        resumption: (wet, at, resume, nextStop, nextReturn) =>
            `Cese ${nextStop ? 'mañana ' : ''}a ${at}, ${wet.toLowerCase()} de nuevo ${nextReturn ? 'mañana ' : ''}a ${resume}`,
        period: (wet, at, again) => `${wet}${again ? ' de nuevo' : ''} ${at}`,
        allDay: wet => wet + ' todo el día',
        join: '. '
    },
    ja: {
        pty: ['雨', '雨と雪', '雪', 'にわか雨', 'ぽつぽつ雨', 'ぽつぽつ雨と小雪', 'ちらつく雪'],
        periods: ['明け方', '朝の通勤時間帯', '午前', '午後', '夕方の帰宅時間帯', '夜'],
        tomorrow: text => '明日' + text,
        clock: hour => hour + '時',
        start: (wet, at) => `${at}から${wet}`,
        end: (wet, at) => `${at}まで${wet}`,
        pause: (wet, at) => `${wet}、${at}頃に一時やむ`,
        intermittent: wet => `断続的に${wet}`,
        resumption: (wet, at, resume) => `${at}にやみ、${resume}に再び${wet}`,
        period: (wet, at, again) => at + 'は' + (again ? '再び' : '') + wet,
        allDay: wet => '一日中' + wet,
        join: '、'
    },
    de: {
        pty: ['Regen', 'Regen und Schnee', 'Schnee', 'Regenschauer', 'Regentropfen', 'Regentropfen und Schneeflocken', 'Schneeflocken'],
        periods: ['in den frühen Morgenstunden', 'im morgendlichen Berufsverkehr', 'am Vormittag', 'am Nachmittag', 'im Feierabendverkehr', 'nachts'],
        tomorrow: text => 'morgen ' + text,
        clock,
        start: (wet, at) => `${wet} ab ${at} Uhr`,
        end: (wet, at) => `${wet} bis ${at} Uhr`,
        pause: (wet, at) => `${wet}, kurze Pause gegen ${at} Uhr`,
        intermittent: wet => 'Zeitweise ' + wet,
        resumption: (wet, at, resume) => `Ende um ${at} Uhr, ab ${resume} Uhr erneut ${wet}`,
        period: (wet, at, again) => `${again ? 'Erneut ' : ''}${wet} ${at}`,
        allDay: wet => 'Den ganzen Tag ' + wet,
        join: '. '
    },
    pt: {
        pty: ['Chuva', 'Chuva e neve', 'Neve', 'Pancadas de chuva', 'Gotas de chuva', 'Gotas de chuva e flocos de neve', 'Flocos de neve'],
        periods: ['de madrugada', 'no trajeto da manhã', 'pela manhã', 'à tarde', 'no trajeto de volta', 'à noite'],
        tomorrow: (text, coarse) => coarse ? 'amanhã ' + text : text + ' de amanhã',
        clock: hour => (hour === 1 ? 'a ' : 'as ') + iberianClock(hour),
        start: (wet, at) => `${wet} a partir d${at}`,
        end: (wet, at) => `${wet} até ${portugueseAt(at)}`,
        pause: (wet, at) => `${wet}, breve pausa por volta d${at}`,
        intermittent: wet => wet + ' com intervalos',
        resumption: (wet, at, resume) => `Pausa a partir d${at}, ${wet.toLowerCase()} de novo a partir d${resume}`,
        period: (wet, at, again) => `${wet}${again ? ' de novo' : ''} ${at}`,
        allDay: wet => wet + ' o dia inteiro',
        join: '. '
    },
    fr: {
        pty: ['Pluie', 'Pluie et neige', 'Neige', 'Averses', 'Gouttes de pluie', 'Gouttes de pluie et flocons', 'Flocons de neige'],
        periods: ['en fin de nuit', 'sur le trajet du matin', 'dans la matinée', 'dans l’après-midi', 'sur le trajet du retour', 'dans la soirée'],
        tomorrow: (text, coarse) => coarse ? 'demain ' + text : text + ' demain',
        clock: hour => hour + ' h',
        start: (wet, at) => `${wet} à partir de ${at}`,
        end: (wet, at) => `${wet} jusqu’à ${at}`,
        pause: (wet, at) => `${wet}, courte pause vers ${at}`,
        intermittent: wet => wet + ' par intermittence',
        resumption: (wet, at, resume) => `Arrêt à ${at}, reprise à ${resume} (${wet.toLowerCase()})`,
        period: (wet, at, again) => `${wet}${again ? ' de retour' : ''} ${at}`,
        allDay: wet => wet + ' toute la journée',
        join: '. '
    }
};

function timeText(when, locale, coarse) {
    if (!when || !Number.isInteger(when.hour) || when.hour < 0 || when.hour > 23) return null;
    const text = coarse ? locale.periods[periods.indexOf(when.period || periodForHour(when.hour))] : locale.clock(when.hour);
    return text && when.tomorrow ? locale.tomorrow(text, coarse) : text;
}

function pattern(kind, values, locale) {
    const lang = language(locale);
    if (!languages.includes(lang) || !values) return null;
    const t = templates[lang];
    const label = t.pty[values.pty - 1];
    if (!Number.isInteger(values.pty) || !label) return null;
    const observed = lang === 'ko' && values.label;
    const wet = observed && (kind === 'end' || kind === 'pause') ? observed : label;
    switch (kind) {
        case 'ongoing': return wet;
        case 'allDay': return t.allDay(wet);
        case 'intermittent': return t.intermittent(wet);
        case 'start':
        case 'end':
        case 'pause':
        case 'resumption':
        case 'period': {
            const at = timeText(values.at, t, kind === 'period');
            if (!at) return null;
            if (kind === 'period') {
                if (!values.first) return t.period(wet, at, lang === 'ko' && values.again);
                const first = timeText(values.first, t, true);
                const firstWet = t.pty[values.first.pty - 1];
                if (!first || !firstWet) return null;
                return t.period(firstWet, first, false) + (t.join || ', ') + t.period(wet, at, values.again);
            }
            if (kind === 'resumption') {
                const resume = timeText(values.resume, t, false);
                return resume ? t.resumption(wet, at, resume, values.at.tomorrow, values.resume.tomorrow, observed) : null;
            }
            return t[kind](wet, at, values.at.tomorrow);
        }
        default: return null;
    }
}

module.exports = {observation, observationKey, pattern, periodForHour};
