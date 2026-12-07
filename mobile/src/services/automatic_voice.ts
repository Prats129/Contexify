import AsyncStorage from "@react-native-async-storage/async-storage";

export interface AutomaticVoiceChoice {
  policy: 1;
  allowed: boolean;
  automaticWake: boolean;
  background: boolean;
  lastChat: string | null;
}
export function automaticVoiceKey(user: string, origin: string) {
  return (
    "contexify.automatic-voice.v1:" +
    JSON.stringify([user, origin.replace(/\/+$/, "")])
  );
}
export async function readAutomaticVoice(
  key: string,
): Promise<AutomaticVoiceChoice | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw || raw.length > 512) return null;
    const value = JSON.parse(raw);
    if (
      value?.policy !== 1 ||
      typeof value.allowed !== "boolean" ||
      typeof value.automaticWake !== "boolean" ||
      typeof value.background !== "boolean" ||
      !(
        value.lastChat === null ||
        (typeof value.lastChat === "string" &&
          value.lastChat.length > 0 &&
          value.lastChat.length <= 128)
      )
    )
      return null;
    return {
      policy: 1,
      allowed: value.allowed,
      automaticWake: value.automaticWake,
      background: value.background,
      lastChat: value.lastChat,
    };
  } catch {
    return null;
  }
}
const writes = new Map<string, Promise<unknown>>();
/** Serialize preferences so a late start cannot overwrite an explicit Stop. No credentials. */
export async function updateAutomaticVoice(
  key: string,
  patch: Partial<Omit<AutomaticVoiceChoice, "policy">>,
) {
  const previous = writes.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const value = (await readAutomaticVoice(key)) ?? {
        policy: 1,
        allowed: false,
        automaticWake: false,
        background: false,
        lastChat: null,
      };
      await AsyncStorage.setItem(
        key,
        JSON.stringify({ ...value, ...patch, policy: 1 }),
      );
    });
  writes.set(key, next);
  try {
    await next;
  } finally {
    if (writes.get(key) === next) writes.delete(key);
  }
}
