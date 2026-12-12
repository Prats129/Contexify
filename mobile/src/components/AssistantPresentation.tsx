import { memo, useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import type { ConversationState } from "@contexify/assistant-core";
import type { AppTheme } from "../theme/colors";

export const assistantTarget = 48;
export const assistantDanger = "#923945";

export function assistantButton({
  theme,
  label,
  onPress,
  disabled = false,
  icon,
  kind = "secondary",
  showLabel = !icon,
  expanded,
  badge = false,
}: {
  theme: AppTheme;
  label: string;
  onPress(): void;
  disabled?: boolean;
  icon?: React.ComponentProps<typeof Feather>["name"];
  kind?: "primary" | "secondary" | "danger" | "menu";
  showLabel?: boolean;
  expanded?: boolean;
  badge?: boolean;
}) {
  const fill = disabled
    ? theme.bgInput
    : kind === "danger"
      ? assistantDanger
      : kind === "primary"
        ? theme.primary
        : theme.bgCard;
  const color = disabled
    ? theme.textMuted
    : kind === "danger"
      ? "#fff"
      : kind === "primary"
        ? theme.onPrimary
        : theme.textMain;
  const iconOnly = !showLabel;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, confirmation required` : label}
      accessibilityState={
        expanded === undefined ? { disabled } : { disabled, expanded }
      }
      disabled={disabled}
      onPress={onPress}
      style={{
        minWidth: assistantTarget,
        minHeight: assistantTarget,
        maxWidth: "100%",
        width: iconOnly ? assistantTarget : undefined,
        paddingHorizontal: iconOnly ? 0 : 12,
        paddingVertical: 6,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: kind === "menu" ? "flex-start" : "center",
        gap: kind === "menu" ? 8 : 6,
      }}
    >
      {kind !== "menu" && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 4,
            bottom: 4,
            left: iconOnly ? 4 : 1,
            right: iconOnly ? 4 : 1,
            borderRadius: 8,
            backgroundColor:
              iconOnly && kind === "secondary" ? "transparent" : fill,
            borderColor: theme.borderSubtle,
            borderWidth: !iconOnly && kind === "secondary" ? 1 : 0,
          }}
        />
      )}
      {icon && <Feather name={icon} size={18} color={color} />}
      {showLabel && (
        <Text
          style={{
            color,
            flexShrink: 1,
            fontSize: 14,
            fontWeight: "600",
            textAlign: kind === "menu" ? "left" : "center",
          }}
        >
          {label}
        </Text>
      )}
      {badge && (
        <View
          pointerEvents="none"
          accessible={false}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            width: 20,
            height: 20,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: theme.bgCard,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: assistantDanger,
          }}
        >
          <Text
            allowFontScaling={false}
            style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}
          >
            !
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const signalHeights = [8, 16, 24, 14, 8];
const signalStyle = {
  width: 32,
  height: 32,
  gap: 3,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
} as const;

const AnimatedVoiceSignal = memo(function AnimatedVoiceSignal({
  color,
  speaking,
}: {
  color: string;
  speaking: boolean;
}) {
  const values = useRef<Animated.Value[]>([]);
  if (!values.current.length)
    values.current = signalHeights.map(() => new Animated.Value(1));
  useEffect(() => {
    let mounted = true;
    let motionEnabled = false;
    let motionPreferenceObserved = false;
    let started = false;
    let animation: Animated.CompositeAnimation | undefined;
    const reset = () => {
      animation?.stop();
      for (const value of values.current) value.setValue(1);
    };
    const update = () => {
      if (!mounted || !motionEnabled || AppState.currentState !== "active") {
        reset();
        return;
      }
      if (started) return;
      started = true;
      const duration = speaking ? 880 : 600;
      animation = Animated.stagger(
        55,
        values.current.map((value) => {
          value.setValue(0.5);
          const expand = Animated.timing(value, {
            toValue: 1,
            duration,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
            isInteraction: false,
          });
          return speaking
            ? Animated.sequence([
                expand,
                Animated.timing(value, {
                  toValue: 0.5,
                  duration,
                  easing: Easing.inOut(Easing.ease),
                  useNativeDriver: true,
                  isInteraction: false,
                }),
              ])
            : expand;
        }),
      );
      animation.start(({ finished }) => {
        if (finished) for (const value of values.current) value.setValue(1);
      });
    };
    const motion = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (reduce) => {
        motionPreferenceObserved = true;
        motionEnabled = !reduce;
        update();
      },
    );
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (!mounted || motionPreferenceObserved) return;
        motionEnabled = !reduce;
        update();
      })
      .catch(() => {});
    const foreground = AppState.addEventListener("change", update);
    return () => {
      mounted = false;
      foreground.remove();
      motion.remove();
      reset();
    };
  }, [speaking]);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={signalStyle}
    >
      {signalHeights.map((height, index) => (
        <Animated.View
          key={index}
          style={{
            width: 3,
            height,
            borderRadius: 3,
            backgroundColor: color,
            transform: [{ scaleY: values.current[index] }],
          }}
        />
      ))}
    </View>
  );
});

export const AssistantVoiceSignal = memo(function AssistantVoiceSignal({
  color,
  phase,
  minimized,
}: {
  color: string;
  phase: ConversationState["phase"];
  minimized: boolean;
}) {
  if (
    !minimized &&
    (phase === "connecting" || phase === "processing" || phase === "responding")
  ) {
    return (
      <AnimatedVoiceSignal
        key={phase}
        color={color}
        speaking={phase === "responding"}
      />
    );
  }
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={signalStyle}
    >
      {signalHeights.map((height, index) => (
        <View
          key={index}
          style={{ width: 3, height, borderRadius: 3, backgroundColor: color }}
        />
      ))}
    </View>
  );
});
