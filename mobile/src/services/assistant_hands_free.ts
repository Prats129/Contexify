import { AppState, Platform } from "react-native";
import {
  assistantWake, type HandsFreeCommand,
} from "../../modules/assistant-wake";

/** Native capture owns its lifetime. JS only consumes commands while foreground. */
export function handsFreeAvailable(): boolean {
  if (Platform.OS !== "android") return false;
  try {
    const native = assistantWake();
    return native?.handsFreeStatus?.("").available === true && [
      native.startHandsFree, native.stopHandsFree, native.takeHandsFreeCommand,
      native.completeHandsFreeCommand,
    ].every((method) => typeof method === "function");
  } catch {
    return false;
  }
}

export function stopHandsFree(): void {
  if (Platform.OS === "android")
    void assistantWake()?.stopHandsFree?.().catch(() => {});
}

export function subscribeHandsFreeCommands(
  owner: string,
  receive: (command: HandsFreeCommand | null) => void,
): { closeCommand(commandId?: string): void; dispose(): void } {
  const native = Platform.OS === "android" ? assistantWake() : null;
  let disposed = false;
  let checking = false;
  let generation = 0;
  let active: HandsFreeCommand | null = null;
  let lastCommandId: string | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const closeCommand = (commandId?: string) => {
    if (commandId !== undefined && active?.id !== commandId) return;
    generation++;
    const command = active;
    active = null;
    if (command)
      void native?.completeHandsFreeCommand?.(owner, command.id).catch(() => {});
  };
  const poll = async () => {
    if (disposed || checking || AppState.currentState !== "active") return;
    const running = native?.handsFreeStatus?.(owner).running === true;
    if (active) {
      if (!running) {
        closeCommand();
        receive(null);
      }
      return;
    }
    if (!running) return;
    checking = true;
    const version = generation;
    try {
      const command = await native?.takeHandsFreeCommand?.(owner);
      if (!command) return;
      if (disposed || version !== generation || AppState.currentState !== "active") {
        void native?.completeHandsFreeCommand?.(owner, command.id).catch(() => {});
        return;
      }
      if (command.ownerUserId !== owner || typeof command.id !== "string" ||
          !command.id || command.id.length > 80 || typeof command.text !== "string" ||
          !command.text.trim() || command.text.length > 500) {
        stopHandsFree();
        return;
      }
      if (command.id === lastCommandId) {
        void native?.completeHandsFreeCommand?.(owner, command.id).catch(() => {});
        return;
      }
      lastCommandId = command.id;
      active = command;
      receive(command);
    } catch {
      // Locked/background and older binaries cannot deliver a command.
    } finally {
      checking = false;
    }
  };
  const lifecycle = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    if (AppState.currentState === "active" && !disposed) {
      void poll();
      timer = setInterval(() => void poll(), 1000);
    } else {
      closeCommand();
      if (!disposed) receive(null);
    }
  };
  const subscription = AppState.addEventListener("change", lifecycle);
  lifecycle();
  return {
    closeCommand,
    dispose() {
      disposed = true;
      subscription.remove();
      if (timer !== undefined) clearInterval(timer);
      closeCommand();
      stopHandsFree();
    },
  };
}
