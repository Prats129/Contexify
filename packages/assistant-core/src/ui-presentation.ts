const chatModeLabels: Readonly<Record<string, string>> = Object.freeze({
  AUTO: "Auto",
  DOCUMENT_RAG: "Documents",
  WEB_SEARCH: "Web search",
  MULTIMODAL: "Vision & OCR",
  IMAGE_GENERATION: "Image generation",
});

export function chatModeLabel(mode: string): string {
  return Object.prototype.hasOwnProperty.call(chatModeLabels, mode) ? chatModeLabels[mode] : "Chat";
}

/** Choose the higher-contrast foreground for a solid six-digit sRGB fill. */
export function accentForeground(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const srgb = ((value >> shift) & 255) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05)
    ? "#000000"
    : "#ffffff";
}
