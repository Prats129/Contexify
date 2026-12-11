const base = require("./app.json").expo;

module.exports = () => {
  const verification = process.env.APP_VARIANT === "assistant-verification";
  const testEntry = process.env.EXPO_PUBLIC_ASSISTANT_NATIVE_TEST === "true";
  const execution =
    process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true";
  const volumeTest = process.env.APP_VARIANT === "assistant-volume-test";
  const liveAudioEnabled =
    !verification && process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true";
  const liveAndroid = liveAudioEnabled
    ? {
        ...base.android,
        blockedPermissions: (base.android.blockedPermissions ?? []).filter(
          (permission) =>
            permission !== "android.permission.SYSTEM_ALERT_WINDOW",
        ),
      }
    : base.android;
  const platformPlugin = [
    "./plugins/with-assistant-platform",
    {
      enabled: volumeTest && execution,
      voiceEnabled:
        (verification || volumeTest) &&
        process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true",
    },
  ];
  const plugins = [
    ...base.plugins,
    [
      "react-native-audio-api",
      {
        iosBackgroundMode: false,
        androidForegroundService: liveAudioEnabled,
        androidFSTypes: ["microphone"],
        androidFSStopWithTask: true,
        androidPermissions: [
          "android.permission.RECORD_AUDIO",
          "android.permission.MODIFY_AUDIO_SETTINGS",
          ...(liveAudioEnabled
            ? [
                "android.permission.FOREGROUND_SERVICE",
                "android.permission.FOREGROUND_SERVICE_MICROPHONE",
                "android.permission.POST_NOTIFICATIONS",
              ]
            : []),
        ],
        enableFFmpeg: false,
        disableStaticExternalLibs: true,
      },
    ],
    ["./plugins/with-assistant-live-audio", { enabled: liveAudioEnabled }],
    [
      "./plugins/with-assistant-execution",
      { enabled: volumeTest && execution },
    ],
    platformPlugin,
    [
      "./plugins/with-assistant-wake",
      {
        enabled:
          volumeTest &&
          execution &&
          process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true",
      },
    ],
  ];
  if (verification !== testEntry) {
    throw new Error(
      "Assistant verification requires both the isolated native variant and test entry point.",
    );
  }
  if (volumeTest) {
    const origin = process.env.ASSISTANT_VOLUME_TEST_API_ORIGIN;
    const url = origin ? new URL(origin) : null;
    const productionApi =
      require("./eas.json").build.production.env.EXPO_PUBLIC_API_URL;
    if (
      !execution ||
      !url ||
      url.protocol !== "https:" ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      origin !== process.env.EXPO_PUBLIC_API_URL ||
      origin === new URL(productionApi).origin
    ) {
      throw new Error(
        "Volume testing requires an explicit, separate HTTPS test API origin and matching public API URL.",
      );
    }
    return {
      ...base,
      name: "Contexify Volume Test",
      scheme: "contexify-volume-test",
      updates: { enabled: false },
      android: {
        ...liveAndroid,
        package: "ai.contexify.app.assistantvolumetest",
        ...(liveAudioEnabled && {
          permissions: [
            ...(liveAndroid.permissions ?? []),
            "android.permission.READ_CONTACTS",
            "android.permission.CALL_PHONE",
          ],
        }),
      },
      ios: {
        ...base.ios,
        bundleIdentifier: "ai.contexify.app.assistantvolumetest",
        infoPlist: {
          ...base.ios.infoPlist,
          NSLocalNetworkUsageDescription:
            "Connect to your selected local test backend while testing Contexify Assistant.",
        },
      },
      plugins: [
        ...plugins.filter(
          (plugin) =>
            (Array.isArray(plugin) ? plugin[0] : plugin) !==
            "@react-native-google-signin/google-signin",
        ),
      ],
    };
  }
  if (!verification) {
    if (execution)
      throw new Error(
        "Assistant execution is restricted to the separate test variant pending device acceptance.",
      );
    return { ...base, android: liveAndroid, plugins };
  }
  if (execution)
    throw new Error(
      "Offline assistant verification cannot enable device actions.",
    );
  return {
    ...base,
    name: "Contexify Assistant Test",
    scheme: "contexify-assistant-test",
    updates: { enabled: false },
    android: {
      ...base.android,
      package: "ai.contexify.app.assistantverification",
      // This test app has no backend, auth flow, file picker or overlay feature.
      blockedPermissions: [
        ...(base.android.blockedPermissions ?? []),
        "android.permission.INTERNET",
        "android.permission.ACCESS_NETWORK_STATE",
        "android.permission.MODIFY_AUDIO_SETTINGS",
        "com.android.alarm.permission.SET_ALARM",
      ],
    },
    ios: {
      ...base.ios,
      bundleIdentifier: "ai.contexify.app.assistantverification",
    },
    plugins: plugins.filter(
      (plugin) =>
        (Array.isArray(plugin) ? plugin[0] : plugin) !==
        "@react-native-google-signin/google-signin",
    ),
  };
};
