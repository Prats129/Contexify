// Native wake/live-audio work is Android-first. Keep existing Apple builds
// independent of these integrations until their separate iOS acceptance.
module.exports = {
  dependencies: {
    "@siteed/sherpa-onnx.rn": { platforms: { ios: null } },
    "react-native-audio-api": { platforms: { ios: null } },
  },
};
