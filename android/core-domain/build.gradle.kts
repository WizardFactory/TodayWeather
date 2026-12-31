plugins {
    alias(libs.plugins.kotlin.jvm)
}

kotlin {
    jvmToolchain(17)
}

tasks.test {
    systemProperty("tw.projectDir", projectDir.absolutePath)
    inputs.file(rootProject.file("../server/test/offline/fixtures/overseas-hourly-evidence.json"))
}

dependencies {
    api(project(":core-model"))
    testImplementation(libs.kotlin.test)
}
