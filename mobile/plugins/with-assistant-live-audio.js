const {
  withProjectBuildGradle,
  withAndroidManifest,
} = require("expo/config-plugins");

// RNAA 1.0.2 requests AGP 7.2.2 in its own buildscript. Resolve that request to
// Expo's already-loaded AGP, without modifying the dependency or app toolchain.
const alignment = `// Contexify live audio: use the host Android plugin
subprojects { audioProject ->
  if (audioProject.name == 'react-native-audio-api') {
    audioProject.buildscript.configurations.configureEach { configuration ->
      if (configuration.name == 'classpath') {
        configuration.resolutionStrategy.eachDependency { dependency ->
          if (dependency.requested.group == 'com.android.tools.build' && dependency.requested.name == 'gradle') {
            dependency.useVersion(com.android.Version.ANDROID_GRADLE_PLUGIN_VERSION)
          }
        }
      }
    }
    audioProject.afterEvaluate {
      def android = audioProject.extensions.getByName('android')
      if (System.getProperty('os.name').toLowerCase().startsWith('windows')) {
        // Keep Ninja object paths below the Windows path limit. No vendor files
        // or machine-wide long-path/registry settings are modified.
        android.externalNativeBuild.cmake.buildStagingDirectory = new File(rootProject.projectDir, '.cxx/live-audio')
        android.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_OBJECT_PATH_MAX=240')
      }
      // Gradle invokes Ninja directly, so CMAKE_BUILD_PARALLEL_LEVEL alone does
      // not bound compiler processes. Honor the caller's explicit build budget.
      def jobs = System.getenv('CMAKE_BUILD_PARALLEL_LEVEL')
      if (jobs != null) {
        if (!(jobs ==~ '[1-9][0-9]?')) throw new GradleException('Invalid C++ job limit')
        android.defaultConfig.externalNativeBuild.cmake.arguments.addAll([
          '-DCMAKE_JOB_POOLS=assistant_compile=' + jobs + ';assistant_link=1',
          '-DCMAKE_JOB_POOL_COMPILE=assistant_compile',
          '-DCMAKE_JOB_POOL_LINK=assistant_link'
        ])
      }
    }
  }
}
`;

module.exports = function withAssistantLiveAudio(
  config,
  { enabled = false } = {},
) {
  if (enabled)
    config = withAndroidManifest(config, (mod) => {
      const permissions = (mod.modResults.manifest["uses-permission"] ??= []);
      const existing = permissions.find(
        (entry) =>
          entry.$?.["android:name"] ===
          "android.permission.SYSTEM_ALERT_WINDOW",
      );
      // A previous non-Live prebuild may have left a merger removal directive.
      if (existing) delete existing.$["tools:node"];
      else
        permissions.push({
          $: { "android:name": "android.permission.SYSTEM_ALERT_WINDOW" },
        });
      return mod;
    });
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy")
      throw Error("Unsupported Android Gradle language for live audio.");
    if (!mod.modResults.contents.includes(alignment))
      mod.modResults.contents += `\n${alignment}`;
    return mod;
  });
};
