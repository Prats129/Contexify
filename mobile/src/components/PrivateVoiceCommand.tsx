import { useEffect, useRef, useState } from "react";
import {
  AppState,
  PermissionsAndroid,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  communicationDraft,
  androidAppCommand,
  assistantControlEntry,
  localCommunicationCommand,
  type LocalCommunicationDraft,
  type AssistantControlEntry,
} from "@contexify/assistant-core";
import { assistantPlatform } from "../../modules/assistant-platform";
import { createMobileVoiceAdapter } from "../services/assistant_voice";
import {
  openAndroidAppScreen,
  openAndroidCalendarEditor,
} from "../services/assistant_platform";
import type { AppTheme } from "../theme/colors";
import { assistantButton } from "./AssistantPresentation";

type Recipient = { name: string; label: string; number: string };
type PrivateListen = (
  prompt: string,
  choices?: readonly string[],
) => Promise<string | null>;

function spokenChoice(text: string): number {
  const options = ["one", "two", "three", "four"];
  const value = text
    .toLowerCase()
    .trim()
    .replace(/[.!?]$/, "")
    .replace(/^option\s+/, "");
  return /^[1-4]$/.test(value) ? Number(value) - 1 : options.indexOf(value);
}

export function PrivateVoiceCommand({
  theme,
  onExit,
  capturedCommand,
}: {
  theme: AppTheme;
  onExit(
    resume: boolean,
    result?: string,
    entry?: AssistantControlEntry,
    commandText?: string,
  ): void;
  capturedCommand?: string;
}) {
  const [display, setDisplay] = useState<{
    message: string;
    choices?: readonly string[];
  }>({
    message: "Starting private command…",
  });
  const [retry, setRetry] = useState(false);
  const [opening, setOpening] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const exit = useRef(onExit);
  const leave = useRef<() => void>(() => {});
  exit.current = onExit;
  useEffect(() => {
    const voice = createMobileVoiceAdapter(true);
    const platform = assistantPlatform();
    let stopped = false;
    let dispatched = false;
    let mounted = true;
    const valid = () => !stopped && AppState.currentState === "active";
    const close = (
      resume: boolean,
      result?: string,
      entry?: AssistantControlEntry,
      commandText?: string,
    ) => {
      if (stopped) return;
      stopped = true;
      void voice.dispose().then(() => {
        if (mounted) exit.current(resume, result, entry, commandText);
      });
    };
    const goBack = () => close(!capturedCommand);
    leave.current = goBack;
    async function handoff(open: () => Promise<string>) {
      dispatched = true;
      leave.current = () => {};
      setOpening(true);
      setDisplay({ message: "Opening the requested app…" });
      try {
        close(false, await open());
      } finally {
        if (mounted && !stopped) {
          leave.current = goBack;
          setOpening(false);
        }
      }
    }
    const lifecycle = AppState.addEventListener("change", (state) => {
      if (state !== "active" && !dispatched) close(false);
    });
    async function permission(
      value: Parameters<typeof PermissionsAndroid.check>[0],
    ) {
      if (!valid()) return false;
      return (
        (await PermissionsAndroid.check(value)) ||
        (valid() &&
          (await PermissionsAndroid.request(value)) ===
            PermissionsAndroid.RESULTS.GRANTED)
      );
    }
    async function run() {
      setRetry(false);
      try {
        async function listen(prompt: string, choices?: readonly string[]) {
          if (
            !(await permission(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) ||
            !valid()
          )
            throw new PrivateVoiceInput(
              "Allow microphone access to speak a private command.",
            );
          const available = await voice.availability();
          if (!valid()) return null;
          if (!available.recognition)
            throw new PrivateVoiceInput(
              "On-device English speech is unavailable on this phone.",
            );
          setDisplay({
            message: choices ? "Say the option number." : prompt,
            choices,
          });
          if (available.synthesis) {
            await voice.speak(prompt).catch(() => {});
          }
          if (!valid()) return null;
          const text = await voice.listen(
            () => {},
            () => {},
          );
          if (!valid()) return null;
          if (/^turn off private command[.!?]?$/i.test(text.trim())) {
            close(!capturedCommand);
            return null;
          }
          return text;
        }
        await performCommand(listen);
      } catch (error) {
        if (!valid()) {
          close(false);
          return;
        }
        // Native exceptions are deliberately not surfaced. They can contain draft data.
        setDisplay({
          message: dispatched
            ? "Check your phone app before trying again."
            : error instanceof PrivateVoiceInput
              ? error.message
              : "Private command could not finish. Try again or go back to Live.",
        });
        setRetry(!dispatched);
      }
    }
    async function performCommand(listen: PrivateListen) {
      let prompt =
        "Private command. Say a call, message, Calendar, Maps, or Spotify request.";
      for (let turn = 0; turn < 3; turn++) {
        const text =
          !attempt && turn === 0 && capturedCommand
            ? capturedCommand
            : await listen(prompt);
        if (text === null || !valid()) return;
        try {
          const entry = assistantControlEntry(text);
          if (entry) {
            close(false, undefined, entry);
            return;
          }
          const screen = androidAppCommand(text);
          if (screen?.kind === "invalid")
            throw new PrivateVoiceInput(screen.message, true);
          if (screen) {
            await handoff(() =>
              screen.kind === "calendar"
                ? openAndroidCalendarEditor(screen.draft)
                : openAndroidAppScreen(screen.request),
            );
            return;
          }
          const request = localCommunicationCommand(text);
          if (!request && capturedCommand) {
            close(false, undefined, "commands", text);
            return;
          }
          if (!request)
            throw new PrivateVoiceInput(
              "Try “Call Rahul,” “Show my alarms,” or “Open local commands.”",
              true,
            );
          if (
            !platform?.findVoiceContacts ||
            !platform.dispatchVoiceCommunication
          )
            throw new PrivateVoiceInput(
              "Private calls and messages need an updated Android build.",
            );
          const draft = await resolve(request, listen);
          if (!draft || !valid()) return;
          if (
            draft.kind === "dial" &&
            !(await permission(PermissionsAndroid.PERMISSIONS.CALL_PHONE))
          )
            throw new PrivateVoiceInput(
              "Allow phone access to place the call.",
            );
          if (!valid()) return;
          await handoff(async () => {
            await platform.dispatchVoiceCommunication!(JSON.stringify(draft));
            return draft.kind === "dial"
              ? "Call requested."
              : "Draft requested. Review it in the messaging app and tap Send.";
          });
          return;
        } catch (error) {
          if (
            !(error instanceof PrivateVoiceInput) ||
            !error.retryable ||
            turn === 2
          )
            throw error;
          prompt = error.message;
        }
      }
    }
    async function resolve(
      request: LocalCommunicationDraft,
      listen: PrivateListen,
    ) {
      const { contactName, ...draft } = request;
      if (!contactName) return communicationDraft(draft);
      if (
        !(await permission(PermissionsAndroid.PERMISSIONS.READ_CONTACTS)) ||
        !valid()
      )
        throw new PrivateVoiceInput(
          "Allow Contacts access to look up the recipient.",
        );
      const matches = await platform!.findVoiceContacts!(contactName);
      if (!valid()) return null;
      if (matches.refine)
        throw new PrivateVoiceInput(
          "Try again with the full contact name or an international number.",
          true,
        );
      if (!matches.entries.length)
        throw new PrivateVoiceInput(
          "Contact not found. Try the request again with the full name.",
          true,
        );
      let recipient: Recipient | undefined = matches.entries[0];
      if (matches.entries.length > 1) {
        const choices = matches.entries.map(
          ({ name, label, number }, index) =>
            `Option ${index + 1}, ${name}, ${label}, ending ${number.slice(-4).split("").join(" ")}`,
        );
        const answer = await listen(
          choices.join(". ") + ". Say the option number.",
          choices,
        );
        if (answer === null) return null;
        recipient = matches.entries[spokenChoice(answer)];
        if (!recipient)
          throw new PrivateVoiceInput(
            "No option selected. Say the request again.",
            true,
          );
      }
      return communicationDraft({ ...draft, number: recipient.number });
    }
    void run();
    return () => {
      mounted = false;
      stopped = true;
      void voice.dispose();
      lifecycle.remove();
    };
  }, [attempt, capturedCommand]);
  return (
    <View
      style={{
        gap: 8,
        padding: 12,
        borderRadius: 12,
        backgroundColor: theme.bgCard,
        borderWidth: 1,
        borderTopWidth: 3,
        borderColor: theme.borderSubtle,
        borderTopColor: theme.primary,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: theme.textMain, fontSize: 16, fontWeight: "700" }}
      >
        Private command
      </Text>
      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
        On this phone
      </Text>
      <ScrollView
        style={{ maxHeight: 200 }}
        keyboardShouldPersistTaps="handled"
      >
        {display.choices?.map((choice) => (
          <Text
            key={choice}
            style={{
              color: theme.textMain,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderColor: theme.borderSubtle,
            }}
          >
            {choice}
          </Text>
        ))}
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.textMain }}
        >
          {display.message}
        </Text>
        {!capturedCommand && !opening && (
          <Text style={{ color: theme.textMuted, marginTop: 6 }}>
            Say “Turn off private command” to return to Live.
          </Text>
        )}
      </ScrollView>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 6,
          justifyContent: "flex-end",
        }}
      >
        {assistantButton({
          theme,
          label: capturedCommand ? "Cancel command" : "Back to Live",
          onPress: () => leave.current(),
          disabled: opening,
        })}
        {retry &&
          assistantButton({
            theme,
            label: "Try private command again",
            kind: "primary",
            onPress: () => setAttempt((value) => value + 1),
          })}
      </View>
    </View>
  );
}

class PrivateVoiceInput extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}
