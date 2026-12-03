# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# El plugin de vídeo se instancia por nombre desde Rust (JNI) y sus métodos se
# localizan por reflexión. Sin estas reglas R8 los renombra en release y el
# reproductor deja de existir.
-keep class app.cinevia.desktop.CineviaPlayerPlugin { *; }
-keep class app.cinevia.desktop.TorrentService { *; }
-keep class app.cinevia.desktop.MainActivity { *; }
-keepclassmembers class app.cinevia.desktop.CineviaPlayerPlugin {
    @app.tauri.annotation.Command <methods>;
}
