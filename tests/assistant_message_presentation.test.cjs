const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const ts = require("../frontend/node_modules/typescript");
const React = require("../frontend/node_modules/react");
const {
  renderToStaticMarkup,
} = require("../frontend/node_modules/react-dom/server");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");
const core = createTypeScriptLoader()("packages/assistant-core/src/index.ts");

function messageComponent(platform) {
  const host =
    (name) =>
    ({ children }) =>
      React.createElement(name, null, children);
  const native = {
    View: host("rn-view"),
    Text: host("rn-text"),
    TouchableOpacity: host("rn-button"),
    Pressable: host("rn-button"),
    Image: host("rn-image"),
    Modal: () => null,
    StyleSheet: { create: (value) => value },
    Platform: {
      OS: "android",
      select: (values) => values.android ?? values.default,
    },
    Animated: {
      Value: class {
        interpolate() {
          return 0;
        }
      },
      View: host("rn-view"),
    },
  };
  const filename =
    platform === "web"
      ? "frontend/src/components/Chat/MessageItem.tsx"
      : "mobile/src/components/MessageItem.tsx";
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, (name) => {
    if (name === "react") return React;
    if (name === "react/jsx-runtime")
      return require("../frontend/node_modules/react/jsx-runtime");
    if (name === "@contexify/assistant-core") return core;
    if (name === "react-native") return native;
    if (name === "react-icons/lu")
      return new Proxy({}, { get: () => host("fixture-icon") });
    if (name.startsWith("@expo/vector-icons/")) return host("fixture-icon");
    if (name === "expo-haptics" || name === "expo-clipboard") return {};
    if (name === "../theme/colors") return { getAppTheme: () => ({}) };
    throw Error("Unexpected message dependency: " + name);
  });
  return exports.MessageItem;
}

for (const platform of ["web", "android"]) {
  const Component = messageComponent(platform);
  const render = (props) =>
    renderToStaticMarkup(
      React.createElement(Component, {
        role: "assistant",
        origin: "voice",
        theme: {},
        ...props,
      }),
    );
  const action = (id) => ({
    id,
    capability_id: "media_volume.set",
    outcome: "verified",
    evidence: "recorded_receipt",
  });
  test(
    platform +
      ": action-only history is an activity update without an empty speech bubble",
    () => {
      const markup = render({
        content: "",
        metadata: { actions: [action("one"), action("two")] },
      });
      assert.match(markup, /Assistant activity/);
      assert.doesNotMatch(markup, /Voice transcript/);
      assert.equal((markup.match(/Media volume/g) || []).length, 1);
      assert.match(markup, /2 actions/);
      if (platform === "web") assert.doesNotMatch(markup, /cursor-text/);
      else assert.doesNotMatch(markup, /<rn-text><\/rn-text>/);
    },
  );
  test(
    platform + ": spoken replies and ordinary text loading remain visible",
    () => {
      const reply = render({
        content: "The volume is set.",
        metadata: { actions: [action("one")] },
      });
      assert.match(reply, /The volume is set/);
      assert.match(
        reply,
        platform === "android" ? />Voice</ : /Voice transcript/,
      );
      const loading = render({
        origin: "text",
        content: "",
        isStreaming: true,
      });
      assert.match(loading, /Thinking/);
    },
  );
  test(
    platform +
      ": search-only history retains its sources without a blank transcript",
    () => {
      const markup = render({
        content: " ",
        metadata: {
          searches: [
            {
              id: "search",
              query: "public fixture",
              status: "complete",
              sources: [{ title: "NASA", url: "https://www.nasa.gov/" }],
            },
          ],
        },
      });
      assert.match(markup, /Assistant activity/);
      assert.match(markup, /Sources/);
      assert.doesNotMatch(markup, /Voice transcript/);
    },
  );
}
