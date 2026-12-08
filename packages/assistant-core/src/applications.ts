import type { OpenApplicationAction } from "./contracts";

export type ApplicationId = OpenApplicationAction["application_id"];

export const reviewedApplications = {
  spotify: { label: "Spotify", packages: ["com.spotify.music"] },
  clock: {
    label: "Clock",
    packages: [
      "com.google.android.deskclock",
      "com.android.deskclock",
      "com.sec.android.app.clockpackage",
    ],
  },
  whatsapp: { label: "WhatsApp", packages: ["com.whatsapp"] },
  youtube: { label: "YouTube", packages: ["com.google.android.youtube"] },
  google_maps: {
    label: "Google Maps",
    packages: ["com.google.android.apps.maps"],
  },
  chrome: { label: "Chrome", packages: ["com.android.chrome"] },
  gmail: { label: "Gmail", packages: ["com.google.android.gm"] },
} satisfies Record<
  ApplicationId,
  { label: string; packages: readonly string[] }
>;

export function isApplicationId(value: unknown): value is ApplicationId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(reviewedApplications, value)
  );
}

export function applicationForName(name: string): ApplicationId | undefined {
  const normalized = name.toLowerCase().replace(/\s+/g, " ");
  if (normalized === "maps") return "google_maps";
  if (normalized === "google chrome") return "chrome";
  return (Object.keys(reviewedApplications) as ApplicationId[]).find(
    (id) => reviewedApplications[id].label.toLowerCase() === normalized,
  );
}
