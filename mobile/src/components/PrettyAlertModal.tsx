import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Pressable,
  PanResponder,
  Platform,
  StatusBar,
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

export interface ModernToastProps {
  visible: boolean;
  title: string;
  message?: string;
  tone?: PrettyAlertTone;
  colors?: AppColors;
  onDismiss: () => void;
  durationMs?: number;
  topOffset?: number;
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
  if (
    lower.includes('auth/invalid-credential') ||
    lower.includes('auth/wrong-password') ||
    lower.includes('auth/user-not-found') ||
    lower.includes('auth/invalid-email')
  ) {
    return lang === 'bn'
      ? 'রুম আইডি, লগইন নাম অথবা পিন সঠিক নয় (অথবা অ্যাকাউন্টটি মুছে ফেলা হয়েছে)। অনুগ্রহ করে মিলিয়ে আবার চেষ্টা করুন।'
      : 'Invalid Room ID, Login Name, or PIN (or account removed). Please verify and try again.';
  }
  if (lower.includes('auth/user-disabled')) {
    return lang === 'bn'
      ? 'আপনার অ্যাকাউন্ট নিষ্ক্রিয় করা হয়েছে। অনুগ্রহ করে মালিকের সাথে যোগাযোগ করুন।'
      : 'Your account has been disabled. Please contact the room owner.';
  }
  if (lower.includes('auth/too-many-requests')) {
    return lang === 'bn'
      ? 'অনেকবার ভুল চেষ্টার কারণে সাময়িকভাবে ব্লক করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
      : 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (lower.includes('network-request-failed') || lower.includes('failed to fetch')) {
    return lang === 'bn'
      ? 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। অনুগ্রহ করে নেটওয়ার্ক চেক করে আবার চেষ্টা করুন।'
      : 'Network connection error. Please check your internet and try again.';
  }
  return trimmed.replace(/^Firebase:\s*Error\s*\(([^)]+)\)\.?\s*$/i, '$1');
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

function getToneConfig(tone: PrettyAlertTone, colors: AppColors) {
  return {
    error: {
      icon: 'alert-circle' as const,
      accent: colors.crimson,
      softBg: colors.crimsonSoft,
      ring: `${colors.crimson}24`,
      border: `${colors.crimson}3D`,
    },
    warning: {
      icon: 'warning' as const,
      accent: colors.amber,
      softBg: colors.amberSoft,
      ring: `${colors.amber}24`,
      border: `${colors.amber}3D`,
    },
    success: {
      icon: 'checkmark-circle' as const,
      accent: colors.primary,
      softBg: colors.primarySoft,
      ring: `${colors.primary}24`,
      border: `${colors.primary}3D`,
    },
    info: {
      icon: 'information-circle' as const,
      accent: colors.primary,
      softBg: colors.primarySoft,
      ring: `${colors.primary}24`,
      border: `${colors.primary}3D`,
    },
  }[tone];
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

/**
 * Modern floating Toast UI card with spring entrance, swipe-up dismissal,
 * glowing tone badge, and animated auto-dismiss progress bar.
 */
export const ModernToastBanner: React.FC<ModernToastProps> = ({
  visible,
  title,
  message,
  tone = 'info',
  colors = LIGHT_COLORS,
  onDismiss,
  durationMs,
  topOffset,
}) => {
  const translateY = useRef(new Animated.Value(-72)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.95)).current;
  const progress = useRef(new Animated.Value(1)).current;
  const closingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const effectiveDuration = durationMs ?? (tone === 'error' || tone === 'warning' ? 4600 : 3400);

  const dismissSmooth = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: -64,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: 0.96,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onDismiss();
    });
  }, [onDismiss, opacity, scale, translateY]);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) => Math.abs(g.dy) > 6 && g.dy < 0,
      onPanResponderMove: (_evt, g) => {
        if (g.dy < 0) {
          translateY.setValue(g.dy);
        }
      },
      onPanResponderRelease: (_evt, g) => {
        if (g.dy < -24 || g.vy < -0.4) {
          dismissSmooth();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            friction: 7,
            tension: 110,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  useEffect(() => {
    if (!visible) return;
    closingRef.current = false;
    translateY.setValue(-72);
    opacity.setValue(0);
    scale.setValue(0.95);
    progress.setValue(1);

    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        friction: 7.5,
        tension: 95,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        friction: 7.5,
        tension: 95,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();

    Animated.timing(progress, {
      toValue: 0,
      duration: effectiveDuration,
      useNativeDriver: false,
    }).start();

    timerRef.current = setTimeout(() => {
      dismissSmooth();
    }, effectiveDuration);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [visible, title, message, tone, effectiveDuration, dismissSmooth, opacity, progress, scale, translateY]);

  if (!visible) return null;

  const toneConfig = getToneConfig(tone, colors);
  const surfaceBg = colors.mode === 'dark' ? '#181822' : '#0F172A';
  const toastBorder =
    tone === 'error'
      ? 'rgba(248, 113, 113, 0.35)'
      : tone === 'warning'
      ? 'rgba(251, 191, 36, 0.35)'
      : 'rgba(52, 211, 153, 0.32)';
  const iconGlowBg =
    tone === 'error'
      ? 'rgba(248, 113, 113, 0.16)'
      : tone === 'warning'
      ? 'rgba(251, 191, 36, 0.16)'
      : 'rgba(52, 211, 153, 0.16)';
  const iconColor =
    tone === 'error' ? '#F87171' : tone === 'warning' ? '#FBBF24' : '#34D399';
  const defaultTop =
    topOffset ??
    (Platform.OS === 'ios' ? 54 : Math.max((StatusBar.currentHeight || 24) + 10, 34));

  const progressWidth = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.toastPortal, { top: defaultTop }]}
    >
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.toastCard,
          {
            backgroundColor: surfaceBg,
            borderColor: toastBorder,
            shadowColor: '#000000',
            opacity,
            transform: [{ translateY }, { scale }],
          },
        ]}
      >
        <View style={styles.toastRow}>
          <View style={[styles.toastIconWrap, { backgroundColor: iconGlowBg, borderColor: toastBorder }]}>
            <Ionicons name={toneConfig.icon} size={20} color={iconColor} />
          </View>

          <View style={styles.toastTextWrap}>
            <Text
              style={[styles.toastTitle, { color: '#FFFFFF' }]}
              numberOfLines={message ? 2 : 3}
            >
              {title}
            </Text>
            {message ? (
              <Text
                style={[styles.toastMessage, { color: '#CBD5E1' }]}
                numberOfLines={4}
              >
                {message}
              </Text>
            ) : null}
          </View>

          <TouchableOpacity
            onPress={dismissSmooth}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.75}
            style={[styles.toastCloseBtn, { backgroundColor: 'rgba(255,255,255,0.10)' }]}
          >
            <Ionicons name="close" size={15} color="#CBD5E1" />
          </TouchableOpacity>
        </View>

        <View style={[styles.toastProgressTrack, { backgroundColor: 'rgba(255,255,255,0.08)' }]}>
          <Animated.View
            style={[
              styles.toastProgressFill,
              {
                backgroundColor: iconColor,
                width: progressWidth,
              },
            ]}
          />
        </View>
      </Animated.View>
    </View>
  );
};

export const PrettyAlertModal: React.FC<PrettyAlertModalProps> = ({
  alert,
  onDismiss,
  colors = LIGHT_COLORS,
  lang = 'bn',
}) => {
  const scaleAnim = useRef(new Animated.Value(0.94)).current;
  const translateYAnim = useRef(new Animated.Value(20)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  const hasCustomActions = Boolean(alert?.actions && alert.actions.length > 0);

  useEffect(() => {
    if (alert && hasCustomActions) {
      scaleAnim.setValue(0.94);
      translateYAnim.setValue(20);
      opacityAnim.setValue(0);
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 7.5,
          tension: 105,
          useNativeDriver: true,
        }),
        Animated.spring(translateYAnim, {
          toValue: 0,
          friction: 7.5,
          tension: 105,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [alert, hasCustomActions, scaleAnim, translateYAnim, opacityAnim]);

  if (!alert) return null;

  const tone: PrettyAlertTone = alert.tone || inferAlertTone(alert.title, alert.actions);
  const toneConfig = getToneConfig(tone, colors);
  const displayMessage = formatAlertMessage(alert.message, lang);

  // Pop-up messages without interactive action buttons render as modern floating Toast UI
  if (!hasCustomActions) {
    return (
      <Modal
        visible={Boolean(alert)}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={onDismiss}
      >
        <View style={styles.toastModalRoot} pointerEvents="box-none">
          <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} />
          <ModernToastBanner
            visible={Boolean(alert)}
            title={alert.title}
            message={displayMessage || undefined}
            tone={tone}
            colors={colors}
            onDismiss={onDismiss}
          />
        </View>
      </Modal>
    );
  }

  // Confirmation dialogs with interactive action buttons render as a sleek modern dialog card
  const actions: PrettyAlertAction[] = alert.actions!;
  const cancelAction = actions.find((a) => a.style === 'cancel');
  const surfaceBg = colors.mode === 'dark' ? '#13141A' : '#FFFFFF';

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
              backgroundColor: surfaceBg,
              borderColor: colors.border,
              transform: [{ translateY: translateYAnim }, { scale: scaleAnim }],
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={[styles.dialogIconBox, { backgroundColor: toneConfig.softBg, borderColor: toneConfig.ring }]}>
              <Ionicons name={toneConfig.icon} size={24} color={toneConfig.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.text }]}>{alert.title}</Text>
              {displayMessage ? (
                <Text style={[styles.message, { color: colors.textMuted }]}>
                  {displayMessage}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={handleBackdropPress}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={[styles.dialogCloseBtn, { backgroundColor: colors.cardAlt }]}
            >
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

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
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  toastModalRoot: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  toastPortal: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 9999,
  },
  toastCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 18,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 22,
  },
  toastRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
    gap: 12,
  },
  toastIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastTextWrap: {
    flex: 1,
  },
  toastTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: -0.15,
  },
  toastMessage: {
    fontSize: 12.2,
    lineHeight: 17.5,
    fontWeight: '500',
    marginTop: 2,
  },
  toastCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastProgressTrack: {
    height: 2.5,
    width: '100%',
  },
  toastProgressFill: {
    height: '100%',
    borderRadius: 2,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 10, 20, 0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    elevation: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.24,
    shadowRadius: 24,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  dialogIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  dialogCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16.5,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  message: {
    fontSize: 13.5,
    lineHeight: 19.5,
    fontWeight: '500',
    marginTop: 5,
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
    fontSize: 13.5,
    fontWeight: '800',
  },
});
