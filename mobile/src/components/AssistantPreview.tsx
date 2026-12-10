import React, { useEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  createCommandSession,
  createPublicAssistantPlanner,
  createWakeSession,
  DEFAULT_WAKE_PHRASE,
  type WakeState,
  type CommandSessionState,
  describeOperationResult,
  supportedOperationPlan,
  systemCommand,
  systemControlMessage,
  clockTimerCommand,
  describeClockTimerOutcome,
  calendarEventCommand,
  appScreenCommand,
  localCommunicationCommand,
  type LocalCommunicationDraft,
} from "@contexify/assistant-core";
import { createMobileVoiceAdapter } from "../services/assistant_voice";
import {
  createMobileWakeAdapter,
  mobileWakeAvailable,
} from "../services/assistant_wake";
import {
  readDeviceControlReadiness,
  describeDeviceControlReadiness,
} from "../services/assistant_device_readiness";
import type { AppTheme } from "../theme/colors";
import {
  describeVolumeResult,
  reviewedVolumePercent,
} from "../services/assistant_volume";
import type { DeviceControls } from "../services/assistant_device_controls";
import {
  openAndroidAppScreen,
  openAndroidCalendarEditor,
} from "../services/assistant_platform";
import {
  describeBrightnessResult,
  reviewedBrightnessPercent,
} from "../services/assistant_brightness";
import { ReminderManager } from "./ReminderManager";
import { AlarmManager } from "./AlarmManager";
import { ClarificationForm } from "./ClarificationForm";
import { AppleAssistantTools } from "./AppleAssistantTools";
import { AppleAlarmManager } from "./AppleAlarmManager";
import { CommunicationManager } from "./CommunicationManager";
import type { HandsFreeCommand } from "../../modules/assistant-wake";

export function AssistantPreview({
  theme,
  onClose,
  voiceAllowed = false,
  deviceChecksAllowed = false,
  volumeControls,
  volumeUserId,
  handsFreeCommand,
  openLocalCommands = false,
  onHandsFreeCommandComplete,
}: {
  theme: AppTheme;
  onClose: () => void;
  voiceAllowed?: boolean;
  deviceChecksAllowed?: boolean;
  volumeControls?: DeviceControls;
  volumeUserId?: string;
  handsFreeCommand?: HandsFreeCommand | null;
  openLocalCommands?: boolean;
  onHandsFreeCommandComplete?: (commandId: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [alarmsOpen, setAlarmsOpen] = useState(false);
  const [appleToolsOpen, setAppleToolsOpen] = useState(false);
  const [appleAlarmsOpen, setAppleAlarmsOpen] = useState(false);
  const [communicationsOpen, setCommunicationsOpen] = useState(false);
  const [localCommunication, setLocalCommunication] =
    useState<LocalCommunicationDraft | null>(null);
  const [commandsOpen, setCommandsOpen] = useState(openLocalCommands);
  const [initialCommunicationRequest, setInitialCommunicationRequest] =
    useState<{
      text: string;
      consent: true;
      createdAt: number;
      ownerUserId: string;
    } | null>(null);
  const planningAllowed =
    Boolean(volumeUserId && volumeControls?.planningContext) &&
    (Platform.OS === "android" || Platform.OS === "ios") &&
    process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true" &&
    process.env.EXPO_PUBLIC_ASSISTANT_NATIVE_TEST !== "true";
  const sessionRef = useRef<ReturnType<typeof createCommandSession> | null>(
    null,
  );
  const [state, setState] = useState<CommandSessionState | null>(null);
  const wakeRef = useRef<ReturnType<typeof createWakeSession> | null>(null);
  const [wakeState, setWakeState] = useState<WakeState>({
    phase: "idle",
    message: "",
  });
  const readinessRequest = useRef<AbortController | null>(null);
  const [checkingDevice, setCheckingDevice] = useState(false);
  const [deviceMessage, setDeviceMessage] = useState("");
  const [controlMessage, setControlMessage] = useState("");
  const [controlBusy, setControlBusy] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [microphonePermission, setMicrophonePermission] = useState<
    "unknown" | "checking" | "granted" | "needed" | "blocked"
  >("unknown");
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState("");
  const permissionEpoch = useRef(0);
  const permissionScope = useRef<object | null>(null);
  const permissionPending = useRef(false);
  const controlOperation = useRef(0);
  const controlRunning = useRef(false);
  const importedHandsFree = useRef<string | null>(null);
  const handsFreeProcessing = useRef(false);
  const volumeAllowed =
    Platform.OS === "android" &&
    Boolean(volumeUserId && volumeControls) &&
    process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true" &&
    process.env.EXPO_PUBLIC_ASSISTANT_NATIVE_TEST !== "true";
  const showHome = !commandsOpen;
  async function runPlan(recovery = false) {
    if (
      !volumeAllowed ||
      !volumeControls ||
      !volumeUserId ||
      controlRunning.current ||
      AppState.currentState !== "active"
    )
      return;
    const plan = recovery ? null : sessionRef.current?.takeReviewedPlan();
    if (!recovery && !plan) return;
    const requirePrompt = plan
      ? plan.steps.length > 1 ||
        volumeControls.requiresActionConfirmation?.(
          plan.steps[0].action.capability_id,
        ) !== false
      : false;
    controlRunning.current = true;
    const operation = ++controlOperation.current;
    setControlBusy(true);
    setControlMessage(
      recovery
        ? "Checking saved action evidence. No actions will be retried."
        : requirePrompt
          ? "Review the Android confirmation. Cancel stops the remaining plan."
          : "Applying device action…",
    );
    try {
      if (!volumeControls.executePlan || !volumeControls.reconcilePlans)
        throw new Error("Compatible build required.");
      const results = recovery
        ? await volumeControls.reconcilePlans(volumeUserId)
        : [
            await volumeControls.executePlan(
              volumeUserId,
              plan!,
              requirePrompt,
            ),
          ];
      if (operation === controlOperation.current)
        setControlMessage(
          results.length
            ? (recovery
                ? "Recorded results, not current device readings. "
                : "") + results.map(describeOperationResult).join(" ")
            : "No saved plan evidence on this installation. No device action was performed.",
        );
    } catch (error) {
      if (operation === controlOperation.current)
        setControlMessage(
          (error as { code?: string } | null)?.code === "ERR_APP_UNAVAILABLE"
            ? "The requested app has no single reviewed launcher. Check that it’s installed or open it manually. No part of this plan was started."
            : "Plan execution or recovery is unavailable. Use a compatible Android build and signed-in device. Check previous actions before making a new request; nothing will retry automatically.",
        );
    } finally {
      controlRunning.current = false;
      setControlBusy(false);
    }
  }
  useEffect(() => {
    function cancelVolume() {
      controlOperation.current++;
      volumeControls?.cancel();
      setControlMessage("");
    }
    const listener = AppState.addEventListener("change", (next) => {
      if (next !== "active") cancelVolume();
    });
    return () => {
      listener.remove();
      cancelVolume();
    };
  }, [volumeControls, volumeUserId]);
  const brightnessAllowed =
    volumeAllowed &&
    Boolean(
      volumeControls?.enableBrightness && volumeControls?.changeBrightness,
    );
  const remindersAllowed = Boolean(
    volumeUserId && volumeControls?.reminderSupported?.(),
  );
  async function runControl(
    setup: boolean,
    kind: "volume" | "brightness" = "volume",
  ) {
    if (kind === "brightness" && !brightnessAllowed) return;
    if (
      !volumeAllowed ||
      !volumeControls ||
      !volumeUserId ||
      controlRunning.current ||
      AppState.currentState !== "active"
    )
      return;
    const selected = setup
      ? null
      : (sessionRef.current?.takeReviewedControl(
          kind === "volume" ? "media_volume.set" : "brightness.set_app",
        ) ?? null);
    const percent = selected?.percent ?? null;
    if (!setup && percent === null) return;
    const requirePrompt =
      volumeControls.requiresActionConfirmation?.(
        kind === "volume" ? "media_volume.set" : "brightness.set_app",
      ) !== false;
    controlRunning.current = true;
    const operation = ++controlOperation.current;
    setControlBusy(true);
    setControlMessage(
      setup
        ? ""
        : requirePrompt
          ? "Review the Android confirmation."
          : "Applying device action…",
    );
    try {
      if (setup) {
        if (kind === "volume") await volumeControls.enableVolume(volumeUserId);
        else await volumeControls.enableBrightness!(volumeUserId);
        if (operation === controlOperation.current)
          setControlMessage(
            "Device controls are ready. Type or speak a command.",
          );
      } else {
        const result = selected?.contextId
          ? await (volumeControls.changeVolumeFromContext
              ? volumeControls.changeVolumeFromContext(
                  volumeUserId,
                  percent!,
                  selected.contextId,
                  requirePrompt,
                )
              : Promise.reject(
                  new Error("A compatible context-aware build is required."),
                ))
          : kind === "volume"
            ? await volumeControls.changeVolume(
                volumeUserId,
                percent!,
                requirePrompt,
              )
            : await volumeControls.changeBrightness!(
                volumeUserId,
                percent!,
                requirePrompt,
              );
        if (operation === controlOperation.current)
          setControlMessage(
            kind === "volume"
              ? describeVolumeResult(result)
              : describeBrightnessResult(result),
          );
      }
    } catch {
      if (operation === controlOperation.current)
        setControlMessage(
          setup
            ? "Device setup is unavailable. Check the enabled test backend and sign in again if needed."
            : "The control request was interrupted or unavailable. Check the app/device setting before trying again.",
        );
    } finally {
      controlRunning.current = false;
      setControlBusy(false);
    }
  }
  useEffect(() => {
    // A native hands-free handoff owns this same dispatch path until settled.
    if (handsFreeProcessing.current) return;
    if (volumeAllowed && state?.reviewed?.operationPlan) {
      if (
        (volumeControls?.supportsPlan ?? supportedOperationPlan)(
          state.reviewed.operationPlan,
        )
      )
        void runPlan();
      return; // Never substitute the legacy v1 bridge for a v2 plan, even on an old APK.
    }
    if (
      volumeAllowed &&
      state?.reviewed &&
      state.reviewed.source !== "local" &&
      reviewedVolumePercent(state.reviewed) !== null
    )
      void runControl(false);
  }, [state?.reviewed, volumeAllowed]);
  function finishHandsFreeHandoff() {
    if (!handsFreeProcessing.current) return;
    handsFreeProcessing.current = false;
    if (importedHandsFree.current)
      onHandsFreeCommandComplete?.(importedHandsFree.current);
  }
  async function openLocalScreen(
    open: () => Promise<string>,
    keepDraft = true,
  ) {
    if (
      !volumeAllowed ||
      controlRunning.current ||
      AppState.currentState !== "active"
    )
      return;
    wakeRef.current?.cancel();
    const session = sessionRef.current;
    if (session)
      session.setTranscript(keepDraft ? session.getSnapshot().transcript : "");
    Keyboard.dismiss();
    controlRunning.current = true;
    const operation = ++controlOperation.current;
    setControlBusy(true);
    try {
      const message = await open();
      if (operation === controlOperation.current) setControlMessage(message);
    } finally {
      controlRunning.current = false;
      setControlBusy(false);
    }
  }
  async function reviewCommand() {
    setControlMessage("");
    const session = sessionRef.current;
    if (!session) return;
    const text = session.getSnapshot().transcript;
    if (volumeAllowed) {
      let communication;
      try {
        communication = localCommunicationCommand(text);
      } catch (error) {
        setControlMessage(
          error instanceof Error
            ? error.message
            : "Review the phone number and message.",
        );
        return;
      }
      if (communication) {
        session.clear();
        setLocalCommunication(communication);
        setCommunicationsOpen(true);
        return;
      }
      const event = calendarEventCommand(text);
      if (event === null) {
        setControlMessage(
          "Include a title, date and time. For example, “Add a meeting tomorrow at 3 PM for 30 minutes.”",
        );
        return;
      }
      if (event !== undefined) {
        await openLocalScreen(() => openAndroidCalendarEditor(event));
        return;
      }
      const screen = appScreenCommand(text);
      if (screen === null) {
        setControlMessage(
          "Enter a place for Google Maps or a full Spotify content link.",
        );
        return;
      }
      if (screen !== undefined) {
        await openLocalScreen(() => openAndroidAppScreen(screen));
        return;
      }
    }
    const target = systemCommand(text);
    const timer = clockTimerCommand(text);
    const runSystem = volumeControls?.runSystemControl;
    const runTimer = volumeControls?.requestClockTimer;
    if (
      timer === null &&
      volumeAllowed &&
      volumeControls?.supportsClockTimer?.()
    ) {
      setControlMessage(
        "Say or type an exact duration from 1 second to 24 hours, such as “set a timer for 5 minutes”.",
      );
      return;
    }
    const execute =
      volumeAllowed && volumeUserId
        ? timer && runTimer && volumeControls?.supportsClockTimer?.()
          ? () => runTimer(volumeUserId, timer)
          : target && runSystem && volumeControls?.supportsSystemControl?.()
            ? () => runSystem(volumeUserId, target)
            : undefined
        : undefined;
    if (!execute) {
      await session.review();
      return;
    }
    if (controlRunning.current || AppState.currentState !== "active") return;
    // Clear the previous review before starting a new native operation.
    session.setTranscript(text);
    controlRunning.current = true;
    const operation = ++controlOperation.current;
    setControlBusy(true);
    try {
      const outcome = await execute();
      if (operation === controlOperation.current)
        setControlMessage(
          target
            ? systemControlMessage(target, outcome)
            : describeClockTimerOutcome(outcome),
        );
    } catch {
      if (operation === controlOperation.current)
        setControlMessage(
          target
            ? systemControlMessage(target, "outcome_unknown")
            : describeClockTimerOutcome("outcome_unknown"),
        );
    } finally {
      controlRunning.current = false;
      setControlBusy(false);
    }
  }
  function clearCommand() {
    finishHandsFreeHandoff();
    wakeRef.current?.cancel();
    controlOperation.current++;
    volumeControls?.cancel();
    setControlMessage("");
    sessionRef.current?.clear();
  }
  function closePreview() {
    permissionEpoch.current++;
    permissionScope.current = null;
    clearCommand();
    onClose();
  }
  function clearDeviceCheck() {
    readinessRequest.current?.abort();
    readinessRequest.current = null;
    setCheckingDevice(false);
    setDeviceMessage("");
  }
  useEffect(() => {
    clearDeviceCheck();
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (next !== "active") clearDeviceCheck();
    });
    return () => {
      readinessRequest.current?.abort();
      readinessRequest.current = null;
      lifecycle.remove();
    };
  }, [deviceChecksAllowed]);
  async function checkDevice() {
    if (
      !deviceChecksAllowed ||
      AppState.currentState !== "active" ||
      readinessRequest.current
    )
      return;
    const request = new AbortController();
    readinessRequest.current = request;
    setCheckingDevice(true);
    setDeviceMessage("");
    try {
      const report = await readDeviceControlReadiness(request.signal);
      if (!request.signal.aborted)
        setDeviceMessage(describeDeviceControlReadiness(report, volumeAllowed));
    } catch {
      if (!request.signal.aborted)
        setDeviceMessage(
          "Checks unavailable. Install a compatible Android build and try again. These checks do not authorize device actions.",
        );
    } finally {
      if (readinessRequest.current === request) {
        readinessRequest.current = null;
        setCheckingDevice(false);
      }
    }
  }
  useEffect(() => {
    const platform =
      Platform.OS === "android"
        ? "android"
        : Platform.OS === "ios"
          ? "ios"
          : "web";
    const session = createCommandSession(
      createMobileVoiceAdapter(
        voiceAllowed &&
          process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true",
      ),
      platform,
      volumeUserId && volumeControls?.planningContext && planningAllowed
        ? createPublicAssistantPlanner(
            (signal) => volumeControls.planningContext!(volumeUserId, signal),
            (text) => {
              sessionRef.current?.clear();
              setInitialCommunicationRequest({
                text,
                consent: true,
                createdAt: Date.now(),
                ownerUserId: volumeUserId,
              });
              setCommunicationsOpen(true);
            },
          )
        : undefined,
      volumeUserId && volumeControls?.readVolumeContext
        ? (signal) => volumeControls.readVolumeContext!(volumeUserId, signal)
        : undefined,
      volumeControls?.supportsPlan ?? supportedOperationPlan,
      volumeAllowed ? volumeControls?.createApplicationPlanId : undefined,
    );
    sessionRef.current = session;
    const wake = createWakeSession(
      createMobileWakeAdapter(),
      () =>
        sessionRef.current === session &&
        AppState.currentState === "active" &&
        !controlRunning.current &&
        session.getSnapshot().phase === "idle" &&
        session.getSnapshot().consent,
      async () => {
        await session.listen();
      },
    );
    wakeRef.current = wake;
    setWakeState(wake.getSnapshot());
    const unsubscribeWake = wake.subscribe(() =>
      setWakeState(wake.getSnapshot()),
    );
    setState(session.getSnapshot());
    const unsubscribe = session.subscribe(() =>
      setState(session.getSnapshot()),
    );
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        wake.cancel();
        setLocalCommunication(null);
        session.clear();
      }
    });
    void session.refreshAvailability();
    return () => {
      unsubscribe();
      unsubscribeWake();
      wake.dispose();
      if (wakeRef.current === wake) wakeRef.current = null;
      lifecycle.remove();
      session.dispose();
      sessionRef.current = null;
    };
  }, [
    voiceAllowed,
    volumeUserId,
    volumeControls,
    planningAllowed,
    volumeAllowed,
  ]);
  useEffect(() => {
    const command = handsFreeCommand;
    const session = sessionRef.current;
    if (!command && importedHandsFree.current) {
      importedHandsFree.current = null;
      handsFreeProcessing.current = false;
      clearCommand();
      return;
    }
    if (
      !command ||
      !session ||
      !voiceAllowed ||
      command.ownerUserId !== volumeUserId ||
      importedHandsFree.current === command.id ||
      AppState.currentState !== "active" ||
      controlBusy ||
      controlRunning.current ||
      communicationsOpen ||
      remindersOpen ||
      alarmsOpen ||
      appleToolsOpen ||
      appleAlarmsOpen
    )
      return;
    setCommandsOpen(true);
    importedHandsFree.current = command.id;
    handsFreeProcessing.current = true;
    wakeRef.current?.cancel();
    session.setTranscript(command.text);
    // The existing planner's consent scope and native action policy still apply.
    const current = () =>
      handsFreeProcessing.current &&
      importedHandsFree.current === command.id &&
      sessionRef.current === session;
    const processCommand = async () => {
      try {
        await reviewCommand();
        if (!current() || AppState.currentState !== "active") return;
        const review = session.getSnapshot().reviewed;
        if (review?.operationPlan) {
          if (
            (volumeControls?.supportsPlan ?? supportedOperationPlan)(
              review.operationPlan,
            )
          )
            await runPlan();
        } else if (reviewedVolumePercent(review) !== null)
          await runControl(false);
        else if (reviewedBrightnessPercent(review) !== null)
          await runControl(false, "brightness");
      } catch {
        if (current())
          setControlMessage(
            "Command processing was interrupted. No action will be retried automatically.",
          );
      } finally {
        if (current()) {
          handsFreeProcessing.current = false;
          onHandsFreeCommandComplete?.(command.id);
        }
      }
    };
    void processCommand();
  }, [
    handsFreeCommand,
    voiceAllowed,
    volumeUserId,
    volumeControls,
    controlBusy,
    communicationsOpen,
    remindersOpen,
    alarmsOpen,
    appleToolsOpen,
    appleAlarmsOpen,
  ]);
  const capturing = state?.phase === "starting" || state?.phase === "listening";
  const androidMicrophone =
    Platform.OS === "android" &&
    voiceAllowed &&
    state?.availability.recognition === true;
  useEffect(() => {
    let active = true;
    const scope = {};
    permissionScope.current = scope;
    async function refreshPermission() {
      const epoch = ++permissionEpoch.current;
      setPermissionMessage("");
      setPermissionBusy(false);
      setMicrophonePermission("unknown");
      if (!androidMicrophone || AppState.currentState !== "active") return;
      setMicrophonePermission("checking");
      try {
        const granted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        if (
          active &&
          epoch === permissionEpoch.current &&
          AppState.currentState === "active"
        )
          setMicrophonePermission(granted ? "granted" : "needed");
      } catch {
        if (active && epoch === permissionEpoch.current) {
          setMicrophonePermission("unknown");
          setPermissionMessage(
            "Microphone access could not be checked. You can still type.",
          );
        }
      }
    }
    void refreshPermission();
    const lifecycle = AppState.addEventListener("change", (next) => {
      permissionEpoch.current++;
      setPermissionBusy(false);
      if (next === "active") void refreshPermission();
    });
    return () => {
      active = false;
      if (permissionScope.current === scope) permissionScope.current = null;
      permissionEpoch.current++;
      lifecycle.remove();
    };
  }, [androidMicrophone, volumeUserId]);
  async function grantMicrophoneAccess() {
    const scope = permissionScope.current;
    if (
      !androidMicrophone ||
      !scope ||
      permissionPending.current ||
      AppState.currentState !== "active"
    )
      return;
    permissionEpoch.current++;
    permissionPending.current = true;
    setPermissionBusy(true);
    setPermissionMessage("");
    try {
      // OS permission is setup only: it never grants session consent or starts capture.
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (
        scope !== permissionScope.current ||
        AppState.currentState !== "active"
      )
        return;
      permissionEpoch.current++;
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      setMicrophonePermission(
        granted
          ? "granted"
          : result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
            ? "blocked"
            : "needed",
      );
      setPermissionMessage(
        granted
          ? 'Microphone access granted. Select "Allow the microphone" when you want to speak.'
          : result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
            ? "Allow microphone access in Android Settings → Apps → this app → Permissions, or type your command."
            : "Microphone access was not granted. You can still type.",
      );
    } catch {
      if (
        scope === permissionScope.current &&
        AppState.currentState === "active"
      )
        setPermissionMessage(
          "Microphone access is unavailable. You can still type.",
        );
    } finally {
      permissionPending.current = false;
      if (scope === permissionScope.current) setPermissionBusy(false);
    }
  }
  const microphoneReady =
    !androidMicrophone || microphonePermission === "granted";
  const wakeBusy = wakeState.phase !== "idle";
  const wakeAllowed = mobileWakeAvailable(
    voiceAllowed && process.env.EXPO_PUBLIC_ASSISTANT_VOICE_ENABLED === "true",
  );
  const busy =
    state?.phase !== "idle" || controlBusy || wakeBusy || permissionBusy;
  const statusHeading =
    state?.phase === "listening"
      ? "Speak your command now"
      : state?.phase === "starting"
        ? "Starting command microphone…"
        : state?.phase === "processing"
          ? "Processing your command…"
          : state?.phase === "speaking"
            ? "Reading the plan aloud…"
            : wakeState.phase === "listening"
              ? "Waiting for the wake phrase"
              : wakeState.phase === "starting"
                ? "Preparing wake listening…"
                : wakeState.phase === "stopping"
                  ? "Stopping wake listening…"
                  : controlBusy
                    ? "Device request in progress…"
                    : "Ready";
  function button(label: string, action: () => void, disabled = false) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={action}
        style={{
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: 12,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: theme.borderSubtle,
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Text style={{ color: theme.textMain, fontWeight: "600" }}>
          {label}
        </Text>
      </TouchableOpacity>
    );
  }
  const deviceSetup = volumeAllowed && (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.textMuted }}>
        Enable device controls once if you want supported device commands. Voice
        conversation handles its own secure phone setup. Single changes such as
        media volume can run while Contexify is open and unlocked.
      </Text>
      {button(
        "Enable device controls on this device",
        () => {
          void runControl(true);
        },
        controlBusy || busy,
      )}
    </View>
  );
  const deviceTools = (
    <View style={{ gap: 12 }}>
      {Platform.OS === "ios" &&
        button(
          appleToolsOpen ? "Hide iPhone tools" : "iPhone tools and support",
          () => {
            clearCommand();
            setAppleToolsOpen((open) => !open);
          },
          Boolean(busy),
        )}
      {Platform.OS === "ios" && appleToolsOpen && state && (
        <AppleAssistantTools
          theme={theme}
          voice={state.availability}
          signedIn={Boolean(volumeUserId)}
          beforeOpen={clearCommand}
          scheduling={{
            reminders: remindersAllowed,
            alarms: volumeControls?.appleAlarmSupported?.() === true,
            timers: volumeControls?.appleTimerSupported?.() === true,
          }}
        />
      )}
      {Platform.OS === "ios" &&
        volumeUserId &&
        volumeControls?.appleAlarmSupported?.() &&
        button(
          "iPhone alarms and timers",
          () => {
            clearCommand();
            setAppleAlarmsOpen(true);
          },
          Boolean(busy),
        )}
      {volumeAllowed &&
        button(
          "Alarms in Clock",
          () => {
            clearCommand();
            setAlarmsOpen(true);
          },
          Boolean(busy),
        )}
      {volumeAllowed &&
        button(
          "New Calendar event",
          () => {
            void openLocalScreen(() => openAndroidCalendarEditor(null), false);
          },
          Boolean(busy),
        )}
      {(volumeAllowed || remindersAllowed) &&
        button(
          "Reminders and settings",
          () => {
            clearCommand();
            setRemindersOpen(true);
          },
          Boolean(busy),
        )}
      {volumeUserId &&
        process.env.EXPO_PUBLIC_ASSISTANT_EXECUTION_ENABLED === "true" &&
        process.env.EXPO_PUBLIC_ASSISTANT_NATIVE_TEST !== "true" &&
        button(
          "Calls and messages",
          () => {
            clearCommand();
            setInitialCommunicationRequest(null);
            setCommunicationsOpen(true);
          },
          busy,
        )}
      {Platform.OS === "android" && deviceChecksAllowed && (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>
            Check media-volume support, the app window, Spotify and reviewed
            Clock apps locally. Results stay in this screen. This does not
            enable device actions.
          </Text>
          {button(
            checkingDevice
              ? "Checking Android support..."
              : "Check Android support",
            () => {
              void checkDevice();
            },
            checkingDevice || busy,
          )}
          {Boolean(deviceMessage) && (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: theme.textMuted, fontSize: 12 }}
            >
              {deviceMessage}
            </Text>
          )}
        </View>
      )}
      {volumeAllowed && (
        <View style={{ gap: 8 }}>
          {volumeControls?.reconcilePlans &&
            button(
              "Check previous actions",
              () => {
                void runPlan(true);
              },
              busy,
            )}
        </View>
      )}
    </View>
  );
  if (communicationsOpen && volumeUserId)
    return (
      <CommunicationManager
        key={volumeUserId}
        userId={volumeUserId}
        theme={theme}
        initialRequest={initialCommunicationRequest}
        initialDraft={localCommunication}
        planningConnect={
          planningAllowed && volumeUserId && volumeControls?.planningContext
            ? (signal) => volumeControls.planningContext!(volumeUserId, signal)
            : undefined
        }
        onClose={() => {
          setLocalCommunication(null);
          setInitialCommunicationRequest(null);
          setCommunicationsOpen(false);
        }}
      />
    );
  if (appleAlarmsOpen && volumeControls && volumeUserId)
    return (
      <AppleAlarmManager
        key={volumeUserId}
        userId={volumeUserId}
        controls={volumeControls}
        theme={theme}
        onClose={() => setAppleAlarmsOpen(false)}
      />
    );
  if (alarmsOpen && volumeControls && volumeUserId)
    return (
      <AlarmManager
        key={volumeUserId}
        userId={volumeUserId}
        controls={volumeControls}
        theme={theme}
        onClose={() => setAlarmsOpen(false)}
      />
    );
  if (remindersOpen && volumeControls && volumeUserId)
    return (
      <ReminderManager
        key={volumeUserId}
        userId={volumeUserId}
        controls={volumeControls}
        theme={theme}
        onClose={() => setRemindersOpen(false)}
      />
    );
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={closePreview}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.65)",
          justifyContent: "center",
          paddingHorizontal: 16,
          paddingTop: Math.max(16, insets.top),
          paddingBottom: Math.max(16, insets.bottom),
        }}
      >
        <View
          accessibilityViewIsModal
          style={{
            width: "100%",
            maxWidth: 520,
            maxHeight: "95%",
            alignSelf: "center",
            backgroundColor: theme.bgCard,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: theme.borderSubtle,
            padding: 18,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{
                color: theme.textMain,
                fontSize: 20,
                fontWeight: "700",
                flex: 1,
              }}
            >
              {showHome ? "Device tools" : "Local commands"}
            </Text>
            {button("Close", closePreview)}
          </View>
          <ScrollView
            style={{ flexShrink: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, paddingBottom: 8 }}
          >
            {showHome ? (
              <View style={{ gap: 16 }}>
                <Text style={{ color: theme.textMuted }}>
                  Use Talk in chat for conversations. Manage device tools here.
                </Text>
                {deviceTools}
                {button("Local commands", () => setCommandsOpen(true), busy)}
                {deviceSetup}
                {Boolean(controlMessage) && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.textMain }}
                  >
                    {controlMessage}
                  </Text>
                )}
              </View>
            ) : (
              <>
                {button("Back to device tools", () => {
                  clearCommand();
                  setCommandsOpen(false);
                })}
                <Text style={{ color: theme.textMuted }}>
                  {state?.planningConsent
                    ? volumeAllowed
                      ? "Type or speak a public test command. Approve each supported action in Android."
                      : "Send a command to review its plan. Device actions are unavailable in this build."
                    : volumeAllowed
                      ? "AI is off. Type or dictate a device command."
                      : Platform.OS === "ios" && remindersAllowed
                        ? "Typed commands are previews here. Use Reminders and settings or iPhone alarms and timers to review private schedules."
                        : "Type or dictate a command, then review the steps. Device actions are unavailable here."}
                </Text>
                {deviceSetup}
                {state?.availability.recognition && (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.textMain, fontWeight: "600" }}>
                      Voice setup
                    </Text>
                    {androidMicrophone &&
                      microphonePermission !== "granted" && (
                        <>
                          <Text
                            style={{ color: theme.textMuted, fontSize: 12 }}
                          >
                            Allow Android microphone access first. This does not
                            start recording.
                          </Text>
                          {microphonePermission === "blocked" ? (
                            <Text style={{ color: theme.textMuted }}>
                              Allow microphone access in Android Settings → Apps
                              → this app → Permissions.
                            </Text>
                          ) : (
                            button(
                              permissionBusy
                                ? "Requesting microphone access…"
                                : microphonePermission === "checking"
                                  ? "Checking microphone access…"
                                  : "Grant microphone access",
                              () => {
                                void grantMicrophoneAccess();
                              },
                              busy || microphonePermission === "checking",
                            )
                          )}
                        </>
                      )}
                    {Boolean(permissionMessage) && (
                      <Text
                        accessibilityLiveRegion="polite"
                        style={{ color: theme.textMain }}
                      >
                        {permissionMessage}
                      </Text>
                    )}
                    <TouchableOpacity
                      accessibilityRole="checkbox"
                      disabled={
                        !state.consent && (permissionBusy || !microphoneReady)
                      }
                      accessibilityState={{
                        checked: state.consent,
                        disabled:
                          !state.consent &&
                          (permissionBusy || !microphoneReady),
                      }}
                      onPress={() => {
                        if (!state.consent && !microphoneReady) return;
                        setPermissionMessage("");
                        wakeRef.current?.cancel();
                        sessionRef.current?.setConsent(!state.consent);
                      }}
                      style={{
                        minHeight: 44,
                        justifyContent: "center",
                        opacity: !state.consent && !microphoneReady ? 0.45 : 1,
                      }}
                    >
                      <Text style={{ color: theme.textMain }}>
                        {state.consent ? "☑" : "☐"} Allow the microphone in this
                        session.
                      </Text>
                    </TouchableOpacity>
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                      English speech stays on this phone unless you also allow
                      AI planning. Closing Assistant or leaving the app clears
                      session consent.
                    </Text>
                  </View>
                )}
                {volumeUserId &&
                  volumeControls?.planningContext &&
                  planningAllowed && (
                    <TouchableOpacity
                      accessibilityRole="checkbox"
                      disabled={wakeBusy && !state?.planningConsent}
                      accessibilityState={{
                        checked: state?.planningConsent ?? false,
                      }}
                      onPress={() => {
                        finishHandsFreeHandoff();
                        controlOperation.current++;
                        volumeControls.cancel();
                        setControlMessage("");
                        sessionRef.current?.setPlanningConsent(
                          !state?.planningConsent,
                        );
                      }}
                      style={{
                        minHeight: 44,
                        justifyContent: "center",
                        gap: 4,
                      }}
                    >
                      <Text style={{ color: theme.textMain }}>
                        {state?.planningConsent ? "☑" : "☐"} Allow AI planning
                        in this session.
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        Public test commands only; do not enter personal
                        information. When on, finished voice transcripts are
                        sent for AI planning. Android asks for confirmation when
                        needed. When off, speech stays as editable text for
                        local review.
                      </Text>
                    </TouchableOpacity>
                  )}
                {wakeAllowed && (
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    Tap Listen for {DEFAULT_WAKE_PHRASE}, say “
                    {DEFAULT_WAKE_PHRASE}
                    ”, then pause. Speak your command when “Speak your command
                    now” appears. Wake listening stops after one command, 30
                    seconds, or when you leave.
                  </Text>
                )}
                <Text style={{ color: theme.textMain, fontWeight: "600" }}>
                  Your command or transcript
                </Text>
                <TextInput
                  accessibilityLabel="Your command or transcript"
                  multiline
                  maxLength={1024}
                  autoCorrect={false}
                  editable={
                    !wakeBusy &&
                    !controlBusy &&
                    !capturing &&
                    (state?.phase !== "processing" || state.planningConsent)
                  }
                  value={state?.transcript ?? ""}
                  onChangeText={(text) => {
                    finishHandsFreeHandoff();
                    setControlMessage("");
                    sessionRef.current?.setTranscript(text);
                  }}
                  placeholder={
                    volumeAllowed
                      ? "Find coffee shops in Google Maps"
                      : "Set media volume to 50%"
                  }
                  placeholderTextColor={theme.textMuted}
                  textAlignVertical="top"
                  style={{
                    color: theme.textMain,
                    backgroundColor: theme.bgInput,
                    minHeight: 100,
                    maxHeight: 190,
                    borderWidth: 1,
                    borderColor: theme.borderSubtle,
                    borderRadius: 10,
                    padding: 12,
                    fontSize: 16,
                  }}
                />
                {Boolean(state?.partial) && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.textMuted }}
                  >
                    Hearing: {state?.partial}
                  </Text>
                )}
                <View
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                >
                  {button(
                    state?.planningConsent ? "Send command" : "Review command",
                    () => {
                      Keyboard.dismiss();
                      void reviewCommand();
                    },
                    busy || !state?.transcript.trim(),
                  )}
                  {button("Clear / cancel", clearCommand)}
                </View>
                {state?.clarification && (
                  <ClarificationForm
                    key={state.clarification.id}
                    pending={state.clarification}
                    theme={theme}
                    busy={busy}
                    onSubmit={(answer, consent) => {
                      void sessionRef.current?.clarify(
                        answer,
                        consent,
                        state.clarification!.id,
                      );
                    }}
                  />
                )}
                {!voiceAllowed &&
                  state?.phase === "idle" &&
                  state.preview === null &&
                  Boolean(state.message) && (
                    <Text style={{ color: theme.textMain }}>
                      {state.message}
                    </Text>
                  )}
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                  Examples: “open clock”, “brightness to 40 percent”, “set
                  volume to 50%”. Supported ranges: media volume 0–70%, app
                  brightness 10–100%. Nothing is saved to chat history.
                </Text>
                {state?.preview?.map((step, index) => (
                  <View
                    key={index}
                    style={{
                      borderRadius: 10,
                      backgroundColor: theme.bgInput,
                      padding: 12,
                      gap: 4,
                    }}
                  >
                    <Text style={{ color: theme.textMain }}>
                      {index + 1}. {step.description}
                    </Text>
                    {!step.availableOnPlatform && (
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        This action is preview only in this flow.
                      </Text>
                    )}
                  </View>
                ))}
                {volumeAllowed &&
                  !state?.planningConsent &&
                  reviewedVolumePercent(state?.reviewed ?? null) !== null && (
                    <View style={{ gap: 8 }}>
                      {button(
                        controlBusy
                          ? "Waiting for volume result..."
                          : "Apply volume change",
                        () => {
                          void runControl(false);
                        },
                        busy || !state?.preview,
                      )}
                    </View>
                  )}
                {brightnessAllowed &&
                  reviewedBrightnessPercent(state?.reviewed ?? null) !==
                    null && (
                    <View style={{ gap: 8 }}>
                      <Text style={{ color: theme.textMuted }}>
                        Contexify app-window brightness only, 10-100%. System
                        brightness and other apps are unaffected. The previous
                        app-window setting returns when Contexify goes into the
                        background.
                      </Text>
                      {button(
                        controlBusy
                          ? "Waiting for control result..."
                          : "Apply app brightness change",
                        () => {
                          void runControl(false, "brightness");
                        },
                        controlBusy ||
                          busy ||
                          !state?.preview ||
                          reviewedBrightnessPercent(state.reviewed) === null,
                      )}
                    </View>
                  )}
                {button(
                  toolsOpen ? "Hide tools and support" : "Tools and support",
                  () => setToolsOpen((open) => !open),
                  busy,
                )}
                {toolsOpen && (
                  <>
                    {state?.availability.synthesis &&
                      button(
                        "Read preview aloud",
                        () => {
                          setControlMessage("");
                          void sessionRef.current?.readPreview();
                        },
                        busy || !state.preview,
                      )}
                    {deviceTools}
                  </>
                )}
              </>
            )}
          </ScrollView>
          {!showHome && (
            <View
              style={{
                gap: 8,
                paddingTop: 12,
                borderTopWidth: 1,
                borderColor: theme.borderSubtle,
              }}
            >
              <Text
                accessibilityLabel="Assistant listening status"
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                style={{ color: theme.textMain, fontWeight: "700" }}
              >
                {statusHeading}
              </Text>
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: theme.textMain }}
              >
                {!voiceAllowed
                  ? "Sign in to use assistant voice and device controls. You can still review typed commands."
                  : (wakeBusy &&
                      wakeState.phase !== "handoff" &&
                      wakeState.message) ||
                    controlMessage ||
                    state?.message ||
                    wakeState.message ||
                    state?.availability.message}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {wakeAllowed &&
                  state?.availability.recognition &&
                  button(
                    wakeBusy
                      ? "Stop wake listening"
                      : `Listen for ${DEFAULT_WAKE_PHRASE}`,
                    () => {
                      if (wakeBusy) {
                        wakeRef.current?.cancel();
                        sessionRef.current?.clear();
                      } else {
                        if (!microphoneReady) return;
                        setControlMessage("");
                        sessionRef.current?.setTranscript("");
                        void wakeRef.current?.start();
                      }
                    },
                    wakeBusy
                      ? wakeState.phase === "stopping"
                      : busy || !state.consent || !microphoneReady,
                  )}
                {state?.availability.recognition &&
                  button(
                    capturing ? "Stop microphone" : "Use microphone",
                    () => {
                      setControlMessage("");
                      if (capturing) sessionRef.current?.stop();
                      else if (microphoneReady && state?.consent)
                        void sessionRef.current?.listen();
                    },
                    !capturing && (busy || !state.consent || !microphoneReady),
                  )}
              </View>
              {state?.availability.recognition && !state.consent && (
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                  {microphoneReady
                    ? "Allow the microphone in Voice setup above to speak."
                    : "Grant microphone access in Voice setup above, or type your command."}
                </Text>
              )}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
