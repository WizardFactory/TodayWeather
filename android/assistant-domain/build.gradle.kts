plugins {
    alias(libs.plugins.kotlin.jvm)
}

kotlin {
    jvmToolchain(17)
}

val shared = rootProject.file("../services/weather-assistant")
tasks.processResources {
    from(shared.resolve("src/policy/policy-v1.json")) {
        into("tw-assistant")
    }
}
tasks.processTestResources {
    from(shared.resolve("fixtures")) {
        include("policy-time.json", "policy-decisions.json", "weather-wire.json", "domestic-midnight.json", "public-lookup-privacy.json", "locations.json", "presentation-links.json")
    }
    from(rootProject.file("../server/test/offline/fixtures/overseas-hourly-evidence.json"))
}

dependencies {
    api(project(":core-domain"))
    testImplementation(libs.kotlin.test)
    testImplementation(libs.kotlinx.coroutines.test)
}
