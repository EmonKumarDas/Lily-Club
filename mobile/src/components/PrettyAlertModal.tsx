import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppColors, LIGHT_COLORS } from '../theme';

export type PrettyAlertTone = 'error' | 'success' | 'warning' | 'info';

export interface PrettyAlertAction {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
}

export interface PrettyAlertState {
  title: string;
  message?: string;
  tone?: PrettyAlertTone;
  actions?: PrettyAlertAction[];
}

interface PrettyAlertModalProps {
  alert: PrettyAlertState | null;
  onDismiss: () => void;
  colors?: AppColors;
  lang?: 'bn' | 'en';
}

export function formatAlertMessage(rawMessage: string | undefined, lang: 'bn' | 'en'): string {
  if (!rawMessage) return '';
  const trimmed = rawMessage.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied')
  ) {
    return lang === 'bn'
      ? 'এই কাজটি করার অনুমতি আপনার অ্যাকাউন্টে নেই। অনুগ্রহ করে অ্যাডমিন/মালিকের সাথে যোগাযোগ করুন।'
      : 'You do not have permission to perform this action. Please contact the room owner.';
  }
  if (lower.includes('network-request-failed') || lower.includes('failed to fetch')) {
    return lang === 'bn'
      ? 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। অনুগ্রহ করে নেটওয়ার্ক চেক করে আবার চেষ্টা করুন।'
      : 'Network connection error. Please check your internet and try again.';
  }
  return trimmed;
}

export function inferAlertTone(
  title: string,
  actions?: PrettyAlertAction[]
): PrettyAlertTone {
  if (actions?.some((a) => a.style === 'destructive')) return 'warning';
  const lower = title.toLowerCase();
  if (
    lower.includes('error') ||
    lower.includes('failed') ||
    lower.includes('ব্যর্থ') ||
    lower.includes('হয়নি') ||
    lower.includes('হয়নি') ||
    lower.includes('অবৈধ') ||
    lower.includes('অনুমতি')
  ) {
    return 'error';
  }
  if (
    lower.includes('success') ||
    lower.includes('সফল') ||
    lower.includes('সম্পন্ন') ||
    lower.includes('submitted')
  ) {
    return 'success';
  }
  if (
    lower.includes('required') ||
    lower.includes('missing') ||
    lower.includes('অসম্পূর্ণ') ||
    lower.includes('দিন') ||
    lower.includes('নির্বাচন') ||
    lower.includes('বাতিল')
  ) {
    return 'warning';
  }
  return 'info';
}

export function usePrettyAlert() {
  const [alertState, setAlertState] = useState<PrettyAlertState | null>(null);

  const showAlert = (
    title: string,
    message?: string,
    actionsOrTone?: PrettyAlertAction[] | PrettyAlertTone,
    explicitTone?: PrettyAlertTone
  ) => {
    const actions = Array.isArray(actionsOrTone) ? actionsOrTone : undefined;
    const tone =
      typeof actionsOrTone === 'string'
        ? actionsOrTone
        : explicitTone || inferAlertTone(title, actions);
    setAlertState({ title, message, actions, tone });
  };

  const hideAlert = () => setAlertState(null);

  return { alertState, showAlert, hideAlert };
}

export const PrettyAlertModal: React.FC<PrettyAlertModalProps> = ({
  alert,
  onDismiss,
  colors = LIGHT_COLORS,
  lang = 'bn',
}) => {
  const scaleAnim = useRef(new Animated.Value(0.92)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (alert) {
      scaleAnim.setValue(0.92);
      opacityAnim.setValue(0);
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 7,
          tension: 110,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [alert, scaleAnim, opacityAnim]);

  if (!alert) return null;

  const tone: PrettyAlertTone = alert.tone || inferAlertTone(alert.title, alert.actions);

  const toneConfig = {
    error: {
      icon: 'alert-circle' as const,
      accent: colors.crimson,
      softBg: colors.crimsonSoft,
      ring: `${colors.crimson}28`,
    },
    warning: {
      icon: 'warning' as const,
      accent: colors.amber,
      softBg: colors.amberSoft,
      ring: `${colors.amber}28`,
    },
    success: {
      icon: 'checkmark-circle' as const,
      accent: colors.primary,
      softBg: colors.primarySoft,
      ring: `${colors.primary}28`,
    },
    info: {
      icon: 'information-circle' as const,
      accent: colors.primary,
      softBg: colors.primarySoft,
      ring: `${colors.primary}28`,
    },
  }[tone];

  const actions: PrettyAlertAction[] =
    alert.actions && alert.actions.length > 0
      ? alert.actions
      : [
          {
            text: lang === 'bn' ? 'ঠিক আছে' : 'OK',
            style: tone === 'error' ? 'destructive' : 'default',
          },
        ];

  const displayMessage = formatAlertMessage(alert.message, lang);
  const cancelAction = actions.find((a) => a.style === 'cancel');

  const handleBackdropPress = () => {
    onDismiss();
    if (cancelAction?.onPress) {
      void cancelAction.onPress();
    }
  };

  return (
    <Modal
      visible={Boolean(alert)}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleBackdropPress}
    >
      <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleBackdropPress} />
        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Subtle Top Accent Bar */}
          <View style={[styles.topStrip, { backgroundColor: toneConfig.accent }]} />

          <View style={styles.body}>
            {/* Layered Icon Halo */}
            <View style={[styles.outerHalo, { backgroundColor: toneConfig.ring }]}>
              <View style={[styles.innerBadge, { backgroundColor: toneConfig.softBg }]}>
                <Ionicons name={toneConfig.icon} size={30} color={toneConfig.accent} />
              </View>
            </View>

            <Text style={[styles.title, { color: colors.text }]}>{alert.title}</Text>

            {displayMessage ? (
              <Text style={[styles.message, { color: colors.textMuted }]}>
                {displayMessage}
              </Text>
            ) : null}

            <View
              style={[
                styles.actionsRow,
                actions.length > 2 && { flexDirection: 'column' },
              ]}
            >
              {actions.map((act, idx) => {
                const isCancel = act.style === 'cancel';
                const isDestructive = act.style === 'destructive';
                const bg = isCancel
                  ? colors.cardAlt
                  : isDestructive
                  ? colors.crimson
                  : colors.primary;
                const txtColor = isCancel ? colors.text : '#FFFFFF';
                const borderColor = isCancel ? colors.border : bg;

                return (
                  <TouchableOpacity
                    key={`${act.text}-${idx}`}
                    activeOpacity={0.85}
                    onPress={() => {
                      onDismiss();
                      if (act.onPress) void act.onPress();
                    }}
                    style={[
                      styles.btn,
                      {
                        flex: actions.length <= 2 ? 1 : undefined,
                        backgroundColor: bg,
                        borderColor,
                      },
                    ]}
                  >
                    <Text style={[styles.btnText, { color: txtColor }]}>{act.text}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 20, 38, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 350,
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
  },
  topStrip: {
    height: 4,
    width: '100%',
  },
  body: {
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 20,
    alignItems: 'center',
  },
  outerHalo: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  innerBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.2,
  },
  message: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '500',
    textAlign: 'center',
    marginTop: 8,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 20,
  },
  btn: {
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 14,
    fontWeight: '800',
  },
});
