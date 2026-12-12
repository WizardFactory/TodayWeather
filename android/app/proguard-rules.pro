# R8 rules of the release build (app/build.gradle.kts). Libraries ship their own consumer rules, and AGP keeps the
# manifest's components; add a rule here only for something this app's code reaches by name or reflection.

# Play Review KTX 2.0.2 references this absent annotation on its generated success callback parameter.
-dontwarn com.google.android.gms.common.annotation.NoNullnessRewrite
