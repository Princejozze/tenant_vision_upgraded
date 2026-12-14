import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
    // No google-services plugin: this app authenticates and stores through
    // Supabase, and nothing here depends on Firebase. The plugin was left over
    // from the Flutter template and, after the rename to com.glsdyness.tenantvision,
    // it failed the build looking for that package in google-services.json.
}

// Release signing, read from android/key.properties — a file that is NOT in
// git, because it holds the keystore password. When it is absent (a fresh
// clone, CI without secrets, or anyone just running the app) the release build
// falls back to the debug key so `flutter run --release` still works; it simply
// cannot be uploaded to Play. See android/key.properties.example.
val keystoreProperties = Properties().apply {
    val f = rootProject.file("key.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
val hasReleaseKey = keystoreProperties.getProperty("storeFile") != null

android {
    namespace = "com.glsdyness.tenantvision"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
        isCoreLibraryDesugaringEnabled = true
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_11.toString()
    }

    defaultConfig {
        applicationId = "com.glsdyness.tenantvision"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion

        // Both come from `version:` in pubspec.yaml — 1.0.0+1 means versionName
        // 1.0.0 and versionCode 1. Play rejects an upload whose versionCode it
        // has already seen, so the number after the + goes up every release.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        multiDexEnabled = true

        // No abiFilters. The four-way list was here to force one universal APK,
        // but an App Bundle is what Play takes, and it splits by ABI itself so
        // each phone downloads only its own machine code. Pinning the list here
        // just puts x86 libraries — which no phone runs — into the upload.
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName(if (hasReleaseKey) "release" else "debug")

            // R8 shrinks and obfuscates. The Flutter engine and the plugins
            // that reach Dart through reflection are kept by the rules in
            // proguard-rules.pro; without them the release build compiles and
            // then crashes at runtime, which is the worst way to find out.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    // Native libraries are stored uncompressed and page-mapped straight out of
    // the APK. Required from Android 6 up, and it makes the install smaller.
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

dependencies {
    implementation("androidx.multidex:multidex:2.0.1")
    // 2.1.4 is the floor flutter_local_notifications asks for; below it the
    // build fails at checkDebugAarMetadata rather than at runtime.
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}

flutter {
    source = "../.."
}
