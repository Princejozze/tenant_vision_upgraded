# Keep rules for the release build (isMinifyEnabled = true).
#
# R8 removes any class it cannot see a reference to. Everything below is
# reached by name at runtime — from the Flutter engine, from a plugin's
# generated registrant, or over the method channel — so R8 cannot see the
# reference and would strip it. The failure then happens on the user's phone,
# not in the build, which is why these are worth being explicit about.

# ---- Flutter engine and embedding ------------------------------------------
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }

# ---- flutter_local_notifications -------------------------------------------
# Scheduled notifications are rebuilt from a serialised payload after a reboot,
# through Gson, which reads the field names by reflection.
-keep class com.dexterous.** { *; }
-keepattributes *Annotation*
-keepattributes Signature
-dontwarn com.google.gson.**
-keep class * extends com.google.gson.TypeAdapter
-keep class com.google.gson.reflect.TypeToken { *; }
-keep class * extends com.google.gson.reflect.TypeToken

# ---- Core library desugaring ------------------------------------------------
-dontwarn java.lang.invoke.**
-dontwarn **$$Lambda$*

# ---- Play Core -------------------------------------------------------------
# The Flutter embedding references the deferred-components API even when the
# app does not use it, so R8 warns about classes that are simply not present.
-dontwarn com.google.android.play.core.**

# ---- Kotlin ----------------------------------------------------------------
-keep class kotlin.Metadata { *; }
-dontwarn kotlin.**
