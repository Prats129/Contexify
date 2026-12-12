const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTypeScriptLoader } = require("./helpers/typescript_modules.cjs");

const { accentForeground, chatModeLabel } = createTypeScriptLoader()(
  "packages/assistant-core/src/ui-presentation.ts",
);

test("composer labels identify every stored mode", () => {
  assert.equal(chatModeLabel("AUTO"), "Auto");
  assert.equal(chatModeLabel("DOCUMENT_RAG"), "Documents");
  assert.equal(chatModeLabel("WEB_SEARCH"), "Web search");
  assert.equal(chatModeLabel("MULTIMODAL"), "Vision & OCR");
  assert.equal(chatModeLabel("IMAGE_GENERATION"), "Image generation");
  assert.equal(chatModeLabel("constructor"), "Chat");
});

test("Studio and user-selectable solid fills choose a readable foreground", () => {
  for (const fill of ["#164daa", "#1d4ed8"]) {
    assert.equal(accentForeground(fill), "#ffffff");
  }
  for (const fill of [
    "#06b6d4",
    "#10b981",
    "#f59e0b",
    "#afcaff",
    "#8b5cf6",
    "#f43f5e",
    "#6366f1",
  ]) {
    assert.equal(accentForeground(fill), "#000000");
  }
});

const { ACCENT_PALETTES, getAppTheme } = createTypeScriptLoader()(
  "mobile/src/theme/colors.ts",
);

function channels(color) {
  return color
    .slice(1)
    .match(/../g)
    .map((byte) => parseInt(byte, 16) / 255);
}

function composite(color, backdrop) {
  const [r, g, b, opacity = 1] = channels(color);
  return [r, g, b].map(
    (value, index) => value * opacity + backdrop[index] * (1 - opacity),
  );
}

function luminance(rgb) {
  const linear = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("native messages and nested quotes meet AA contrast for every accent and theme", () => {
  for (const isDark of [false, true]) {
    for (const accent of Object.keys(ACCENT_PALETTES)) {
      const theme = getAppTheme(isDark, accent);
      const app = channels(theme.bgApp);
      const userBubble = composite(theme.userBubble, app);
      assert.ok(contrast(channels(theme.textMain), userBubble) >= 4.5);
      for (const bubble of [userBubble, app, channels(theme.aiBubble)]) {
        const quote = composite(theme.quoteSurface, bubble);
        for (const color of [theme.textMain, theme.textMuted]) {
          const ratio = contrast(channels(color), quote);
          assert.ok(ratio >= 4.5, `${isDark}/${accent}/${color}: ${ratio}`);
        }
      }
    }
  }
});
