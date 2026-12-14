plugins {
    alias(libs.plugins.android)
    alias(libs.plugins.compose)
    alias(libs.plugins.serialization)
    alias(libs.plugins.ksp)
}
val firebaseConfigured = !providers.gradleProperty("withoutFirebase").isPresent && file("google-services.json").isFile
if (firebaseConfigured) apply(plugin = "com.google.gms.google-services")
fun signingValue(property: String, environment: String) = providers.gradleProperty(property).orElse(providers.environmentVariable(environment)).orNull
val releaseStore = signingValue("releaseStoreFile", "ROOM_CLIMATE_STORE_FILE")
android {
    namespace = "dev.roomclimate"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    defaultConfig {
        applicationId = "dev.roomclimate"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("boolean", "FCM_ENABLED", firebaseConfigured.toString())
        manifestPlaceholders["fcmAutoInit"] = firebaseConfigured.toString()
    }
    signingConfigs {
        if (releaseStore != null) create("externalRelease") {
            storeFile = file(releaseStore)
            storePassword = signingValue("releaseStorePassword", "ROOM_CLIMATE_STORE_PASSWORD")
            keyAlias = signingValue("releaseKeyAlias", "ROOM_CLIMATE_KEY_ALIAS")
            keyPassword = signingValue("releaseKeyPassword", "ROOM_CLIMATE_KEY_PASSWORD")
        }
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug"; versionNameSuffix = "-debug" }
        release {
            isMinifyEnabled = false
            if (releaseStore != null) signingConfig = signingConfigs.getByName("externalRelease")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    testOptions { unitTests.all { it.systemProperty("contractsDir", rootProject.file("../contracts").absolutePath) } }
    lint { abortOnError = true; checkReleaseBuilds = true }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
ksp { arg("room.schemaLocation", "$projectDir/schemas") }
dependencyLocking { lockAllConfigurations() }
dependencies {
    implementation(libs.maplibre)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.tooling.preview); debugImplementation(libs.compose.tooling)
    implementation(libs.compose.ui); implementation(libs.compose.foundation); implementation(libs.compose.material3)
    implementation(libs.activity.compose); implementation(libs.lifecycle.viewmodel); implementation(libs.lifecycle.runtime)
    implementation(libs.room.runtime); implementation(libs.room.ktx); ksp(libs.room.compiler)
    implementation(libs.work); implementation(libs.datastore)
    implementation(libs.coroutines); implementation(libs.coroutines.tasks); implementation(libs.serialization)
    implementation(libs.okhttp); implementation(libs.location); implementation(libs.core)
    implementation(platform(libs.firebase.bom)); implementation(libs.firebase.messaging)
    testImplementation(libs.junit); testImplementation(libs.mockwebserver); testImplementation(libs.coroutines.test)
}
