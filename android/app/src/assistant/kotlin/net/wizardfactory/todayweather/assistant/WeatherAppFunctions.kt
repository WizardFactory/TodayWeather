package net.wizardfactory.todayweather.assistant

import android.os.Build
import androidx.annotation.RequiresApi
import androidx.appfunctions.AppFunctionDeclaration
import androidx.appfunctions.AppFunctionService
import androidx.appfunctions.AppFunctionServiceEntryPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import net.wizardfactory.todayweather.TodayWeatherApp
import net.wizardfactory.todayweather.core.domain.assistant.AssistantRead
import net.wizardfactory.todayweather.core.domain.assistant.ReadOperation
import net.wizardfactory.todayweather.core.domain.assistant.languages

@RequiresApi(Build.VERSION_CODES.BAKLAVA)
@AppFunctionServiceEntryPoint(serviceName = "WeatherAppFunctionService", appFunctionXmlFileName = "todayweather_functions")
abstract class WeatherAppFunctions : AppFunctionService() {
    private val runtime by lazy { AndroidAssistant.forApp(application as TodayWeatherApp) }

    /**
     * Resolves a public city or landmark. A choice reference expires and identifies only a public place.
     *
     * Examples
     * - en — Find Tokyo Disneyland.
     * - es — Busca Tokyo Disneyland.
     * - ja — 東京ディズニーランドを探して。
     * - de — Finde Tokyo Disneyland.
     * - pt — Encontre a Tokyo Disneyland.
     * - fr — Trouve Tokyo Disneyland.
     * - ko — 도쿄 디즈니랜드를 찾아줘.
     *
     * @param language en, es, ja, de, pt, fr or ko.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun resolve_location(language: String, place: FunctionPlace): FunctionAnswer =
        execute(ReadOperation.LOCATION, language, listOf(place))

    /**
     * Reads weather for a place and time with weather facts, source times and any coverage gaps.
     * Hourly results are individual samples and can have gaps.
     *
     * Examples
     * - en — What's the weather in Seoul now?
     * - es — ¿Qué tiempo hace ahora en Seúl?
     * - ja — 今のソウルの天気は？
     * - de — Wie ist das Wetter gerade in Seoul?
     * - pt — Como está o tempo em Seul agora?
     * - fr — Quel temps fait-il à Séoul en ce moment ?
     * - ko — 지금 서울 날씨 어때?
     *
     * @param language en, es, ja, de, pt, fr or ko.
     * @param view briefing, hourly, daily or life.
     * @param metrics temperature, feels_like, yesterday_delta, wind, uv, pollen, food_safety, sky, warning or precipitation. Omit for view defaults.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun get_weather(
        language: String, place: FunctionPlace, time: FunctionTime, view: String, metrics: List<String>? = null, units: FunctionUnits? = null,
    ): FunctionAnswer = execute(ReadOperation.WEATHER, language, listOf(place), time, view, metrics.orEmpty(), units)

    /**
     * Reads independently supported precipitation type, amount and probability for the requested time.
     *
     * Examples
     * - en — Will it rain in Tokyo tomorrow?
     * - es — ¿Lloverá mañana en Tokio?
     * - ja — 明日の東京は雨が降る？
     * - de — Regnet es morgen in Tokio?
     * - pt — Vai chover em Tóquio amanhã?
     * - fr — Va-t-il pleuvoir à Tokyo demain ?
     * - ko — 내일 도쿄에 비 와?
     *
     * @param language en, es, ja, de, pt, fr or ko.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun get_precipitation(
        language: String, place: FunctionPlace, time: FunctionTime, units: FunctionUnits? = null,
    ): FunctionAnswer = execute(ReadOperation.PRECIPITATION, language, listOf(place), time, units = units)

    /**
     * Reads a supported pollutant, an optional grade on the requested standard, and their source times.
     *
     * Examples
     * - en — What's the PM2.5 level in Seoul?
     * - es — ¿Cuál es el nivel de PM2,5 en Seúl?
     * - ja — 今のソウルのPM2.5は？
     * - de — Wie hoch ist der PM2,5-Wert in Seoul?
     * - pt — Qual é o nível de PM2,5 em Seul?
     * - fr — Quel est le niveau de PM2,5 à Séoul ?
     * - ko — 지금 서울 초미세먼지 농도는?
     *
     * @param language en, es, ja, de, pt, fr or ko.
     * @param pollutant pm25, pm10, aqi, o3, co, no2 or so2.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun get_air_quality(
        language: String, place: FunctionPlace, time: FunctionTime, pollutant: String, units: FunctionUnits? = null,
    ): FunctionAnswer = execute(ReadOperation.AIR, language, listOf(place), time, pollutant, units = units)

    /**
     * Reads weather for an activity and returns an approved action or a reason for abstaining.
     *
     * Examples
     * - en — Do I need an umbrella in Seoul tomorrow?
     * - es — ¿Necesito paraguas mañana en Seúl?
     * - ja — 明日のソウルでは傘がいる？
     * - de — Brauche ich morgen in Seoul einen Schirm?
     * - pt — Preciso de guarda-chuva em Seul amanhã?
     * - fr — Faut-il un parapluie à Séoul demain ?
     * - ko — 내일 서울에서 우산 챙겨야 해?
     *
     * @param language en, es, ja, de, pt, fr or ko.
     * @param activity umbrella, clothing, outdoors, travel, hiking, camping, golf, laundry or car_wash.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun get_activity_advice(
        language: String, place: FunctionPlace, time: FunctionTime, activity: String, units: FunctionUnits? = null,
    ): FunctionAnswer = execute(ReadOperation.ADVICE, language, listOf(place), time, activity, units = units)

    /**
     * Compares weather for two to five places using a shared time request.
     *
     * Examples
     * - en — Will Seoul be warmer than Tokyo tomorrow?
     * - es — ¿Hará más calor mañana en Seúl que en Tokio?
     * - ja — 明日はソウルと東京、どっちが暖かい？
     * - de — Ist Seoul morgen wärmer als Tokio?
     * - pt — Seul estará mais quente que Tóquio amanhã?
     * - fr — Fera-t-il plus chaud demain à Séoul qu’à Tokyo ?
     * - ko — 내일 서울이 도쿄보다 따뜻해?
     *
     * @param language en, es, ja, de, pt, fr or ko.
     * @param criterion temperature, precipitation, air_quality or an activity.
     * @param direction higher or lower for numeric comparisons.
     */
    @AppFunctionDeclaration(isDescribedByKDoc = true)
    suspend fun compare_locations(
        language: String, places: List<FunctionPlace>, time: FunctionTime, criterion: String,
        direction: String? = null, units: FunctionUnits? = null,
    ): FunctionAnswer = execute(ReadOperation.COMPARE, language, places, time, criterion, units = units, direction = direction)

    private suspend fun execute(
        operation: ReadOperation, language: String, places: List<FunctionPlace>, time: FunctionTime? = null,
        selection: String? = null, metrics: List<String> = emptyList(), units: FunctionUnits? = null, direction: String? = null,
    ): FunctionAnswer = withContext(Dispatchers.IO) {
        val request = AssistantRead(operation, language, places.map(FunctionPlace::domain), time?.domain(), selection,
            metrics, direction, runtime.units(units))
        val answer = runtime.engine.read(request)
        val preview = if (request.valid() && answer.status == "permission_required" && places.singleOrNull()?.device != null) {
            AssistantPreviewRequests.create(this@WeatherAppFunctions, request)
        } else null
        answer.toFunctionAnswer(runtime.phrases, language.takeIf { it in languages } ?: "en", preview)
    }
}
