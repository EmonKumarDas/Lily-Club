import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  Image,
  ImageBackground,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Linking,
  StatusBar,
  Animated,
  PanResponder,
  Share,
  AppState,
  Platform,
  BackHandler,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import * as Updates from 'expo-updates';
import * as Notifications from 'expo-notifications';
import * as WebBrowser from 'expo-web-browser';
import { useVideoPlayer, VideoView } from 'expo-video';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { GoogleAuthProvider, signInWithCredential, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore/lite';
import NetInfo from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import { firebaseAuth, firestore, GOOGLE_WEB_CLIENT_ID } from './src/firebase';
import { LIGHT_COLORS, DARK_COLORS, ThemeMode } from './src/theme';
import {
  apiFetch,
  getServerUrl,
  setServerUrl,
  setAuthToken,
  getAuthToken,
  clearAllMobileCachedData,
  generateIdempotencyKey,
  DEFAULT_SERVER_URL,
  CLIENT_APP_VERSION,
  setOnUnauthorizedHandler,
} from './src/api';
import { verifySessionIntegrity } from './src/firebaseBackend';
import {
  formatDualDateFromYMD,
  formatTime12,
  formatCurrency,
  toBanglaDigits,
  getTodayDhakaYMD,
  EN_MONTHS,
  EN_MONTHS_BN,
} from './src/dateUtils';
import { BookingModal } from './src/components/BookingModal';
import { BookingDetailSheet } from './src/components/BookingDetailSheet';
import { DatePickerModal } from './src/components/DatePickerModal';
import { SafeScreen, useResponsiveLayout } from './src/components/ScreenShell';
import { ModernToastBanner, PrettyAlertModal, usePrettyAlert } from './src/components/PrettyAlertModal';

SplashScreen.preventAutoHideAsync().catch(() => { });

GoogleSignin.configure({
  webClientId: GOOGLE_WEB_CLIENT_ID,
});

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type TabKey = 'home' | 'calendar' | 'bookings' | 'customers' | 'more';

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export default function App() {
  const [updatePopup, setUpdatePopup] = useState<
    | { kind: 'OTA' }
    | { kind: 'APK'; version: string; url: string; notesBn?: string; notesEn?: string }
    | null
  >(null);
  const [reloadingUpdate, setReloadingUpdate] = useState(false);
  const { alertState: rootAlertState, showAlert: showRootAlert, hideAlert: hideRootAlert } = usePrettyAlert();

  const checkForAppUpdates = useCallback(async (manual = false) => {
    let foundUpdate = false;
    try {
      if (!__DEV__ && Updates.isEnabled) {
        const res = await Updates.checkForUpdateAsync();
        if (res.isAvailable) {
          await Updates.fetchUpdateAsync();
          setUpdatePopup({ kind: 'OTA' });
          foundUpdate = true;
          return;
        }
      }
    } catch {
      // Ignore OTA check errors when offline or in dev
    }

    try {
      const snap = await getDoc(doc(firestore, 'app_config', 'version'));
      if (snap.exists()) {
        const data = snap.data();
        if (
          typeof data?.latestVersion === 'string' &&
          compareSemver(data.latestVersion, CLIENT_APP_VERSION) > 0 &&
          typeof data?.updateUrl === 'string' &&
          data.updateUrl.trim().length > 0
        ) {
          setUpdatePopup({
            kind: 'APK',
            version: data.latestVersion,
            url: data.updateUrl.trim(),
            notesBn: data.releaseNotesBn,
            notesEn: data.releaseNotesEn,
          });
          foundUpdate = true;
          return;
        }
      }
    } catch {
      // Ignore config check errors when offline
    }

    if (manual && !foundUpdate) {
      showRootAlert(
        'আপডেট চেক সম্পন্ন',
        'আপনি বর্তমানে অ্যাপের সর্বশেষ সংস্করণ ব্যবহার করছেন।',
        'success'
      );
    }
  }, []);

  useEffect(() => {
    void checkForAppUpdates();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void checkForAppUpdates();
      }
    });
    return () => sub.remove();
  }, [checkForAppUpdates]);

  const handleApplyUpdate = async () => {
    if (!updatePopup) return;
    if (updatePopup.kind === 'OTA') {
      setReloadingUpdate(true);
      try {
        await Updates.reloadAsync();
      } catch {
        setReloadingUpdate(false);
        setUpdatePopup(null);
      }
    } else {
      setUpdatePopup(null);
      await Linking.openURL(updatePopup.url);
    }
  };

  return (
    <>
      <MainApp onCheckUpdates={() => void checkForAppUpdates(true)} />
      <Modal
        visible={Boolean(updatePopup)}
        transparent
        animationType="fade"
        onRequestClose={() => setUpdatePopup(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(6, 32, 59, 0.55)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 24,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 360,
              backgroundColor: '#FFFFFF',
              borderRadius: 20,
              padding: 22,
              gap: 12,
              elevation: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  backgroundColor: '#E8F7EE',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="cloud-download-outline" size={22} color="#0A7B3E" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
                  নতুন আপডেট পাওয়া গেছে!
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#64748B' }}>
                  {updatePopup?.kind === 'APK'
                    ? `Version ${updatePopup.version}`
                    : 'New App Update Ready'}
                </Text>
              </View>
            </View>

            <Text style={{ fontSize: 13.5, lineHeight: 20, color: '#334155' }}>
              {updatePopup?.kind === 'OTA'
                ? 'অ্যাপের নতুন ফিচার ও উন্নতি ডাউনলোড হয়েছে। এখনই রিস্টার্ট করে আপডেটটি চালু করুন।'
                : updatePopup?.notesBn ||
                  'অ্যাপের নতুন সংস্করণ প্রকাশিত হয়েছে। অনুগ্রহ করে আপডেট করুন।'}
            </Text>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                onPress={() => setUpdatePopup(null)}
                disabled={reloadingUpdate}
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: '#F1F5F9',
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#475569' }}>
                  পরে
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleApplyUpdate}
                disabled={reloadingUpdate}
                style={{
                  flex: 1.4,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: '#0A7B3E',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {reloadingUpdate ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                    {updatePopup?.kind === 'OTA' ? 'এখনই আপডেট করুন' : 'ডাউনলোড করুন'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <PrettyAlertModal alert={rootAlertState} onDismiss={hideRootAlert} colors={LIGHT_COLORS} lang="bn" />
    </>
  );
}

const VideoSplash: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const player = useVideoPlayer(require('./assets/splash_animation.mp4'), (p) => {
    p.loop = false;
    p.muted = true;
    p.play();
  });

  useEffect(() => {
    if (!onDone) return;
    const sub = player.addListener('playToEnd', () => {
      onDone();
    });
    return () => sub.remove();
  }, [player, onDone]);

  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
      <StatusBar barStyle="dark-content" />
      <VideoView
        player={player}
        style={{ width: '100%', height: '100%' }}
        contentFit="cover"
        nativeControls={false}
      />
    </View>
  );
};

function MainApp({ onCheckUpdates }: { onCheckUpdates: () => void }) {
  const { horizontalPad, summaryCardWidth, calCellSize } = useResponsiveLayout();
  const [themeMode, setThemeMode] = useState<ThemeMode>('light'); // Default white mode; persisted Pure Dark supported
  const [lang, setLang] = useState<'bn' | 'en'>('bn');
  const baseColors = themeMode === 'light' ? LIGHT_COLORS : DARK_COLORS;

  useEffect(() => {
    AsyncStorage.getItem('lily_mobile_theme')
      .then((saved) => {
        if (saved === 'dark' || saved === 'light') setThemeMode(saved);
      })
      .catch(() => {});
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : 'light';
      AsyncStorage.setItem('lily_mobile_theme', next).catch(() => {});
      return next;
    });
  }, []);

  // Splash & Network State
  const [showSplash, setShowSplash] = useState(true);
  const splashScale = useRef(new Animated.Value(0.65)).current;
  const splashOpacity = useRef(new Animated.Value(0)).current;
  const splashPulse = useRef(new Animated.Value(1)).current;
  const [isOffline, setIsOffline] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Auth & Room State
  const [authLoading, setAuthLoading] = useState(true);
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [user, setUser] = useState<any | null>(null);
  const [rooms, setRooms] = useState<any[]>([]);
  const [activeRoom, setActiveRoom] = useState<any | null>(null);
  const [lastActiveRoom, setLastActiveRoom] = useState<any | null>(null);
  const [activeRole, setActiveRole] = useState<string>('VIEWER');

  // Rebuilt Login Form State (tabs ONLY choose displayed form; role comes strictly from server)
  const [loginRoleTab, setLoginRoleTab] = useState<'OWNER' | 'MANAGER' | 'STAFF'>('OWNER');
  const [memberLoginMode, setMemberLoginMode] = useState<'PIN' | 'INVITE'>('PIN');
  const [memberRoomId, setMemberRoomId] = useState('');
  const [memberInviteCode, setMemberInviteCode] = useState('');
  const [memberLoginName, setMemberLoginName] = useState('');
  const [memberPin, setMemberPin] = useState('');
  const [memberSubmitting, setMemberSubmitting] = useState(false);

  // Owner-Only Invites, PIN Reset & Devices Modal State
  const [teamAccessModalOpen, setTeamAccessModalOpen] = useState(false);
  const [invitesList, setInvitesList] = useState<any[]>([]);
  const [devicesList, setDevicesList] = useState<any[]>([]);
  const [newInviteName, setNewInviteName] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<'MANAGER' | 'STAFF'>('STAFF');
  const [generatedInviteCode, setGeneratedInviteCode] = useState<string | null>(null);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const colors = activeRoom?.primary_color
    ? { ...baseColors, primary: activeRoom.primary_color }
    : baseColors;

  // Navigation & Data State
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [tabHistory, setTabHistory] = useState<TabKey[]>([]);
  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'error' | 'info' | 'success'; key: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { alertState, showAlert, hideAlert } = usePrettyAlert();

  const showToast = useCallback((text: string, type: 'error' | 'info' | 'success' = 'info') => {
    setToastMsg({ text, type, key: Date.now() });
  }, []);

  const navigateTab = useCallback(
    (next: TabKey) => {
      if (next === activeTab) return;
      setTabHistory((prev) => [...prev.slice(-10), activeTab]);
      setActiveTab(next);
    },
    [activeTab]
  );

  const goBackTab = useCallback(() => {
    if (tabHistory.length > 0) {
      const prev = tabHistory[tabHistory.length - 1];
      setTabHistory((h) => h.slice(0, -1));
      setActiveTab(prev);
    } else if (activeTab !== 'home') {
      setActiveTab('home');
    } else {
      setActiveRoom(null);
    }
  }, [tabHistory, activeTab]);
  const [dashboard, setDashboard] = useState<any | null>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [halls, setHalls] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [report, setReport] = useState<any | null>(null);
  const [expenses, setExpenses] = useState<any[]>([]);

  // Filters & Modals
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCalDay, setSelectedCalDay] = useState<string | null>(null);
  const [newBookingOpen, setNewBookingOpen] = useState(false);
  const [newBookingPrefill, setNewBookingPrefill] = useState<{
    date?: string;
    hallId?: string;
    slot?: 'DAY' | 'NIGHT' | 'FULL';
  }>({});
  const [detailBookingId, setDetailBookingId] = useState<string | null>(null);
  const [addCustOpen, setAddCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [clubSettingsOpen, setClubSettingsOpen] = useState(false);
  const [editClubName, setEditClubName] = useState('');
  const [editClubAddress, setEditClubAddress] = useState('');
  const [editClubPhone, setEditClubPhone] = useState('');
  const [editClubEmail, setEditClubEmail] = useState('');
  const [editClubLogo, setEditClubLogo] = useState('');
  const [editClubColor, setEditClubColor] = useState('#0E8A44');
  const [editClubLogoScale, setEditClubLogoScale] = useState<number>(1.0);

  // Bookings Pagination (5 at a time + Load More) & Calendar Date Filter
  const [bookingsVisibleCount, setBookingsVisibleCount] = useState<number>(5);
  const [bookingsDateFrom, setBookingsDateFrom] = useState<string>('');
  const [bookingsDateTo, setBookingsDateTo] = useState<string>('');

  // Calendar Direct Month & Year Picker Modals
  const [calMonthPickerOpen, setCalMonthPickerOpen] = useState(false);
  const [calYearPickerOpen, setCalYearPickerOpen] = useState(false);

  // Full Cost Modal, Income Breakdown Modal, Revenue Breakdown Modal & Outstanding Dues Modal
  const [costModalOpen, setCostModalOpen] = useState(false);
  const [incomeModalOpen, setIncomeModalOpen] = useState(false);
  const [revenueModalOpen, setRevenueModalOpen] = useState(false);
  const [duesModalOpen, setDuesModalOpen] = useState(false);
  const [allDuesList, setAllDuesList] = useState<any[]>([]);

  // Home Calendar Period Filter, Payments & Expenses Breakdown State (Default = Running Month)
  const nowInit = new Date();
  const initYear = nowInit.getFullYear();
  const initMonth = nowInit.getMonth() + 1;
  const initLastDay = new Date(initYear, initMonth, 0).getDate();
  const initYM = `${initYear}-${String(initMonth).padStart(2, '0')}`;
  const [customFrom, setCustomFrom] = useState(`${initYM}-01`);
  const [customTo, setCustomTo] = useState(`${initYM}-${String(initLastDay).padStart(2, '0')}`);
  const [datePickerTarget, setDatePickerTarget] = useState<'FROM' | 'TO' | 'BOOKINGS_FROM' | 'BOOKINGS_TO' | null>(null);
  const [periodReport, setPeriodReport] = useState<any | null>(null);
  const [periodExpenses, setPeriodExpenses] = useState<any[]>([]);
  const [periodPayments, setPeriodPayments] = useState<any[]>([]);
  const [periodPaymentsTotal, setPeriodPaymentsTotal] = useState<number>(0);
  const [periodBookings, setPeriodBookings] = useState<any[]>([]);
  const [addExpenseOpen, setAddExpenseOpen] = useState(false);
  const [expCategory, setExpCategory] = useState<'ELECTRICITY' | 'SALARY' | 'REPAIR' | 'CLEANING' | 'DECORATION_MATERIAL' | 'FOOD' | 'OTHER'>('ELECTRICITY');
  const [expAmount, setExpAmount] = useState('');
  const [expNote, setExpNote] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const savingExpenseRef = useRef(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const savingCustomerRef = useRef(false);
  const [savingRoom, setSavingRoom] = useState(false);
  const savingRoomRef = useRef(false);
  const [savingBranding, setSavingBranding] = useState(false);
  const savingBrandingRef = useRef(false);
  const [loadingPeriod, setLoadingPeriod] = useState(false);

  // Calendar Month/Year Swipe State
  const [calMonthYM, setCalMonthYM] = useState<string>(new Date().toISOString().slice(0, 7));
  const [calBookings, setCalBookings] = useState<any[]>([]);
  const [calSwipeMode, setCalSwipeMode] = useState<'MONTH' | 'YEAR'>('MONTH');

  // Customer History Modal State
  const [custHistoryOpen, setCustHistoryOpen] = useState(false);
  const [custHistoryData, setCustHistoryData] = useState<any | null>(null);
  const [custHistoryBookings, setCustHistoryBookings] = useState<any[]>([]);
  const [custHistoryLoading, setCustHistoryLoading] = useState(false);
  const [custHistoryFilter, setCustHistoryFilter] = useState<string>('');

  // Logged-in User Personal Profile & Settings Modal State
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editProfileName, setEditProfileName] = useState('');
  const [editProfilePic, setEditProfilePic] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [showRoomCode, setShowRoomCode] = useState(false);
  const [copiedRoomCode, setCopiedRoomCode] = useState(false);
  const [regeneratingCode, setRegeneratingCode] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState('Lily Community Center');
  const [newRoomAddress, setNewRoomAddress] = useState('দক্ষিণ মধ্য হালিশহর, বন্দর, চট্টগ্রাম');
  const [newRoomPhone, setNewRoomPhone] = useState('01955 66 66 22');
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Notifications State (in-app + push)
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsList, setNotificationsList] = useState<any[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [loadingNotifs, setLoadingNotifs] = useState(false);

  const loadNotifications = useCallback(async (roomIdOverride?: string) => {
    const rid = roomIdOverride || activeRoom?.id;
    if (!rid) return;
    setLoadingNotifs(true);
    try {
      const res = await apiFetch<{ notifications: any[]; unreadCount: number }>(
        `/api/rooms/${rid}/notifications`
      );
      setNotificationsList(res.notifications || []);
      setUnreadNotifCount(Number(res.unreadCount || 0));
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingNotifs(false);
    }
  }, [activeRoom?.id]);

  useEffect(() => {
    if (!activeRoom?.id || !firebaseReady) return;
    void loadNotifications(activeRoom.id);

    let cancelled = false;
    (async () => {
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('default', {
            name: 'Default',
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: '#0A7B3E',
          });
        }
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;
        if (existingStatus !== 'granted') {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }
        if (finalStatus !== 'granted' || cancelled) return;
        const tokenResp = await Notifications.getExpoPushTokenAsync({
          projectId: '0ccd6088-a506-4db4-a284-88db7c3e3603',
        });
        if (tokenResp?.data && !cancelled) {
          await apiFetch(`/api/rooms/${activeRoom.id}/push-token`, {
            method: 'POST',
            body: JSON.stringify({ token: tokenResp.data, platform: Platform.OS }),
          });
        }
      } catch {
        // Push token registration may fail on emulators without Play Services
      }
    })();

    const sub = Notifications.addNotificationReceivedListener(() => {
      void loadNotifications(activeRoom.id);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [activeRoom?.id, firebaseReady, loadNotifications]);

  // Monitor device connectivity
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const offline = state.isConnected === false || state.isInternetReachable === false;
      setIsOffline(offline);
    });
    return () => unsub();
  }, []);

  const loadSession = useCallback(async () => {
    setServerError(null);
    let restoredFromCache = false;
    try {
      const rawCached = await AsyncStorage.getItem('lily_cached_session_v2');
      if (rawCached) {
        const parsed = JSON.parse(rawCached);
        if (parsed?.user?.id) {
          setUser(parsed.user);
          setRooms(parsed.rooms || []);
          setActiveRoom(parsed.activeRoom || null);
          setActiveRole(parsed.activeRole || 'VIEWER');
          setAuthLoading(false);
          restoredFromCache = true;
          if (parsed.activeRoom?.id) {
            const rawRoomCache = await AsyncStorage.getItem(`lily_cached_room_v2_${parsed.activeRoom.id}`);
            if (rawRoomCache) {
              const rc = JSON.parse(rawRoomCache);
              if (rc.dashboard) setDashboard(rc.dashboard);
              if (rc.bookings) {
                setBookings(rc.bookings);
                if (rc.calBookings) setCalBookings(rc.calBookings);
              }
              if (rc.halls) setHalls(rc.halls);
              if (rc.customers) setCustomers(rc.customers);
              if (rc.report) {
                setReport(rc.report);
                setPeriodReport(rc.report);
              }
              if (rc.expenses) {
                setExpenses(rc.expenses);
                setPeriodExpenses(rc.expenses);
              }
              if (rc.allDuesList) setAllDuesList(rc.allDuesList);
              if (rc.periodPayments) setPeriodPayments(rc.periodPayments);
              if (typeof rc.periodPaymentsTotal === 'number') setPeriodPaymentsTotal(rc.periodPaymentsTotal);
              if (rc.periodBookings) setPeriodBookings(rc.periodBookings);
            }
          }
        }
      }
    } catch {
      // Ignore cache read error
    }

    if (!restoredFromCache) {
      setAuthLoading(true);
    }

    try {
      await Promise.race([
        firebaseAuth.authStateReady(),
        new Promise((resolve) => setTimeout(resolve, 15000)),
      ]);
      let fbUser = firebaseAuth.currentUser;

      // Seamless silent Google Sign-In recovery if native Google account is still signed in
      if (!fbUser) {
        try {
          if (GoogleSignin.hasPreviousSignIn()) {
            const silentRes: any = await GoogleSignin.signInSilently();
            const idToken = silentRes?.data?.idToken || silentRes?.idToken;
            if (idToken) {
              const cred = await signInWithCredential(
                firebaseAuth,
                GoogleAuthProvider.credential(idToken)
              );
              fbUser = cred.user;
            }
          }
        } catch {
          // Ignore silent sign-in failure when offline; keep cached session if present
        }
      }

      if (!fbUser) {
        if (restoredFromCache && GoogleSignin.hasPreviousSignIn()) {
          // Offline with valid previous Google login & local cache: stay on Home!
          return;
        }
        setFirebaseReady(false);
        await AsyncStorage.removeItem('lily_cached_session_v2').catch(() => {});
        await setAuthToken(null);
        setUser(null);
        setActiveRoom(null);
        return;
      }

      setFirebaseReady(true);

      const integrity = await verifySessionIntegrity({
        requireExistingUserDoc: restoredFromCache,
      });
      if (!integrity.valid) {
        setFirebaseReady(false);
        await GoogleSignin.signOut().catch(() => {});
        await setAuthToken(null);
        clearRoomMemory();
        setRooms([]);
        setLastActiveRoom(null);
        setUser(null);
        setActiveRoom(null);
        return;
      }
      await setAuthToken(fbUser.uid);

      const me = await Promise.race([
        apiFetch<{
          authenticated: boolean;
          user: any;
          userRooms?: any[];
          rooms?: any[];
          activeRoom: any;
          activeMember: any;
        }>('/api/auth/me'),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('ইন্টারনেট সংযোগ ধীরগতির, অনুগ্রহ করে পুনরায় চেষ্টা করুন।')), 35000)
        ),
      ]);

      const nextRooms = me.userRooms || me.rooms || [];
      const nextActiveRoom = me.activeRoom || null;
      const nextRole = me.activeMember?.role || 'VIEWER';
      setUser(me.user);
      setRooms(nextRooms);
      setActiveRoom(nextActiveRoom);
      setActiveRole(nextRole);
      await AsyncStorage.setItem(
        'lily_cached_session_v2',
        JSON.stringify({
          user: me.user,
          rooms: nextRooms,
          activeRoom: nextActiveRoom,
          activeRole: nextRole,
        })
      ).catch(() => {});
    } catch (err: any) {
      if (err?.status === 401) {
        setFirebaseReady(false);
        await GoogleSignin.signOut().catch(() => {});
        await signOut(firebaseAuth).catch(() => {});
        await AsyncStorage.removeItem('lily_cached_session_v2').catch(() => {});
        await setAuthToken(null);
        clearRoomMemory();
        setRooms([]);
        setLastActiveRoom(null);
        setUser(null);
        setActiveRoom(null);
      } else if (!restoredFromCache) {
        setServerError(err?.message || 'Connection error');
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    Animated.parallel([
      Animated.spring(splashScale, { toValue: 1, friction: 5, tension: 70, useNativeDriver: true }),
      Animated.timing(splashOpacity, { toValue: 1, duration: 500, useNativeDriver: true }),
    ]).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(splashPulse, { toValue: 1.08, duration: 650, useNativeDriver: true }),
        Animated.timing(splashPulse, { toValue: 1, duration: 650, useNativeDriver: true }),
      ])
    ).start();
    (async () => {
      await SplashScreen.hideAsync().catch(() => { });
      void loadSession();
      setTimeout(() => {
        setShowSplash(false);
      }, 2200);
    })();
  }, [loadSession, splashScale, splashOpacity, splashPulse]);

  const loadRoomData = useCallback(async (forceRefresh = false) => {
    if (!activeRoom || !firebaseReady) return;
    setServerError(null);
    setRefreshing(true);
    try {
      const canLoadMoney = activeRole === 'OWNER' || activeRole === 'MANAGER';
      const nowYMD = getTodayDhakaYMD();
      const ym = nowYMD.slice(0, 7);
      const [yNum, mNum] = ym.split('-').map(Number);
      const lastDay = String(new Date(Date.UTC(yNum, mNum, 0)).getUTCDate()).padStart(2, '0');
      const monthFrom = `${ym}-01`;
      const monthTo = `${ym}-${lastDay}`;
      const rf = forceRefresh ? '?refresh=1' : '';

      const [dashRes, bRes, hRes, cRes, repRes, expRes, payRes, allRepRes] = await Promise.all([
        apiFetch<{ dashboard: any }>(`/api/rooms/${activeRoom.id}/dashboard${rf}`),
        apiFetch<{ bookings: any[] }>(`/api/rooms/${activeRoom.id}/bookings?limit=500`),
        apiFetch<{ halls: any[] }>(`/api/rooms/${activeRoom.id}/halls`),
        apiFetch<{ customers: any[] }>(`/api/rooms/${activeRoom.id}/customers?limit=300`),
        canLoadMoney
          ? apiFetch<{ report: any }>(`/api/rooms/${activeRoom.id}/reports?dateFrom=${monthFrom}&dateTo=${monthTo}`).catch(() => null)
          : Promise.resolve(null),
        canLoadMoney
          ? apiFetch<{ expenses: any[] }>(`/api/rooms/${activeRoom.id}/expenses?dateFrom=${monthFrom}&dateTo=${monthTo}`).catch(() => null)
          : Promise.resolve(null),
        canLoadMoney
          ? apiFetch<{ payments: any[]; netTotalAmount: number }>(`/api/rooms/${activeRoom.id}/payments?dateFrom=${monthFrom}&dateTo=${monthTo}`).catch(() => null)
          : Promise.resolve(null),
        canLoadMoney
          ? apiFetch<{ report: any }>(`/api/rooms/${activeRoom.id}/reports?dateFrom=2020-01-01&dateTo=2035-12-31`).catch(() => null)
          : Promise.resolve(null),
      ]);

      const loadedBookings = bRes.bookings || [];
      setDashboard(dashRes.dashboard);
      setBookings(loadedBookings);
      setHalls(hRes.halls || []);
      setCustomers(cRes.customers || []);

      if (canLoadMoney) {
        if (!customFrom) setCustomFrom(monthFrom);
        if (!customTo) setCustomTo(monthTo);
        if (dashRes.dashboard?.currentMonthYM && !calMonthYM) {
          setCalMonthYM(dashRes.dashboard.currentMonthYM);
        }
        if (repRes?.report) {
          setReport(repRes.report);
          if (customFrom === monthFrom && customTo === monthTo) {
            setPeriodReport(repRes.report);
          }
        }
        if (expRes?.expenses) {
          setExpenses(expRes.expenses);
          if (customFrom === monthFrom && customTo === monthTo) {
            setPeriodExpenses(expRes.expenses);
          }
        }
        if (payRes && customFrom === monthFrom && customTo === monthTo) {
          setPeriodPayments(payRes.payments || []);
          setPeriodPaymentsTotal(payRes.netTotalAmount ?? 0);
          setPeriodBookings(
            loadedBookings.filter(
              (b) => b.status !== 'CANCELLED' && b.event_date >= monthFrom && b.event_date <= monthTo
            )
          );
        }
        const duesList = allRepRes?.report?.outstandingDuesList || [];
        setAllDuesList(duesList);

        await AsyncStorage.setItem(
          `lily_cached_room_v2_${activeRoom.id}`,
          JSON.stringify({
            dashboard: dashRes.dashboard,
            bookings: loadedBookings,
            halls: hRes.halls || [],
            customers: cRes.customers || [],
            report: repRes?.report || null,
            expenses: expRes?.expenses || [],
            allDuesList: duesList,
            periodPayments: payRes?.payments || [],
            periodPaymentsTotal: payRes?.netTotalAmount ?? 0,
            periodBookings: loadedBookings.filter(
              (b) => b.status !== 'CANCELLED' && b.event_date >= monthFrom && b.event_date <= monthTo
            ),
          })
        ).catch(() => {});
      } else {
        await AsyncStorage.setItem(
          `lily_cached_room_v2_${activeRoom.id}`,
          JSON.stringify({
            dashboard: dashRes.dashboard,
            bookings: loadedBookings,
            halls: hRes.halls || [],
            customers: cRes.customers || [],
          })
        ).catch(() => {});
      }
    } catch (err: any) {
      if (err?.isOffline) {
        setServerError(err.message);
      }
    } finally {
      setRefreshing(false);
    }
  }, [activeRoom, activeRole, firebaseReady, customFrom, customTo, calMonthYM]);

  useEffect(() => {
    if (activeRoom && firebaseReady) {
      void loadRoomData();
    }
  }, [activeRoom?.id, activeRole, firebaseReady]);

  // Load Period-Specific Revenue, Payments & Expenses for Home Calendar Filter (Default = Running Month)
  const loadPeriodFinancials = useCallback(async () => {
    if (!activeRoom || !firebaseReady || (activeRole !== 'OWNER' && activeRole !== 'MANAGER')) return;
    const todayYMD = dashboard?.todayYMD || getTodayDhakaYMD();
    const y = parseInt(todayYMD.slice(0, 4), 10);
    const m = parseInt(todayYMD.slice(5, 7), 10);
    const lastDay = new Date(y, m, 0).getDate();
    const ym = todayYMD.slice(0, 7);

    const df = /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom : `${ym}-01`;
    const dt = /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? customTo : `${ym}-${String(lastDay).padStart(2, '0')}`;

    setLoadingPeriod(true);
    try {
      const [repRes, expRes, payRes, bRes] = await Promise.all([
        apiFetch<{ report: any }>(`/api/rooms/${activeRoom.id}/reports?dateFrom=${df}&dateTo=${dt}`),
        apiFetch<{ expenses: any[] }>(`/api/rooms/${activeRoom.id}/expenses?dateFrom=${df}&dateTo=${dt}&limit=100`),
        apiFetch<{ payments: any[]; netTotalAmount: number }>(`/api/rooms/${activeRoom.id}/payments?dateFrom=${df}&dateTo=${dt}&limit=100`),
        apiFetch<{ bookings: any[] }>(`/api/rooms/${activeRoom.id}/bookings?dateFrom=${df}&dateTo=${dt}&limit=200`),
      ]);
      setPeriodReport(repRes.report);
      setPeriodExpenses(expRes.expenses || []);
      setPeriodPayments(payRes.payments || []);
      setPeriodPaymentsTotal(payRes.netTotalAmount ?? 0);
      setPeriodBookings((bRes.bookings || []).filter((b) => b.status !== 'CANCELLED'));
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingPeriod(false);
    }
  }, [activeRoom?.id, activeRole, firebaseReady, customFrom, customTo, dashboard?.todayYMD]);

  useEffect(() => {
    if (activeRoom && firebaseReady) void loadPeriodFinancials();
  }, [activeRoom?.id, firebaseReady, customFrom, customTo, loadPeriodFinancials]);

  // Instant in-memory Calendar Month/Year filter (zero extra network roundtrips)
  useEffect(() => {
    if (!activeRoom || !/^\d{4}-\d{2}$/.test(calMonthYM)) return;
    const mFrom = `${calMonthYM}-01`;
    const mTo = `${calMonthYM}-31`;
    setCalBookings(bookings.filter((b) => b.event_date >= mFrom && b.event_date <= mTo));
  }, [activeRoom?.id, calMonthYM, bookings]);

  const shiftCalMonth = useCallback((deltaMonths: number) => {
    setCalMonthYM((prev) => {
      const [y, m] = prev.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    });
  }, []);

  const calPanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 28 && Math.abs(g.dy) < 28,
      onPanResponderRelease: (_, g) => {
        if (g.dx < -45) {
          shiftCalMonth(calSwipeMode === 'YEAR' ? 12 : 1);
        } else if (g.dx > 45) {
          shiftCalMonth(calSwipeMode === 'YEAR' ? -12 : -1);
        }
      },
    })
  ).current;

  const openCustomerHistory = async (c: any) => {
    if (!activeRoom) return;
    setCustHistoryData(c);
    setCustHistoryFilter('');
    setCustHistoryOpen(true);
    setCustHistoryLoading(true);
    try {
      const res = await apiFetch<{ customer: any; bookings: any[] }>(
        `/api/rooms/${activeRoom.id}/customers/${c.id}`
      );
      setCustHistoryData(res.customer || c);
      setCustHistoryBookings(res.bookings || []);
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setCustHistoryLoading(false);
    }
  };

  const handleAddExpense = async () => {
    if (savingExpenseRef.current || savingExpense) return;
    const amt = parseFloat(expAmount);
    if (!activeRoom || !amt || amt <= 0) {
      showAlert(lang === 'bn' ? 'সঠিক পরিমাণ দিন' : 'Enter valid amount', undefined, 'warning');
      return;
    }
    savingExpenseRef.current = true;
    setSavingExpense(true);
    try {
      await apiFetch(`/api/rooms/${activeRoom.id}/expenses`, {
        method: 'POST',
        body: JSON.stringify({
          category: expCategory,
          amount: amt,
          note: expNote.trim() || null,
          expense_date: dashboard?.todayYMD || getTodayDhakaYMD(),
        }),
      });
      setExpAmount('');
      setExpNote('');
      setAddExpenseOpen(false);
      showToast(lang === 'bn' ? 'খরচ সংরক্ষণ করা হয়েছে!' : 'Expense saved!', 'success');
      void Promise.all([loadRoomData(), loadPeriodFinancials()]);
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingExpense(false);
      savingExpenseRef.current = false;
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadRoomData(true);
    setRefreshing(false);
  };

  const actionLockRef = useRef(false);
  const pendingHandoffRef = useRef<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const checkPendingGoogleHandoff = useCallback(async () => {
    const handoffId = pendingHandoffRef.current;
    if (!handoffId) return;
    try {
      const res = await apiFetch<{ pending: boolean; token?: string }>('/api/auth/google/poll', {
        method: 'POST',
        body: JSON.stringify({ handoffId }),
      });
      if (!res.pending && res.token) {
        pendingHandoffRef.current = null;
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        await setAuthToken(res.token);
        setActiveTab('home');
        await loadSession();
      }
    } catch { }
  }, [loadSession]);

  useEffect(() => {
    const subAppState = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && pendingHandoffRef.current) {
        void checkPendingGoogleHandoff();
      }
    });
    const subLink = Linking.addEventListener('url', () => {
      if (pendingHandoffRef.current) {
        void checkPendingGoogleHandoff();
      }
    });
    return () => {
      subAppState.remove();
      subLink.remove();
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [checkPendingGoogleHandoff]);

  const handleGoogleLogin = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    try {
      setAuthLoading(true);
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const signInRes: any = await GoogleSignin.signIn();
      const idToken = signInRes?.data?.idToken || signInRes?.idToken;
      if (!idToken) {
        // User cancelled Google Sign-In dialog
        return;
      }
      const googleCredential = GoogleAuthProvider.credential(idToken);
      const userCred = await signInWithCredential(firebaseAuth, googleCredential);
      await setAuthToken(userCred.user.uid);
      setActiveTab('home');
      await loadSession();
    } catch (err: any) {
      if (err?.code === 'SIGN_IN_CANCELLED' || err?.code === '12501') {
        return;
      }
      const msg =
        err?.code === 'auth/user-disabled'
          ? lang === 'bn'
            ? 'আপনার অ্যাকাউন্ট নিষ্ক্রিয় করা হয়েছে। অ্যাডমিনের সাথে যোগাযোগ করুন।'
            : 'Your account has been disabled. Please contact admin.'
          : err?.message || 'Google Sign-In failed';
      showAlert(lang === 'bn' ? 'লগইন ব্যর্থ' : 'Login Failed', msg, 'error');
    } finally {
      setAuthLoading(false);
      actionLockRef.current = false;
    }
  };

  const handleMemberAuthSubmit = async () => {
    if (actionLockRef.current || loginRoleTab === 'OWNER') return;
    if (!memberRoomId.trim() || !memberLoginName.trim() || !memberPin.trim()) {
      showAlert(
        lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Missing Details',
        lang === 'bn' ? 'রুম আইডি, লগইন নাম এবং ৬+ ডিজিটের পিন দিন।' : 'Enter Room ID, Login Name, and 6+ digit PIN.',
        'warning'
      );
      return;
    }
    if (memberLoginMode === 'INVITE' && !memberInviteCode.trim()) {
      showAlert(
        lang === 'bn' ? 'ইনভাইট কোড দিন' : 'Invite Code Required',
        lang === 'bn' ? 'মালিকের দেওয়া এক-ব্যবহারযোগ্য ইনভাইট কোডটি লিখুন।' : 'Enter the single-use invite code issued by the Owner.',
        'warning'
      );
      return;
    }
    actionLockRef.current = true;
    setMemberSubmitting(true);
    try {
      let deviceFp = await AsyncStorage.getItem('lily_device_fp');
      if (!deviceFp) {
        deviceFp = `mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        await AsyncStorage.setItem('lily_device_fp', deviceFp);
      }
      const endpoint = memberLoginMode === 'INVITE' ? '/api/auth/member/redeem-invite' : '/api/auth/member/login';
      const payload =
        memberLoginMode === 'INVITE'
          ? {
              roomJoinCode: memberRoomId.trim().toUpperCase(),
              inviteCode: memberInviteCode.trim().toUpperCase(),
              selectedRole: loginRoleTab,
              loginName: memberLoginName.trim(),
              pin: memberPin.trim(),
              deviceFingerprint: deviceFp,
              deviceName: 'LilyCC Mobile App',
            }
          : {
              roomJoinCode: memberRoomId.trim().toUpperCase(),
              selectedRole: loginRoleTab,
              loginName: memberLoginName.trim(),
              pin: memberPin.trim(),
              deviceFingerprint: deviceFp,
              deviceName: 'LilyCC Mobile App',
            };
      const res = await apiFetch<{ token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.token) {
        await setAuthToken(res.token);
        setMemberPin('');
        setMemberInviteCode('');
        setActiveTab('home');
        await loadSession();
      }
    } catch (err: any) {
      showAlert(lang === 'bn' ? 'লগইন ব্যর্থ' : 'Login Failed', err.message, 'error');
    } finally {
      setMemberSubmitting(false);
      actionLockRef.current = false;
    }
  };

  const openTeamAccessModal = async () => {
    if (!activeRoom || activeRole !== 'OWNER') return;
    setGeneratedInviteCode(null);
    setTeamAccessModalOpen(true);
    try {
      const [invRes, devRes] = await Promise.all([
        apiFetch<{ invites: any[] }>(`/api/rooms/${activeRoom.id}/invites`),
        apiFetch<{ devices: any[] }>(`/api/rooms/${activeRoom.id}/devices`),
      ]);
      setInvitesList(invRes.invites || []);
      setDevicesList(devRes.devices || []);
    } catch { }
  };

  const handleCreateInvite = async () => {
    if (!activeRoom || creatingInvite || !newInviteName.trim()) return;
    setCreatingInvite(true);
    try {
      const idemKey = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<{ invite: any; inviteCode: string | null }>(`/api/rooms/${activeRoom.id}/invites`, {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idemKey },
        body: JSON.stringify({
          memberName: newInviteName.trim(),
          role: newInviteRole,
          idempotency_key: idemKey,
        }),
      });
      if (res.inviteCode) {
        setGeneratedInviteCode(res.inviteCode);
      }
      setNewInviteName('');
      const invRes = await apiFetch<{ invites: any[] }>(`/api/rooms/${activeRoom.id}/invites`);
      setInvitesList(invRes.invites || []);
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setCreatingInvite(false);
    }
  };

  const clearRoomMemory = useCallback(() => {
    setDashboard(null);
    setBookings([]);
    setHalls([]);
    setCustomers([]);
    setReport(null);
    setExpenses([]);
    setPeriodReport(null);
    setPeriodExpenses([]);
    setPeriodPayments([]);
    setPeriodBookings([]);
    setAllDuesList([]);
    setCalBookings([]);
  }, []);

  // Automatically redirect to Login screen if any API call returns 401 (expired/revoked/deleted session)
  const performForcedLogout = useCallback(
    async (reason?: string) => {
      setFirebaseReady(false);
      clearRoomMemory();
      setRooms([]);
      setLastActiveRoom(null);
      setUser(null);
      setActiveRoom(null);
      setCreateRoomOpen(false);
      setProfileModalOpen(false);
      setTeamAccessModalOpen(false);
      setClubSettingsOpen(false);
      setNewBookingOpen(false);
      setDetailBookingId(null);
      setAddCustOpen(false);
      setAddExpenseOpen(false);
      setNotificationsOpen(false);
      hideAlert();
      const msgBn =
        reason === 'MEMBERSHIP_REVOKED'
          ? 'আপনার রুমের অনুমতি বাতিল বা মুছে ফেলা হয়েছে। অনুগ্রহ করে আবার লগইন করুন।'
          : reason === 'USER_DELETED'
          ? 'আপনার অ্যাকাউন্ট ডাটাবেস থেকে মুছে ফেলা হয়েছে। অনুগ্রহ করে আবার লগইন করুন।'
          : 'আপনার অ্যাকাউন্ট নিষ্ক্রিয় বা বাতিল করা হয়েছে। অনুগ্রহ করে আবার লগইন করুন।';
      const msgEn =
        reason === 'MEMBERSHIP_REVOKED'
          ? 'Your room access was revoked or removed. Please sign in again.'
          : reason === 'USER_DELETED'
          ? 'Your account record was deleted. Please sign in again.'
          : 'Your account was disabled, deleted, or session expired. Please sign in again.';
      showToast(lang === 'bn' ? msgBn : msgEn, 'error');
      await GoogleSignin.signOut().catch(() => {});
      await signOut(firebaseAuth).catch(() => {});
      await setAuthToken(null);
      await clearAllMobileCachedData().catch(() => {});
    },
    [clearRoomMemory, hideAlert, lang, showToast]
  );

  useEffect(() => {
    setOnUnauthorizedHandler((reason) => {
      void performForcedLogout(reason);
    });
    return () => setOnUnauthorizedHandler(null);
  }, [performForcedLogout]);

  // Continuously verify user & membership integrity on foreground resume and periodically while online
  useEffect(() => {
    if (!user || !firebaseReady || isOffline) return;
    let cancelled = false;
    const runCheck = async () => {
      if (cancelled) return;
      const res = await verifySessionIntegrity({
        activeRoomId: activeRoom?.id || null,
        requireExistingUserDoc: true,
      });
      if (!cancelled && !res.valid) {
        await performForcedLogout(res.reason);
      }
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void runCheck();
      }
    });
    const timer = setInterval(() => {
      void runCheck();
    }, 10000);
    return () => {
      cancelled = true;
      sub.remove();
      clearInterval(timer);
    };
  }, [user, firebaseReady, isOffline, activeRoom?.id, performForcedLogout]);

  // Prevent Android Back button from returning to Login screen while signed in
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!user) return false;
      if (profileModalOpen) { setProfileModalOpen(false); return true; }
      if (notificationsOpen) { setNotificationsOpen(false); return true; }
      if (newBookingOpen) { setNewBookingOpen(false); return true; }
      if (detailBookingId) { setDetailBookingId(null); return true; }
      if (addCustOpen) { setAddCustOpen(false); return true; }
      if (addExpenseOpen) { setAddExpenseOpen(false); return true; }
      if (clubSettingsOpen) { setClubSettingsOpen(false); return true; }
      if (teamAccessModalOpen) { setTeamAccessModalOpen(false); return true; }
      if (custHistoryOpen) { setCustHistoryOpen(false); return true; }
      if (createRoomOpen) { setCreateRoomOpen(false); return true; }
      if (!activeRoom) {
        if (lastActiveRoom) setActiveRoom(lastActiveRoom);
        return true;
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    user,
    activeRoom,
    lastActiveRoom,
    activeTab,
    profileModalOpen,
    notificationsOpen,
    newBookingOpen,
    detailBookingId,
    addCustOpen,
    addExpenseOpen,
    clubSettingsOpen,
    teamAccessModalOpen,
    custHistoryOpen,
    createRoomOpen,
  ]);

  const openRoomSelector = () => {
    if (activeRoom) setLastActiveRoom(activeRoom);
    clearRoomMemory();
    setActiveRoom(null);
  };

  const handleSwitchRoom = async (roomId: string) => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    try {
      clearRoomMemory();
      await apiFetch(`/api/rooms/switch`, {
        method: 'POST',
        body: JSON.stringify({ roomId }),
      });
      await loadSession();
      setActiveTab('home');
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      actionLockRef.current = false;
    }
  };

  const handleCreateRoom = async () => {
    if (savingRoomRef.current || savingRoom || !newRoomName.trim()) return;
    savingRoomRef.current = true;
    setSavingRoom(true);
    try {
      const res = await apiFetch<{ room: any }>('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: newRoomName.trim(),
          address: newRoomAddress.trim(),
          phone: newRoomPhone.trim(),
        }),
      });
      setCreateRoomOpen(false);
      await handleSwitchRoom(res.room.id);
      showToast(lang === 'bn' ? 'নতুন রুম তৈরি হয়েছে!' : 'Room created!', 'success');
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingRoom(false);
      savingRoomRef.current = false;
    }
  };

  const handleJoinRoom = async () => {
    if (savingRoomRef.current || savingRoom || !joinCodeInput.trim()) return;
    savingRoomRef.current = true;
    setSavingRoom(true);
    try {
      const res = await apiFetch<{ messageBn?: string; messageEn?: string }>('/api/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ joinCode: joinCodeInput.trim().toUpperCase() }),
      });
      setJoinCodeInput('');
      showAlert(lang === 'bn' ? 'সফল' : 'Submitted', res.messageBn || res.messageEn || 'Joined', 'success');
      await loadSession();
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingRoom(false);
      savingRoomRef.current = false;
    }
  };

  const handleAddCustomer = async () => {
    if (savingCustomerRef.current || savingCustomer) return;
    if (!activeRoom || !newCustName.trim() || !newCustPhone.trim()) {
      showAlert(lang === 'bn' ? 'নাম ও ফোন দিন' : 'Name & phone required', undefined, 'warning');
      return;
    }
    savingCustomerRef.current = true;
    setSavingCustomer(true);
    try {
      await apiFetch(`/api/rooms/${activeRoom.id}/customers`, {
        method: 'POST',
        body: JSON.stringify({
          name: newCustName.trim(),
          phone: newCustPhone.trim(),
          address: newCustAddress.trim() || null,
        }),
      });
      setNewCustName('');
      setNewCustPhone('');
      setNewCustAddress('');
      setAddCustOpen(false);
      showToast(lang === 'bn' ? 'গ্রাহক যুক্ত করা হয়েছে!' : 'Customer added!', 'success');
      void loadRoomData();
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingCustomer(false);
      savingCustomerRef.current = false;
    }
  };

  const openProfileModal = () => {
    setEditProfileName(user?.name || '');
    setEditProfilePic(user?.picture || '');
    setProfileModalOpen(true);
  };

  const handlePickProfilePhoto = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAlert(
          lang === 'bn' ? 'অনুমতি প্রয়োজন' : 'Permission Required',
          lang === 'bn'
            ? 'ফোন থেকে ছবি নির্বাচন করতে গ্যালারি অনুমতি দিন।'
            : 'Please allow photo library access to choose a profile picture.',
          'warning'
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.35,
        base64: true,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        if (asset.base64) {
          setEditProfilePic(`data:image/jpeg;base64,${asset.base64}`);
        } else if (asset.uri) {
          setEditProfilePic(asset.uri);
        }
      }
    } catch (err: any) {
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err?.message || 'Could not pick image', 'error');
    }
  };

  const handleSaveProfile = async () => {
    if (!editProfileName.trim()) {
      showAlert(lang === 'bn' ? 'নাম দিন' : 'Name required', undefined, 'warning');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ user: any }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: editProfileName.trim(),
          picture: editProfilePic.trim() || null,
        }),
      });
      await apiFetch('/api/auth/preferences/language', {
        method: 'PATCH',
        body: JSON.stringify({ language: lang }),
      }).catch(() => {});
      if (res.user) setUser(res.user);
      setProfileModalOpen(false);
      showToast(lang === 'bn' ? 'আপনার প্রোফাইল আপডেট হয়েছে!' : 'Profile updated!', 'success');
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogoutAll = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setFirebaseReady(false);
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {}
    await GoogleSignin.signOut().catch(() => {});
    await setAuthToken(null);
    await clearAllMobileCachedData().catch(() => {});
    clearRoomMemory();
    setRooms([]);
    setLastActiveRoom(null);
    setUser(null);
    setActiveRoom(null);
    setProfileModalOpen(false);
    actionLockRef.current = false;
  };

  const openClubSettings = () => {
    if (!activeRoom || activeRole !== 'OWNER') return;
    setEditClubName(activeRoom.name || '');
    setEditClubAddress(activeRoom.address || '');
    setEditClubPhone(activeRoom.phone || '');
    setEditClubEmail(activeRoom.email || '');
    setEditClubLogo(activeRoom.logo || '');
    setEditClubColor(activeRoom.primary_color || '#0E8A44');
    setEditClubLogoScale(Number(activeRoom.logo_scale || 1.0));
    setClubSettingsOpen(true);
  };

  const pickLogoFromStorage = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAlert(
          lang === 'bn' ? 'অনুমতি প্রয়োজন' : 'Permission Required',
          lang === 'bn' ? 'গ্যালারি থেকে লোগো ছবি নির্বাচনের অনুমতি দিন।' : 'Allow photo library access to select a logo image.',
          'warning'
        );
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.45,
        base64: true,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const mime = asset.mimeType || 'image/png';
      if (!/^image\/(png|jpeg|jpg|webp)$/i.test(mime)) {
        showAlert(
          lang === 'bn' ? 'শুধুমাত্র ছবি অনুমোদিত' : 'Images Only',
          lang === 'bn' ? 'অনুগ্রহ করে PNG, JPG অথবা WEBP ফরম্যাটের ছবি নির্বাচন করুন।' : 'Please select a PNG, JPG, or WEBP image.',
          'warning'
        );
        return;
      }
      if (!asset.base64) {
        showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', 'Could not read image data.', 'error');
        return;
      }
      setEditClubLogo(`data:${mime};base64,${asset.base64}`);
    } catch (e: any) {
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', e?.message || 'Failed to pick image', 'error');
    }
  };

  const handleSaveClubSettings = async () => {
    if (savingBrandingRef.current || savingBranding || activeRole !== 'OWNER') return;
    if (!activeRoom || !editClubName.trim() || !editClubAddress.trim() || !editClubPhone.trim()) {
      showAlert(lang === 'bn' ? 'তথ্য দিন' : 'Required', lang === 'bn' ? 'ক্লাবের নাম, ঠিকানা ও ফোন দিন।' : 'Club name, address & phone required.', 'warning');
      return;
    }
    savingBrandingRef.current = true;
    setSavingBranding(true);
    try {
      const res = await apiFetch<{ room: any }>(`/api/rooms/${activeRoom.id}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editClubName.trim(),
          address: editClubAddress.trim(),
          phone: editClubPhone.trim(),
          email: editClubEmail.trim() || null,
          logo: editClubLogo.trim() || null,
          primary_color: editClubColor || null,
          logo_scale: Number(editClubLogoScale.toFixed(2)),
        }),
      });
      setActiveRoom(res.room);
      setClubSettingsOpen(false);
      showToast(lang === 'bn' ? 'ক্লাবের তথ্য ও লোগো আপডেট হয়েছে!' : 'Club branding updated!', 'success');
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
    } finally {
      setSavingBranding(false);
      savingBrandingRef.current = false;
    }
  };

  const handleLogout = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setFirebaseReady(false);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch { }
    await GoogleSignin.signOut().catch(() => {});
    await setAuthToken(null);
    await clearAllMobileCachedData().catch(() => {});
    clearRoomMemory();
    setRooms([]);
    setLastActiveRoom(null);
    setUser(null);
    setActiveRoom(null);
    actionLockRef.current = false;
  };

  // ==================== 1. ANIMATED MP4 SPLASH SCREEN ====================
  if (showSplash) {
    return <VideoSplash onDone={() => setShowSplash(false)} />;
  }

  // ==================== REUSABLE OFFLINE BANNER ====================
  const renderOfflineBanner = () => {
    if (!isOffline && !serverError) return null;
    return (
      <View style={[styles.offlineBanner, { backgroundColor: colors.crimsonSoft, borderColor: colors.crimson }]}>
        <Ionicons name="cloud-offline-outline" size={20} color={colors.crimson} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.crimson, fontWeight: '800', fontSize: 12 }}>
            {isOffline
              ? lang === 'bn'
                ? 'আপনি অফলাইনে আছেন — ইন্টারনেট/Wi-Fi সংযোগ নেই'
                : 'You are Offline — No Internet/Wi-Fi'
              : lang === 'bn'
                ? 'সার্ভারের সাথে সংযোগ পাওয়া যাচ্ছে না'
                : 'Cannot reach cloud server'}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 11 }}>
            {lang === 'bn'
              ? 'ইন্টারনেট সংযোগ চালু আছে কিনা দেখে পুনরায় চেষ্টা করুন।'
              : 'Please check your internet connection and retry.'}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => (activeRoom ? loadRoomData() : loadSession())}
          style={[styles.retryPill, { backgroundColor: colors.crimson }]}
        >
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
            {lang === 'bn' ? 'পুনরায়' : 'Retry'}
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  // ==================== 2. SESSION LOADING / SERVER WAKE-UP SCREEN ====================
  if (authLoading && !user) {
    return (
      <SafeScreen backgroundColor={colors.bg}>
        <StatusBar barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
          <Image source={require('./assets/logo.png')} style={{ width: 72, height: 72 }} resizeMode="contain" />
          <ActivityIndicator size="large" color="#0A7B3E" style={{ marginTop: 6 }} />
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, textAlign: 'center' }}>
            {lang === 'bn' ? 'তথ্য লোড হচ্ছে...' : 'Loading your data...'}
          </Text>
          <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, maxWidth: 290 }}>
            {lang === 'bn'
              ? 'আপনার তথ্য ও বুকিং ডাটা লোড হচ্ছে। অনুগ্রহ করে একটু অপেক্ষা করুন।'
              : 'Loading your workspace data. Please wait a moment.'}
          </Text>
        </View>
      </SafeScreen>
    );
  }

  if (serverError && !user) {
    return (
      <SafeScreen backgroundColor={colors.bg}>
        <StatusBar barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.crimsonSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="cloud-offline-outline" size={32} color={colors.crimson} />
          </View>
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text, textAlign: 'center' }}>
            {lang === 'bn' ? 'ইন্টারনেট সংযোগ ধীরগতির' : 'Slow Internet Connection'}
          </Text>
          <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, maxWidth: 300 }}>
            {serverError}
          </Text>
          <TouchableOpacity
            onPress={() => loadSession()}
            style={{ backgroundColor: '#0A7B3E', paddingHorizontal: 24, paddingVertical: 13, borderRadius: 14, marginTop: 4 }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>
              {lang === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Try Again'}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeScreen>
    );
  }

  // ==================== 2. LOGIN SCREEN ====================
  if (!user) {
    return (
      <SafeScreen backgroundColor="#061E38">
        <StatusBar barStyle="light-content" />
        {renderOfflineBanner()}
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, backgroundColor: colors.card }}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          {/* Top Navy Banquet Hall Hero */}
          <ImageBackground
            source={require('./assets/login-hero.jpg')}
            style={styles.loginHeroBg}
            resizeMode="cover"
          >
            <View style={styles.loginHeroOverlay}>
              {/* Top Bar: Venue Portal Badge + Language/Theme Circles */}
              <View style={styles.loginTopRow}>
                <View style={styles.venueBadge}>
                  <View style={styles.venueDot} />
                  <Text style={styles.venueBadgeText}>
                    {lang === 'bn' ? 'ভেন্যু পোর্টাল' : 'Venue Portal'}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setLanguageAndSave(lang, setLang)}
                    style={styles.heroCircleBtn}
                  >
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 11 }}>
                      {lang === 'bn' ? 'EN' : 'বাং'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={toggleThemeMode}
                    style={styles.heroCircleBtn}
                  >
                    <Ionicons
                      name={themeMode === 'dark' ? 'sunny' : 'moon-outline'}
                      size={16}
                      color="#34D399"
                    />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Bottom Hero Brand */}
              <View style={styles.loginHeroBrand}>
                <View style={styles.loginHeroIconBox}>
                  <Ionicons name="business" size={24} color="#FFFFFF" />
                </View>
                <Text style={styles.loginHeroTitle}>
                  {lang === 'bn' ? 'লিলি কমিউনিটি সেন্টার' : 'Lily Community Center'}
                </Text>
                <Text style={styles.loginHeroSub}>
                  {lang === 'bn'
                    ? 'বুকিং, দিন/রাত স্লট ও চুক্তিপত্র ব্যবস্থাপনা'
                    : 'Bookings, Day/Night Slots & Agreement Management'}
                </Text>
              </View>
            </View>
          </ImageBackground>

          {/* Curved Bottom Sheet */}
          <View
            style={[
              styles.loginSheet,
              { backgroundColor: colors.card },
            ]}
          >
            <Text style={[styles.loginSheetTitle, { color: colors.text }]}>
              {lang === 'bn' ? 'অ্যাকাউন্টে প্রবেশ করুন' : 'Sign In to Account'}
            </Text>
            <Text style={[styles.loginSheetSub, { color: colors.textMuted }]}>
              {lang === 'bn'
                ? 'লগইন করতে আপনার ভূমিকা নির্বাচন করুন'
                : 'Select your role to continue'}
            </Text>

            {/* 3 Vertical Role Cards */}
            <View style={styles.roleCardsRow}>
              {(
                [
                  { key: 'OWNER', bn: 'মালিক', en: 'Owner', icon: 'shield-checkmark-outline' },
                  { key: 'MANAGER', bn: 'ম্যানেজার', en: 'Manager', icon: 'people-outline' },
                  { key: 'STAFF', bn: 'স্টাফ', en: 'Staff', icon: 'id-card-outline' },
                ] as const
              ).map((tab) => {
                const active = loginRoleTab === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    onPress={() => setLoginRoleTab(tab.key)}
                    activeOpacity={0.85}
                    style={[
                      styles.roleCardBtn,
                      {
                        backgroundColor: active
                          ? '#06203B'
                          : themeMode === 'dark'
                          ? colors.bg
                          : '#F4F6F9',
                        borderColor: active
                          ? '#06203B'
                          : themeMode === 'dark'
                          ? colors.border
                          : '#E8EDF3',
                      },
                    ]}
                  >
                    <Ionicons
                      name={tab.icon}
                      size={22}
                      color={active ? '#FFFFFF' : colors.text}
                    />
                    <Text
                      style={{
                        color: active ? '#FFFFFF' : colors.text,
                        fontWeight: '800',
                        fontSize: 13,
                        marginTop: 6,
                      }}
                    >
                      {lang === 'bn' ? tab.bn : tab.en}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {loginRoleTab === 'OWNER' ? (
              <View style={{ width: '100%', gap: 14 }}>
                <TouchableOpacity
                  onPress={handleGoogleLogin}
                  disabled={authLoading}
                  activeOpacity={0.85}
                  style={[
                    styles.loginGreenBtn,
                    { opacity: authLoading ? 0.7 : 1 },
                  ]}
                >
                  {authLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="log-in-outline" size={20} color="#fff" />
                  )}
                  <Text style={styles.loginGreenBtnText}>
                    {lang === 'bn' ? 'Google দিয়ে মালিক লগইন' : 'Owner Sign in with Google'}
                  </Text>
                </TouchableOpacity>

                <View
                  style={[
                    styles.loginInfoBox,
                    {
                      backgroundColor: themeMode === 'dark' ? colors.bg : '#F4F6F9',
                      borderColor: themeMode === 'dark' ? colors.border : '#E8EDF3',
                    },
                  ]}
                >
                  <Ionicons
                    name="shield-outline"
                    size={17}
                    color={colors.textMuted}
                    style={{ marginTop: 1 }}
                  />
                  <Text style={{ flex: 1, fontSize: 12, color: colors.textMuted, lineHeight: 18 }}>
                    {lang === 'bn'
                      ? 'মালিক শুধুমাত্র যাচাইকৃত Google অ্যাকাউন্ট দিয়ে লগইন ও রুম তৈরি করতে পারবেন।'
                      : 'Owners can sign in and create rooms with a verified Google account only.'}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={{ width: '100%', gap: 10 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setMemberLoginMode('PIN')}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: 1,
                      alignItems: 'center',
                      backgroundColor: memberLoginMode === 'PIN' ? colors.primarySoft : colors.bg,
                      borderColor: memberLoginMode === 'PIN' ? colors.primary : colors.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: memberLoginMode === 'PIN' ? colors.primary : colors.textMuted,
                      }}
                    >
                      {lang === 'bn' ? 'নিয়মিত (PIN)' : 'Returning (PIN)'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setMemberLoginMode('INVITE')}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: 1,
                      alignItems: 'center',
                      backgroundColor: memberLoginMode === 'INVITE' ? colors.primarySoft : colors.bg,
                      borderColor: memberLoginMode === 'INVITE' ? colors.primary : colors.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: memberLoginMode === 'INVITE' ? colors.primary : colors.textMuted,
                      }}
                    >
                      {lang === 'bn' ? 'প্রথমবার (ইনভাইট)' : 'First Time (Invite)'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  value={memberRoomId}
                  onChangeText={setMemberRoomId}
                  autoCapitalize="characters"
                  placeholder={lang === 'bn' ? 'রুম আইডি (Room ID)' : 'Room ID'}
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.loginInput,
                    {
                      backgroundColor: themeMode === 'dark' ? colors.bg : '#F4F6F9',
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                />
                {memberLoginMode === 'INVITE' && (
                  <TextInput
                    value={memberInviteCode}
                    onChangeText={setMemberInviteCode}
                    autoCapitalize="characters"
                    placeholder={lang === 'bn' ? 'মালিকের দেওয়া ইনভাইট কোড (১২ অক্ষর)' : 'Owner-Issued Invite Code'}
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.loginInput,
                      {
                        backgroundColor: themeMode === 'dark' ? colors.bg : '#F4F6F9',
                        borderColor: colors.border,
                        color: colors.text,
                      },
                    ]}
                  />
                )}
                <TextInput
                  value={memberLoginName}
                  onChangeText={setMemberLoginName}
                  autoCapitalize="none"
                  placeholder={lang === 'bn' ? 'লগইন নাম (Login Name)' : 'Login Name'}
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.loginInput,
                    {
                      backgroundColor: themeMode === 'dark' ? colors.bg : '#F4F6F9',
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                />
                <TextInput
                  value={memberPin}
                  onChangeText={setMemberPin}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={12}
                  placeholder={
                    memberLoginMode === 'INVITE'
                      ? lang === 'bn'
                        ? 'নতুন ৬+ ডিজিটের পিন তৈরি করুন'
                        : 'Create New 6+ Digit PIN'
                      : lang === 'bn'
                      ? 'আপনার ৬+ ডিজিটের পিন'
                      : 'Your 6+ Digit PIN'
                  }
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.loginInput,
                    {
                      backgroundColor: themeMode === 'dark' ? colors.bg : '#F4F6F9',
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                />

                <TouchableOpacity
                  onPress={handleMemberAuthSubmit}
                  disabled={memberSubmitting}
                  activeOpacity={0.85}
                  style={[
                    styles.loginGreenBtn,
                    { marginTop: 2, opacity: memberSubmitting ? 0.7 : 1 },
                  ]}
                >
                  {memberSubmitting ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="lock-closed" size={16} color="#fff" />
                  )}
                  <Text style={styles.loginGreenBtnText}>
                    {memberLoginMode === 'INVITE'
                      ? lang === 'bn'
                        ? 'ইনভাইট যাচাই ও পিন সেট করুন'
                        : 'Verify Invite & Set PIN'
                      : lang === 'bn'
                      ? 'পিন দিয়ে লগইন করুন'
                      : 'Sign In with PIN'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>

          {/* Interactive Calendar Date Picker for Custom Date Range */}
        <DatePickerModal
          visible={datePickerTarget !== null}
          title={
            datePickerTarget === 'FROM' || datePickerTarget === 'BOOKINGS_FROM'
              ? lang === 'bn'
                ? 'শুরুর তারিখ নির্বাচন করুন'
                : 'Select From Date'
              : lang === 'bn'
              ? 'শেষ তারিখ নির্বাচন করুন'
              : 'Select To Date'
          }
          valueYMD={
            datePickerTarget === 'FROM'
              ? customFrom
              : datePickerTarget === 'TO'
              ? customTo
              : datePickerTarget === 'BOOKINGS_FROM'
              ? bookingsDateFrom
              : bookingsDateTo
          }
          lang={lang}
          colors={colors}
          onClose={() => setDatePickerTarget(null)}
          onSelectYMD={(ymd) => {
            if (datePickerTarget === 'FROM') {
              setCustomFrom(ymd);
              if (customTo && ymd > customTo) setCustomTo(ymd);
            } else if (datePickerTarget === 'TO') {
              setCustomTo(ymd);
              if (customFrom && ymd < customFrom) setCustomFrom(ymd);
            } else if (datePickerTarget === 'BOOKINGS_FROM') {
              setBookingsDateFrom(ymd);
              if (bookingsDateTo && ymd > bookingsDateTo) setBookingsDateTo(ymd);
              setBookingsVisibleCount(5);
            } else if (datePickerTarget === 'BOOKINGS_TO') {
              setBookingsDateTo(ymd);
              if (bookingsDateFrom && ymd < bookingsDateFrom) setBookingsDateFrom(ymd);
              setBookingsVisibleCount(5);
            }
          }}
        />
        <ModernToastBanner
          key={toastMsg?.key}
          visible={Boolean(toastMsg)}
          title={toastMsg?.text || ''}
          tone={toastMsg?.type || 'info'}
          colors={colors}
          topOffset={8}
          onDismiss={() => setToastMsg(null)}
        />
        <PrettyAlertModal alert={alertState} onDismiss={hideAlert} colors={colors} lang={lang} />
      </SafeScreen>
    );
  }

  // ==================== 3. ROOM SELECTION SCREEN ====================
  if (!activeRoom) {
    return (
      <SafeScreen backgroundColor={colors.bg}>
        <StatusBar
          barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
        />
        {renderOfflineBanner()}
          <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
            <View style={styles.headerBrand}>
              {lastActiveRoom && (
                <TouchableOpacity
                  onPress={() => setActiveRoom(lastActiveRoom)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={[styles.backIconBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
                >
                  <Ionicons name="chevron-back" size={20} color={colors.text} />
                </TouchableOpacity>
              )}
              <Image source={require('./assets/logo.png')} style={styles.headerLogo} resizeMode="contain" />
              <View>
                <Text style={[styles.headerTitle, { color: colors.text }]}>লিলি কমিউনিটি সেন্টার</Text>
                <Text style={{ fontSize: 11, color: colors.textMuted }}>{user.name}</Text>
              </View>
            </View>
            <TouchableOpacity onPress={handleLogout} style={styles.pillBtn}>
              <Ionicons name="log-out-outline" size={20} color={colors.crimson} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.scrollPad}>
            <Text style={[styles.secHeading, { color: colors.text }]}>
              {lang === 'bn' ? 'আপনার রুম নির্বাচন করুন' : 'Select a Room'}
            </Text>

            {rooms.map((r) => (
              <TouchableOpacity
                key={r.id}
                disabled={r.member_status && r.member_status !== 'ACTIVE'}
                onPress={() => handleSwitchRoom(r.id)}
                style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, opacity: r.member_status && r.member_status !== 'ACTIVE' ? 0.7 : 1 }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '800', color: colors.text }}>{r.name}</Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                      {r.role} • {r.member_status || 'ACTIVE'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={colors.primary} />
                </View>
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              onPress={() => setCreateRoomOpen(true)}
              style={[styles.primaryFullBtn, { backgroundColor: colors.primary }]}
            >
              <Ionicons name="add-circle-outline" size={20} color="#fff" />
              <Text style={styles.primaryFullBtnText}>
                {lang === 'bn' ? 'নতুন রুম তৈরি করুন' : 'Create New Room'}
              </Text>
            </TouchableOpacity>

            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, marginTop: 8 }]}>
              <Text style={{ fontWeight: '800', color: colors.text, marginBottom: 8 }}>
                {lang === 'bn' ? 'রুম আইডি দিয়ে যোগ দিন' : 'Join with Room ID'}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={joinCodeInput}
                  onChangeText={setJoinCodeInput}
                  placeholder="8K7M2X4P"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputInline, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                />
                <TouchableOpacity
                  onPress={handleJoinRoom}
                  disabled={savingRoom}
                  style={[styles.joinBtn, { backgroundColor: colors.gold, opacity: savingRoom ? 0.7 : 1 }]}
                >
                  {savingRoom ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'যোগ দিন' : 'Join'}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>

          <Modal visible={createRoomOpen} transparent animationType="fade" onRequestClose={() => setCreateRoomOpen(false)}>
            <View style={styles.modalBackdrop}>
              <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.modalHeaderRow}>
                  <View style={[styles.modalHeaderIcon, { backgroundColor: colors.primarySoft }]}>
                    <Ionicons name="business-outline" size={20} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.modalHeaderTitle, { color: colors.text }]}>
                      {lang === 'bn' ? 'নতুন রুম তৈরি করুন' : 'Create New Room'}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 1 }}>
                      {lang === 'bn' ? 'আপনি এই রুমের Owner হিসেবে যুক্ত হবেন' : 'You will be the Owner of this room'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setCreateRoomOpen(false)}
                    disabled={savingRoom}
                    style={[styles.modalClosePill, { backgroundColor: colors.cardAlt }]}
                  >
                    <Ionicons name="close" size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
                <TextInput
                  value={newRoomName}
                  onChangeText={setNewRoomName}
                  placeholder={lang === 'bn' ? 'কমিউনিটি সেন্টার / রুমের নাম' : 'Community Center / Room Name'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                />
                <TextInput
                  value={newRoomAddress}
                  onChangeText={setNewRoomAddress}
                  placeholder={lang === 'bn' ? 'ঠিকানা / লোকেশন' : 'Address / Location'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                />
                <TextInput
                  value={newRoomPhone}
                  onChangeText={setNewRoomPhone}
                  placeholder={lang === 'bn' ? 'ফোন নম্বর' : 'Phone Number'}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="phone-pad"
                  style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                />
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                  <TouchableOpacity onPress={() => setCreateRoomOpen(false)} disabled={savingRoom} style={[styles.modalBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border, borderWidth: 1 }]}>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বাতিল' : 'Cancel'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={handleCreateRoom} disabled={savingRoom} style={[styles.modalBtn, { backgroundColor: colors.primary, opacity: savingRoom ? 0.7 : 1 }]}>
                    {savingRoom ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'তৈরি করুন' : 'Create Room'}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
          <ModernToastBanner
            key={toastMsg?.key}
            visible={Boolean(toastMsg)}
            title={toastMsg?.text || ''}
            tone={toastMsg?.type || 'info'}
            colors={colors}
            topOffset={8}
            onDismiss={() => setToastMsg(null)}
          />
          <PrettyAlertModal alert={alertState} onDismiss={hideAlert} colors={colors} lang={lang} />
      </SafeScreen>
    );
  }

  // ==================== 4. MAIN APP SHELL (HEADER + 5-TAB BOTTOM BAR) ====================
  const canCreate = activeRole === 'OWNER' || activeRole === 'MANAGER' || activeRole === 'STAFF';
  const canSeeMoney = activeRole === 'OWNER' || activeRole === 'MANAGER';

  const filteredBookings = bookings.filter((b) => {
    if (bookingStatusFilter && b.status !== bookingStatusFilter) return false;
    if (bookingsDateFrom && b.event_date < bookingsDateFrom) return false;
    if (bookingsDateTo && b.event_date > bookingsDateTo) return false;
    if (bookingSearch.trim()) {
      const q = bookingSearch.toLowerCase();
      return (
        (b.customer_name || '').toLowerCase().includes(q) ||
        (b.booking_number || '').toLowerCase().includes(q) ||
        (b.hall_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredCustomers = customers.filter((c) => {
    if (!customerSearch.trim()) return true;
    const q = customerSearch.toLowerCase();
    return (c.name || '').toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q);
  });

  return (
    <SafeScreen backgroundColor={colors.bg} withKeyboardAvoid={false}>
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
      />

        {/* Clean Header matching reference UI */}
        <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={openRoomSelector} style={styles.headerBrand}>
            <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              <Image
                source={activeRoom?.logo ? { uri: activeRoom.logo } : require('./assets/logo.png')}
                style={{ width: 32, height: 32 }}
                resizeMode="contain"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
                {activeRoom.name}
              </Text>
              <View style={{ alignSelf: 'flex-start', backgroundColor: themeMode === 'dark' ? colors.bg : '#EEF2F6', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginTop: 2 }}>
                <Text style={{ fontSize: 9.5, fontWeight: '800', color: colors.textMuted }} numberOfLines={1}>
                  {activeRole}
                </Text>
              </View>
            </View>
          </TouchableOpacity>

          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => {
                setNotificationsOpen(true);
                void loadNotifications();
              }}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="notifications-outline" size={18} color={colors.text} />
              {unreadNotifCount > 0 && (
                <View style={{ position: 'absolute', top: -2, right: -2, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}>
                  <Text style={{ color: '#FFFFFF', fontSize: 9, fontWeight: '800' }}>
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setLanguageAndSave(lang, setLang)}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              style={[styles.hdrBtn, { backgroundColor: colors.bg, borderColor: colors.border, borderRadius: 18, paddingHorizontal: 11 }]}
            >
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 11.5 }}>
                {lang === 'bn' ? 'EN' : 'বাং'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={openProfileModal}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
            >
              {user?.picture ? (
                <Image source={{ uri: user.picture }} style={{ width: 34, height: 34, borderRadius: 17 }} />
              ) : (
                <Ionicons name="person-circle-outline" size={20} color={colors.text} />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {refreshing && (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 6, backgroundColor: colors.primarySoft, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
              {lang === 'bn' ? 'ডাটা লোড হচ্ছে...' : 'Loading data...'}
            </Text>
          </View>
        )}

        {renderOfflineBanner()}

        {/* Main Content Area */}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[styles.scrollPad, { paddingHorizontal: horizontalPad }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        >
          {/* TAB 1: HOME DASHBOARD */}
          {activeTab === 'home' && (() => {
            const todayYMD = dashboard?.todayYMD || new Date().toISOString().slice(0, 10);
            const todayBookings = bookings.filter((b) => b.event_date === todayYMD && b.status !== 'CANCELLED');
            const todayDayBooked = todayBookings.some((b) => b.slot === 'DAY' || b.slot === 'FULL');
            const todayNightBooked = todayBookings.some((b) => b.slot === 'NIGHT' || b.slot === 'FULL');
            const todayFreeCount = (todayDayBooked ? 0 : 1) + (todayNightBooked ? 0 : 1);
            const collectedVal = Number(
              periodReport?.collected ??
                periodReport?.totalCollected ??
                report?.collected ??
                report?.totalCollected ??
                0
            );
            const revenueVal = Number(
              periodReport?.revenue ??
                periodReport?.totalRevenue ??
                dashboard?.summaryCards?.thisMonthRevenue ??
                0
            );
            const dueVal = Number(
              dashboard?.summaryCards?.totalDueAmount ??
                periodReport?.due ??
                periodReport?.totalDue ??
                0
            );
            const expenseVal = Number(
              periodReport?.expenses ??
                periodReport?.totalExpenses ??
                report?.expenses ??
                report?.totalExpenses ??
                0
            );
            const collectPct = revenueVal > 0 ? Math.min(100, Math.round((collectedVal / revenueVal) * 100)) : 0;

            return (
            <View style={{ gap: 14 }}>
              {/* Dark Navy Hero Card */}
              <View style={{ backgroundColor: '#06203B', borderRadius: 20, padding: 16, gap: 12 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: '#94A3B8', fontSize: 11, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                    {dashboard?.todayYMD ? formatDualDateFromYMD(dashboard.todayYMD, lang) : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(16, 185, 129, 0.18)', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#34D399' }} />
                    <Text style={{ color: '#6EE7B7', fontSize: 10.5, fontWeight: '800' }}>
                      {lang === 'bn'
                        ? `আজ ${toBanglaDigits(todayFreeCount)}টি স্লট খালি`
                        : `${todayFreeCount} Free Today`}
                    </Text>
                  </View>
                </View>

                <Text style={{ color: '#FFFFFF', fontSize: 22, fontWeight: '800' }}>
                  {lang === 'bn' ? `স্বাগতম, ${user.name}` : `Welcome, ${user.name}`}
                </Text>

                {/* Day / Night Status Bar */}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="sunny-outline" size={14} color={todayDayBooked ? '#94A3B8' : '#34D399'} />
                    <Text style={{ color: todayDayBooked ? '#CBD5E1' : '#6EE7B7', fontSize: 12, fontWeight: '700' }}>
                      {lang === 'bn'
                        ? `দিন: ${todayDayBooked ? 'বুকড' : 'খালি'}`
                        : `Day: ${todayDayBooked ? 'Booked' : 'Free'}`}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="moon-outline" size={14} color={todayNightBooked ? '#94A3B8' : '#34D399'} />
                    <Text style={{ color: todayNightBooked ? '#CBD5E1' : '#6EE7B7', fontSize: 12, fontWeight: '700' }}>
                      {lang === 'bn'
                        ? `রাত: ${todayNightBooked ? 'বুকড' : 'খালি'}`
                        : `Night: ${todayNightBooked ? 'Booked' : 'Free'}`}
                    </Text>
                  </View>
                </View>

                {/* Side-by-side Action Buttons */}
                {canCreate && (
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      onPress={() => {
                        setNewBookingPrefill({});
                        setNewBookingOpen(true);
                      }}
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#0A7B3E', paddingVertical: 12, borderRadius: 12 }}
                    >
                      <Ionicons name="add-circle-outline" size={18} color="#fff" />
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>
                        {lang === 'bn' ? 'নতুন বুকিং' : 'New Booking'}
                      </Text>
                    </TouchableOpacity>

                    {(activeRole === 'OWNER' ||
                      activeRole === 'MANAGER' ||
                      (activeRole === 'STAFF' && activeRoom?.allow_staff_costs === 1)) && (
                      <TouchableOpacity
                        onPress={() => setAddExpenseOpen(true)}
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#163452', paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}
                      >
                        <Ionicons name="wallet-outline" size={17} color="#E2E8F0" />
                        <Text style={{ color: '#E2E8F0', fontWeight: '800', fontSize: 13 }}>
                          {lang === 'bn' ? 'খরচ যোগ' : 'Add Cost'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>

              {/* 2x2 Summary Grid */}
              {!dashboard && refreshing && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 28, alignItems: 'center', gap: 10 }]}>
                  <ActivityIndicator size="large" color="#0A7B3E" />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'ড্যাশবোর্ড ডাটা লোড হচ্ছে...' : 'Loading dashboard data...'}
                  </Text>
                </View>
              )}
              {dashboard && (
                <View style={styles.grid2}>
                  <TouchableOpacity
                    onPress={() => {
                      const today = dashboard.todayYMD || new Date().toISOString().slice(0, 10);
                      setBookingsDateFrom(today);
                      setBookingsDateTo(today);
                      setBookingStatusFilter('');
                      setBookingsVisibleCount(5);
                      setActiveTab('bookings');
                    }}
                    style={[styles.homeStatCard, { width: summaryCardWidth, backgroundColor: colors.card, borderColor: colors.border }]}
                  >
                    <View style={styles.homeStatTop}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textMuted, flex: 1 }} numberOfLines={1}>
                        {lang === 'bn' ? 'আজকের অনুষ্ঠান' : "Today's Events"}
                      </Text>
                      <View style={[styles.homeStatIcon, { backgroundColor: '#DCFCE7' }]}>
                        <Ionicons name="calendar-outline" size={15} color="#0A7B3E" />
                      </View>
                    </View>
                    <View style={styles.homeStatBottom}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>
                        {lang === 'bn' ? toBanglaDigits(dashboard.summaryCards.todaysEventsCount) : dashboard.summaryCards.todaysEventsCount}
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#0A7B3E' }}>
                        {lang === 'bn' ? 'দিন ও রাত' : 'Day & Night'}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const today = dashboard.todayYMD || new Date().toISOString().slice(0, 10);
                      const [ty, tm, td] = today.split('-').map(Number);
                      const d7 = new Date(Date.UTC(ty, tm - 1, td + 7));
                      const plus7 = `${d7.getUTCFullYear()}-${String(d7.getUTCMonth() + 1).padStart(2, '0')}-${String(d7.getUTCDate()).padStart(2, '0')}`;
                      setBookingsDateFrom(today);
                      setBookingsDateTo(plus7);
                      setBookingStatusFilter('');
                      setBookingsVisibleCount(5);
                      setActiveTab('bookings');
                    }}
                    style={[styles.homeStatCard, { width: summaryCardWidth, backgroundColor: colors.card, borderColor: colors.border }]}
                  >
                    <View style={styles.homeStatTop}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textMuted, flex: 1 }} numberOfLines={1}>
                        {lang === 'bn' ? 'আগামী ৭ দিন' : 'Next 7 Days'}
                      </Text>
                      <View style={[styles.homeStatIcon, { backgroundColor: colors.bg }]}>
                        <Ionicons name="today-outline" size={15} color={colors.text} />
                      </View>
                    </View>
                    <View style={styles.homeStatBottom}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>
                        {lang === 'bn' ? toBanglaDigits(dashboard.summaryCards.upcomingWeekCount) : dashboard.summaryCards.upcomingWeekCount}
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
                        {lang === 'bn' ? 'নিশ্চিত' : 'Confirmed'}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      setBookingsDateFrom('');
                      setBookingsDateTo('');
                      setBookingStatusFilter('TENTATIVE');
                      setBookingsVisibleCount(5);
                      setActiveTab('bookings');
                    }}
                    style={[styles.homeStatCard, { width: summaryCardWidth, backgroundColor: colors.card, borderColor: colors.border }]}
                  >
                    <View style={styles.homeStatTop}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textMuted, flex: 1 }} numberOfLines={1}>
                        {lang === 'bn' ? 'অস্থায়ী বুকিং' : 'Tentative'}
                      </Text>
                      <View style={[styles.homeStatIcon, { backgroundColor: colors.bg }]}>
                        <Ionicons name="hourglass-outline" size={15} color={colors.text} />
                      </View>
                    </View>
                    <View style={styles.homeStatBottom}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>
                        {(() => {
                          const cnt =
                            dashboard.summaryCards.pendingTentativeCount ??
                            dashboard.summaryCards.tentativeCount ??
                            0;
                          return lang === 'bn' ? toBanglaDigits(cnt) : cnt;
                        })()}
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
                        {lang === 'bn' ? 'অপেক্ষমাণ' : 'Pending'}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setActiveTab('calendar')}
                    style={[styles.homeStatCard, { width: summaryCardWidth, backgroundColor: colors.card, borderColor: colors.border }]}
                  >
                    <View style={styles.homeStatTop}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textMuted, flex: 1 }} numberOfLines={1}>
                        {lang === 'bn' ? 'খালি স্লট (দিন/রাত)' : 'Free Slots (D/N)'}
                      </Text>
                      <View style={[styles.homeStatIcon, { backgroundColor: '#DCFCE7' }]}>
                        <Ionicons name="sunny-outline" size={15} color="#0A7B3E" />
                      </View>
                    </View>
                    <View style={styles.homeStatBottom}>
                      <Text style={{ fontSize: 22, fontWeight: '800', color: '#0A7B3E' }}>
                        {(() => {
                          const fd = dashboard.summaryCards.freeDaySlotsThisMonth ?? 30;
                          const fn = dashboard.summaryCards.freeNightSlotsThisMonth ?? 30;
                          return lang === 'bn'
                            ? `${toBanglaDigits(fd)}/${toBanglaDigits(fn)}`
                            : `${fd}/${fn}`;
                        })()}
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#0A7B3E' }}>
                        {lang === 'bn' ? 'মাসিক খালি' : 'Monthly'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                </View>
              )}

              {/* Financial Summary Card */}
              {dashboard && !dashboard.hideMoney && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 16, gap: 12 }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Ionicons name="stats-chart-outline" size={17} color="#06203B" />
                      <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>
                        {lang === 'bn' ? 'আর্থিক সারসংক্ষেপ' : 'Financial Summary'}
                      </Text>
                      {loadingPeriod && <ActivityIndicator size="small" color="#0A7B3E" />}
                    </View>
                    <TouchableOpacity
                      onPress={() => {
                        const ymd = dashboard?.todayYMD || new Date().toISOString().slice(0, 10);
                        const y = parseInt(ymd.slice(0, 4), 10);
                        const m = parseInt(ymd.slice(5, 7), 10);
                        const lastDay = new Date(y, m, 0).getDate();
                        const ym = ymd.slice(0, 7);
                        setCustomFrom(`${ym}-01`);
                        setCustomTo(`${ym}-${String(lastDay).padStart(2, '0')}`);
                      }}
                      style={{ backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.text }}>
                        {lang === 'bn' ? 'চলতি মাস' : 'This Month'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Date Range Row */}
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    <TouchableOpacity
                      onPress={() => setDatePickerTarget('FROM')}
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.text }} numberOfLines={1}>
                        {customFrom
                          ? (() => {
                              const [y, m, d] = customFrom.split('-').map(Number);
                              return lang === 'bn'
                                ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                                : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                            })()
                          : 'Select'}
                      </Text>
                      <Ionicons name="calendar-outline" size={14} color={colors.textMuted} />
                    </TouchableOpacity>

                    <Text style={{ color: colors.textMuted, fontWeight: '800' }}>→</Text>

                    <TouchableOpacity
                      onPress={() => setDatePickerTarget('TO')}
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.text }} numberOfLines={1}>
                        {customTo
                          ? (() => {
                              const [y, m, d] = customTo.split('-').map(Number);
                              return lang === 'bn'
                                ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                                : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                            })()
                          : 'Select'}
                      </Text>
                      <Ionicons name="calendar-outline" size={14} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>

                  {/* Collection Progress Bar */}
                  <View style={{ gap: 5 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '600', color: colors.textMuted }}>
                        {lang === 'bn' ? 'সংগ্রহের হার' : 'Collection Rate'}
                      </Text>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#0A7B3E' }}>
                        {collectPct}%
                      </Text>
                    </View>
                    <View style={{ height: 7, borderRadius: 4, backgroundColor: colors.bg, overflow: 'hidden' }}>
                      <View style={{ width: `${collectPct}%`, height: '100%', backgroundColor: '#0A7B3E', borderRadius: 4 }} />
                    </View>
                  </View>

                  {/* Income / Revenue / Expenses / Dues Rows */}
                  <View style={{ gap: 10, paddingTop: 4 }}>
                    <TouchableOpacity onPress={() => setIncomeModalOpen(true)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#0A7B3E' }} />
                        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>
                          {lang === 'bn' ? 'আয় (সংগৃহীত)' : 'Income (Collected)'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: '#0A7B3E' }}>
                        {formatCurrency(collectedVal, lang)}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => setRevenueModalOpen(true)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#06203B' }} />
                        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>
                          {lang === 'bn' ? 'মোট রাজস্ব' : 'Total Revenue'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>
                        {formatCurrency(revenueVal, lang)}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => setCostModalOpen(true)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#D97706' }} />
                        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>
                          {lang === 'bn' ? 'মোট খরচ (Cost)' : 'Total Cost'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: '#D97706' }}>
                        {formatCurrency(expenseVal, lang)}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity onPress={() => setDuesModalOpen(true)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#DC2626' }} />
                        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>
                          {lang === 'bn' ? 'মোট বকেয়া (Dues)' : 'Total Dues'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: '#DC2626' }}>
                        {formatCurrency(dueVal, lang)}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

            </View>
            );
          })()}

          {/* TAB 2: SWIPEABLE CALENDAR */}
          {activeTab === 'calendar' && !dashboard && refreshing && (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 28, alignItems: 'center', gap: 10 }]}>
              <ActivityIndicator size="large" color="#0A7B3E" />
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                {lang === 'bn' ? 'ক্যালেন্ডার ডাটা লোড হচ্ছে...' : 'Loading calendar data...'}
              </Text>
            </View>
          )}
          {activeTab === 'calendar' && dashboard && (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 19, fontWeight: '800', color: colors.text }}>
                  {lang === 'bn' ? 'বুকিং ক্যালেন্ডার' : 'Booking Calendar'}
                </Text>
                <TouchableOpacity
                  onPress={() => setCalSwipeMode((m) => (m === 'MONTH' ? 'YEAR' : 'MONTH'))}
                  style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12 }}
                >
                  <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700' }}>
                    {calSwipeMode === 'MONTH'
                      ? lang === 'bn' ? 'সোয়াইপ: মাস' : 'Swipe: Month'
                      : lang === 'bn' ? 'সোয়াইপ: বছর' : 'Swipe: Year'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Month Name & Year Direct Picker Bar */}
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 12 }]}>
                <TouchableOpacity
                  onPress={() => shiftCalMonth(-1)}
                  style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="chevron-back" size={18} color={colors.text} />
                </TouchableOpacity>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setCalMonthPickerOpen(true)}
                    style={{ backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  >
                    <Text style={{ fontWeight: '800', fontSize: 13, color: colors.text }}>
                      {(() => {
                        const mIdx = Math.max(0, Math.min(11, Number(calMonthYM.split('-')[1]) - 1));
                        return lang === 'bn' ? EN_MONTHS_BN[mIdx] : EN_MONTHS[mIdx];
                      })()}
                    </Text>
                    <Ionicons name="chevron-down" size={13} color={colors.textMuted} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setCalYearPickerOpen(true)}
                    style={{ backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  >
                    <Text style={{ fontWeight: '800', fontSize: 13, color: colors.text }}>
                      {calMonthYM.split('-')[0]}
                    </Text>
                    <Ionicons name="chevron-down" size={13} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>

                <TouchableOpacity onPress={() => shiftCalMonth(1)} style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="chevron-forward" size={18} color={colors.text} />
                </TouchableOpacity>
              </View>

              <View {...calPanResponder.panHandlers}>
                {renderMiniCalendar(
                  calMonthYM,
                  calBookings,
                  selectedCalDay,
                  (ymd) => {
                    setSelectedCalDay(ymd);
                    const activeDayBookings = calBookings.filter(
                      (b: any) => b.event_date === ymd && b.status !== 'CANCELLED' && b.status !== 'NO_SHOW'
                    );
                    const isPastYmd = ymd < getTodayDhakaYMD();
                    if (activeDayBookings.length > 0) {
                      const dayNum = toBanglaDigits(Number(ymd.split('-')[2]));
                      const slotsBn = activeDayBookings
                        .map((b: any) => (b.slot === 'DAY' ? 'দিন (Day)' : b.slot === 'NIGHT' ? 'রাত (Night)' : 'দিন ও রাত (Full)'))
                        .join(', ');
                      const slotsEn = activeDayBookings.map((b: any) => b.slot).join(', ');
                      showToast(
                        lang === 'bn'
                          ? `${dayNum} তারিখে ${slotsBn} বুকিং আছে — বিস্তারিত দেখতে নিচে ট্যাপ করুন`
                          : `${slotsEn} booked on ${ymd} — tap below to view details`,
                        'info'
                      );
                    } else if (isPastYmd) {
                      showToast(
                        lang === 'bn'
                          ? 'এই অতীত তারিখে কোনো সক্রিয় বুকিং ছিল না।'
                          : 'No active bookings were recorded on this past date.',
                        'info'
                      );
                    } else {
                      showToast(
                        lang === 'bn' ? 'এই তারিখে সব স্লট খালি আছে।' : 'All slots are free on this date.',
                        'info'
                      );
                    }
                  },
                  colors,
                  lang,
                  calCellSize
                )}
              </View>

              {selectedCalDay && (() => {
                const allDayBookings = calBookings.filter((b: any) => b.event_date === selectedCalDay);
                const dayBookings = allDayBookings.filter(
                  (b: any) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW'
                );
                const cancelledDayBookings = allDayBookings.filter(
                  (b: any) => b.status === 'CANCELLED'
                );
                const dayBooking = dayBookings.find((b: any) => b.slot === 'DAY' || b.slot === 'FULL');
                const nightBooking = dayBookings.find((b: any) => b.slot === 'NIGHT' || b.slot === 'FULL');
                const fullBooking = dayBookings.find((b: any) => b.slot === 'FULL') || dayBooking || nightBooking;

                const slotOptions: Array<{
                  key: 'DAY' | 'NIGHT' | 'FULL';
                  iconName: string;
                  bn: string;
                  en: string;
                  timeBn: string;
                  timeEn: string;
                  bookedBy: any;
                }> = [
                    { key: 'DAY', iconName: 'sunny-outline', bn: 'দিন (Day)', en: 'Day Shift', timeBn: 'সকাল ৯:০০ – বিকাল ৪:০০ • বুক করতে ট্যাপ করুন', timeEn: '9:00 AM – 4:00 PM • Tap to book', bookedBy: dayBooking },
                    { key: 'NIGHT', iconName: 'moon-outline', bn: 'রাত (Night)', en: 'Night Shift', timeBn: 'বিকাল ৫:০০ – রাত ১১:৩০ • বুক করতে ট্যাপ করুন', timeEn: '5:00 PM – 11:30 PM • Tap to book', bookedBy: nightBooking },
                    { key: 'FULL', iconName: 'partly-sunny-outline', bn: 'দিন ও রাত (Full)', en: 'Full Day', timeBn: 'সম্পূর্ণ দিন • বুক করতে ট্যাপ করুন', timeEn: 'Full Day • Tap to book', bookedBy: fullBooking },
                  ];

                return (
                  <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 10, padding: 14 }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Ionicons name="calendar-outline" size={16} color="#06203B" />
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 13.5 }}>
                        {formatDualDateFromYMD(selectedCalDay, lang)}
                      </Text>
                    </View>

                    {/* Day / Night / Full Day Option Cards */}
                    <View style={{ gap: 8 }}>
                      {slotOptions.map((opt) => {
                        const isBooked = Boolean(opt.bookedBy);
                        const isPastDay = selectedCalDay < getTodayDhakaYMD();
                        return (
                          <TouchableOpacity
                            key={opt.key}
                            onPress={() => {
                              if (isBooked) {
                                setDetailBookingId(opt.bookedBy.id);
                              } else if (isPastDay) {
                                showToast(
                                  lang === 'bn' ? 'অতীত তারিখে নতুন বুকিং করা যাবে না।' : 'Cannot create a new booking on a past date.',
                                  'error'
                                );
                              } else if (canCreate) {
                                setNewBookingPrefill({ date: selectedCalDay, slot: opt.key });
                                setNewBookingOpen(true);
                              }
                            }}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 10,
                              padding: 12,
                              borderRadius: 14,
                              opacity: isPastDay && !isBooked ? 0.55 : 1,
                              backgroundColor: isBooked ? colors.crimsonSoft : colors.bg,
                              borderWidth: 1,
                              borderColor: isBooked ? colors.crimson + '44' : colors.border,
                            }}
                          >
                            <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
                              <Ionicons name={opt.iconName as any} size={18} color={isBooked ? colors.crimson : colors.text} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={{ fontWeight: '800', fontSize: 13.5, color: colors.text }}>
                                {lang === 'bn' ? opt.bn : opt.en}
                              </Text>
                              <Text style={{ fontSize: 11, fontWeight: '600', color: isBooked ? colors.crimson : colors.textMuted, marginTop: 2 }} numberOfLines={1}>
                                {isBooked
                                  ? `${opt.bookedBy.customer_name} • ${lang === 'bn' ? 'বিস্তারিত দেখতে ট্যাপ করুন' : 'Tap to view details'}`
                                  : isPastDay
                                    ? lang === 'bn'
                                      ? 'অতীত তারিখ (খালি ছিল)'
                                      : 'Past date (was free)'
                                    : lang === 'bn'
                                      ? opt.timeBn
                                      : opt.timeEn}
                              </Text>
                            </View>
                            <View
                              style={{
                                paddingHorizontal: 10,
                                paddingVertical: 5,
                                borderRadius: 10,
                                backgroundColor: isBooked ? '#FEE2E2' : isPastDay ? colors.cardAlt : '#DCFCE7',
                              }}
                            >
                              <Text style={{ color: isBooked ? '#DC2626' : isPastDay ? colors.textMuted : '#0A7B3E', fontSize: 11, fontWeight: '800' }}>
                                {isBooked ? (lang === 'bn' ? 'বিস্তারিত →' : 'Details →') : isPastDay ? (lang === 'bn' ? 'অতীত' : 'Past') : lang === 'bn' ? 'খালি' : 'Free'}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}

                      {cancelledDayBookings.map((cb: any) => (
                        <TouchableOpacity
                          key={cb.id}
                          onPress={() => setDetailBookingId(cb.id)}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: 11,
                            borderRadius: 12,
                            backgroundColor: colors.bg,
                            borderWidth: 1,
                            borderColor: colors.border,
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontWeight: '800', fontSize: 12.5, color: colors.textMuted }}>
                              {cb.customer_name} ({cb.slot})
                            </Text>
                            <Text style={{ fontSize: 11, color: '#DC2626', fontWeight: '700' }}>
                              #{cb.booking_number} • {lang === 'bn' ? 'বাতিলকৃত বুকিং — বিস্তারিত দেখুন' : 'Cancelled booking — tap for details'}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                );
              })()}
            </View>
          )}

          {/* TAB 3: BOOKINGS */}
          {activeTab === 'bookings' && (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <Ionicons name="search-outline" size={17} color={colors.textMuted} />
                  <TextInput
                    value={bookingSearch}
                    onChangeText={(txt) => {
                      setBookingSearch(txt);
                      setBookingsVisibleCount(5);
                    }}
                    placeholder={lang === 'bn' ? 'নাম বা বুকিং নং খুঁজুন...' : 'Search customer or ID...'}
                    placeholderTextColor={colors.textMuted}
                    style={{ flex: 1, color: colors.text, fontSize: 13.5, paddingVertical: 2 }}
                  />
                </View>
                {canCreate && (
                  <TouchableOpacity
                    onPress={() => {
                      setNewBookingPrefill({});
                      setNewBookingOpen(true);
                    }}
                    style={[styles.addSquareBtn, { backgroundColor: '#0A7B3E' }]}
                  >
                    <Ionicons name="add" size={24} color="#fff" />
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {(
                  [
                    { key: '', bn: `সবগুলো (${toBanglaDigits(bookings.length)})`, en: `All (${bookings.length})` },
                    { key: 'CONFIRMED', bn: 'নিশ্চিত', en: 'Confirmed' },
                    { key: 'TENTATIVE', bn: 'অস্থায়ী', en: 'Tentative' },
                    { key: 'CANCELLED', bn: 'বাতিল', en: 'Cancelled' },
                  ] as const
                ).map((st) => {
                  const active = bookingStatusFilter === st.key;
                  return (
                    <TouchableOpacity
                      key={st.key || 'ALL'}
                      onPress={() => {
                        setBookingStatusFilter(st.key);
                        setBookingsVisibleCount(5);
                      }}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? '#06203B' : colors.card,
                          borderColor: active ? '#06203B' : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? '#fff' : colors.textMuted, fontWeight: '800', fontSize: 12 }}>
                        {lang === 'bn' ? st.bn : st.en}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Bookings Calendar Date Filter */}
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TouchableOpacity
                  onPress={() => setDatePickerTarget('BOOKINGS_FROM')}
                  style={{ flex: 1, backgroundColor: colors.card, borderColor: bookingsDateFrom ? colors.primary : colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.text }} numberOfLines={1}>
                    {bookingsDateFrom
                      ? (() => {
                          const [y, m, d] = bookingsDateFrom.split('-').map(Number);
                          return lang === 'bn'
                            ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                            : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                        })()
                      : lang === 'bn'
                      ? 'শুরুর তারিখ'
                      : 'From Date'}
                  </Text>
                  <Ionicons name="calendar-outline" size={14} color={colors.textMuted} />
                </TouchableOpacity>

                <Text style={{ color: colors.textMuted, fontWeight: '800' }}>→</Text>

                <TouchableOpacity
                  onPress={() => setDatePickerTarget('BOOKINGS_TO')}
                  style={{ flex: 1, backgroundColor: colors.card, borderColor: bookingsDateTo ? colors.primary : colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.text }} numberOfLines={1}>
                    {bookingsDateTo
                      ? (() => {
                          const [y, m, d] = bookingsDateTo.split('-').map(Number);
                          return lang === 'bn'
                            ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                            : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                        })()
                      : lang === 'bn'
                      ? 'শেষ তারিখ'
                      : 'To Date'}
                  </Text>
                  <Ionicons name="calendar-outline" size={14} color={colors.textMuted} />
                </TouchableOpacity>

                {(bookingsDateFrom || bookingsDateTo) && (
                  <TouchableOpacity
                    onPress={() => {
                      setBookingsDateFrom('');
                      setBookingsDateTo('');
                      setBookingsVisibleCount(5);
                    }}
                    style={{ backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10 }}
                  >
                    <Text style={{ color: '#DC2626', fontWeight: '800', fontSize: 11.5 }}>
                      {lang === 'bn' ? 'সব' : 'All'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {refreshing && bookings.length === 0 && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 26, alignItems: 'center', gap: 10 }]}>
                  <ActivityIndicator size="large" color="#0A7B3E" />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'বুকিং তালিকা লোড হচ্ছে...' : 'Loading bookings...'}
                  </Text>
                </View>
              )}

              {!refreshing && filteredBookings.length === 0 && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 26, alignItems: 'center' }]}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'কোনো বুকিং পাওয়া যায়নি।' : 'No bookings found.'}
                  </Text>
                </View>
              )}

              {filteredBookings.slice(0, bookingsVisibleCount).map((b) => {
                const isConfirmed = b.status === 'CONFIRMED';
                const isTentative = b.status === 'TENTATIVE';
                const badgeBg = isConfirmed ? '#DCFCE7' : isTentative ? '#FEF3C7' : '#FEE2E2';
                const badgeFg = isConfirmed ? '#0A7B3E' : isTentative ? '#B45309' : '#DC2626';
                const statusLabel = isConfirmed
                  ? lang === 'bn' ? 'নিশ্চিত' : 'Confirmed'
                  : isTentative
                  ? lang === 'bn' ? 'অস্থায়ী' : 'Tentative'
                  : lang === 'bn' ? 'বাতিল' : 'Cancelled';
                const slotIcon = b.slot === 'DAY' ? 'sunny-outline' : b.slot === 'NIGHT' ? 'moon-outline' : 'partly-sunny-outline';
                const slotLabel = b.slot === 'DAY'
                  ? (lang === 'bn' ? 'দিন (Day)' : 'Day')
                  : b.slot === 'NIGHT'
                  ? (lang === 'bn' ? 'রাত (Night)' : 'Night')
                  : (lang === 'bn' ? 'দিন ও রাত (Full)' : 'Full Day');

                return (
                <TouchableOpacity
                  key={b.id}
                  onPress={() => setDetailBookingId(b.id)}
                  style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 15, gap: 6 }]}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontWeight: '700', color: colors.textMuted, fontSize: 11.5 }}>
                      #{b.booking_number} • {formatDualDateFromYMD(b.event_date, lang)}
                    </Text>
                    <View style={{ backgroundColor: badgeBg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: badgeFg }}>
                        {statusLabel}
                      </Text>
                    </View>
                  </View>

                  <Text style={{ fontWeight: '800', color: colors.text, fontSize: 16 }}>
                    {b.customer_name}
                  </Text>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Ionicons name={slotIcon as any} size={14} color={colors.textMuted} />
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textMuted }}>
                      {slotLabel}
                    </Text>
                  </View>

                  {canSeeMoney && b.total_amount !== undefined && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
                      {Number(b.due_amount || 0) === 0 ? (
                        <View>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.textMuted }}>
                            {lang === 'bn' ? 'পরিশোধিত' : 'Paid'}
                          </Text>
                          <Text style={{ fontSize: 15, fontWeight: '800', color: '#0A7B3E' }}>
                            {formatCurrency(b.total_amount, lang)}
                          </Text>
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', gap: 16 }}>
                          <View>
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.textMuted }}>
                              {lang === 'bn' ? 'মোট ভাড়া' : 'Total'}
                            </Text>
                            <Text style={{ fontSize: 14.5, fontWeight: '800', color: colors.text }}>
                              {formatCurrency(b.total_amount, lang)}
                            </Text>
                          </View>
                          <View>
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#DC2626' }}>
                              {lang === 'bn' ? 'বকেয়া' : 'Due'}
                            </Text>
                            <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#DC2626' }}>
                              {formatCurrency(b.due_amount || 0, lang)}
                            </Text>
                          </View>
                        </View>
                      )}
                      <View style={{ backgroundColor: colors.bg, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: colors.text }}>
                          {lang === 'bn' ? 'বিস্তারিত' : 'Details'}
                        </Text>
                        <Ionicons name="chevron-forward" size={13} color={colors.text} />
                      </View>
                    </View>
                  )}
                </TouchableOpacity>
                );
              })}

              {filteredBookings.length > bookingsVisibleCount && (
                <TouchableOpacity
                  onPress={() => setBookingsVisibleCount((prev) => prev + 5)}
                  style={[styles.primaryFullBtn, { backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primary }]}
                >
                  <Ionicons name="chevron-down-circle-outline" size={18} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>
                    {lang === 'bn'
                      ? `আরও লোড করুন (+৫টি) • বাকি ${toBanglaDigits(filteredBookings.length - bookingsVisibleCount)}টি`
                      : `Load More (+5) • ${filteredBookings.length - bookingsVisibleCount} remaining`}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* TAB 4: CUSTOMERS */}
          {activeTab === 'customers' && (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <Ionicons name="search-outline" size={17} color={colors.textMuted} />
                  <TextInput
                    value={customerSearch}
                    onChangeText={setCustomerSearch}
                    placeholder={lang === 'bn' ? 'গ্রাহকের নাম বা ফোন...' : 'Search name or phone...'}
                    placeholderTextColor={colors.textMuted}
                    style={{ flex: 1, color: colors.text, fontSize: 13.5, paddingVertical: 2 }}
                  />
                </View>
                {canCreate && (
                  <TouchableOpacity
                    onPress={() => setAddCustOpen(true)}
                    style={[styles.addSquareBtn, { backgroundColor: '#0A7B3E' }]}
                  >
                    <Ionicons name="person-add-outline" size={20} color="#fff" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text }}>
                  {lang === 'bn' ? 'গ্রাহক তালিকা' : 'Customers'}
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted }}>
                  {lang === 'bn'
                    ? `মোট ${toBanglaDigits(filteredCustomers.length)} জন`
                    : `${filteredCustomers.length} total`}
                </Text>
              </View>

              {refreshing && customers.length === 0 && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 26, alignItems: 'center', gap: 10 }]}>
                  <ActivityIndicator size="large" color="#0A7B3E" />
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'গ্রাহক তালিকা লোড হচ্ছে...' : 'Loading customers...'}
                  </Text>
                </View>
              )}

              {!refreshing && filteredCustomers.length === 0 && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 26, alignItems: 'center' }]}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'কোনো গ্রাহক পাওয়া যায়নি।' : 'No customers found.'}
                  </Text>
                </View>
              )}

              {filteredCustomers.map((c, idx) => {
                const avatarThemes = [
                  { bg: '#06203B', fg: '#FFFFFF' },
                  { bg: themeMode === 'dark' ? '#1E293B' : '#E2E8F0', fg: colors.text },
                  { bg: '#A7F3D0', fg: '#065F46' },
                ];
                const av = avatarThemes[idx % avatarThemes.length];
                const custBookings = bookings.filter((b) => b.customer_id === c.id && b.status !== 'CANCELLED');
                const custDue = custBookings.reduce((sum, b) => sum + Number(b.due_amount || 0), 0);

                return (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => openCustomerHistory(c)}
                  style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 14, gap: 10 }]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: av.bg, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontWeight: '800', fontSize: 15, color: av.fg }}>
                        {(c.name || 'U').trim().slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 15.5 }} numberOfLines={1}>
                        {c.name}
                      </Text>
                      <Text style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 2 }}>
                        {c.phone}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => Linking.openURL(`tel:${c.phone}`)}
                      style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#A7F3D0', alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Ionicons name="call-outline" size={18} color="#065F46" />
                    </TouchableOpacity>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textMuted }}>
                      {lang === 'bn'
                        ? `মোট বুকিং: ${toBanglaDigits(custBookings.length)}টি`
                        : `Bookings: ${custBookings.length}`}
                    </Text>
                    {custDue > 0 ? (
                      <View style={{ backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#DC2626' }}>
                          {lang === 'bn' ? 'বকেয়া' : 'Due'} {formatCurrency(custDue, lang)}
                        </Text>
                      </View>
                    ) : (
                      <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0A7B3E' }}>
                          {lang === 'bn' ? 'পরিশোধিত' : 'Paid'}
                        </Text>
                      </View>
                    )}
                  </View>
                </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* TAB 5: MORE */}
          {activeTab === 'more' && (
            <View style={{ gap: 14 }}>
              {/* Dark Navy Profile Hero Card */}
              <TouchableOpacity
                onPress={openProfileModal}
                style={{ backgroundColor: '#06203B', borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                {user?.picture ? (
                  <Image source={{ uri: user.picture }} style={{ width: 50, height: 50, borderRadius: 25 }} />
                ) : (
                  <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: '#163452', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontSize: 20, fontWeight: '800', color: '#FFFFFF' }}>
                      {(user?.name || 'U').slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '800', color: '#FFFFFF', fontSize: 16 }}>{user?.name}</Text>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#34D399', marginTop: 4 }}>
                    {activeRole} • {lang === 'bn' ? 'প্রোফাইল ও সেটিংস সম্পাদনা' : 'Edit Profile & Settings'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
              </TouchableOpacity>

              {canSeeMoney && report && (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 16, gap: 10 }]}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>
                      {lang === 'bn' ? 'চলতি মাসের রিপোর্ট সারসংক্ষেপ' : 'Monthly Financial Summary'}
                    </Text>
                    <View style={{ backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 }}>
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.textMuted }}>
                        {(() => {
                          const ym = dashboard?.currentMonthYM || new Date().toISOString().slice(0, 7);
                          const [y, m] = ym.split('-').map(Number);
                          return lang === 'bn'
                            ? `${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                            : `${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                        })()}
                      </Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <Text style={{ color: colors.textMuted, fontWeight: '600', fontSize: 13 }}>
                      {lang === 'bn' ? 'মোট রাজস্ব' : 'Total Revenue'}
                    </Text>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                      {formatCurrency(report.revenue || 0, lang)}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: '#0A7B3E', fontWeight: '600', fontSize: 13 }}>
                      {lang === 'bn' ? 'সংগৃহীত' : 'Collected'}
                    </Text>
                    <Text style={{ color: '#0A7B3E', fontWeight: '700', fontSize: 14 }}>
                      {formatCurrency(report.collected || 0, lang)}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: '#DC2626', fontWeight: '600', fontSize: 13 }}>
                      {lang === 'bn' ? 'মোট খরচ' : 'Expenses'}
                    </Text>
                    <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 14 }}>
                      {formatCurrency(report.expenses || 0, lang)}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, marginTop: 2, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14.5 }}>
                      {lang === 'bn' ? 'নিট লাভ' : 'Net Profit'}
                    </Text>
                    <Text style={{ color: colors.text, fontWeight: '800', fontSize: 19 }}>
                      {formatCurrency(report.profit || 0, lang)}
                    </Text>
                  </View>
                </View>
              )}

              <TouchableOpacity
                onPress={() => setActiveRoom(null)}
                style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ionicons name="swap-horizontal" size={18} color={colors.text} />
                  <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                    {lang === 'bn' ? 'রুম পরিবর্তন করুন' : 'Switch Room'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleLogout}
                style={{ backgroundColor: '#FEE2E2', borderRadius: 14, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
              >
                <Ionicons name="log-out-outline" size={18} color="#DC2626" />
                <Text style={{ fontWeight: '800', color: '#DC2626', fontSize: 14 }}>
                  {lang === 'bn' ? 'লগআউট করুন' : 'Sign Out'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>

        {/* Rounded Floating Bottom Bar with Raised Middle Button */}
        <View style={{ backgroundColor: 'transparent' }}>
          <View style={[styles.bottomBarFloat, { backgroundColor: colors.tabBg, borderColor: colors.border, shadowColor: colors.shadow }]}>
            {(
              [
                { key: 'home', icon: 'home', bn: 'হোম', en: 'Home' },
                { key: 'calendar', icon: 'calendar', bn: 'ক্যালেন্ডার', en: 'Calendar' },
                { key: 'bookings', icon: 'add', bn: 'বুকিং', en: 'Bookings', isCenter: true },
                { key: 'customers', icon: 'people', bn: 'গ্রাহক', en: 'Customers' },
                { key: 'more', icon: 'grid', bn: 'আরও', en: 'More' },
              ] as Array<{ key: TabKey; icon: string; bn: string; en: string; isCenter?: boolean }>
            ).map((tab) => {
              const active = activeTab === tab.key;
              if (tab.isCenter) {
                return (
                  <TouchableOpacity
                    key={tab.key}
                    onPress={() => navigateTab('bookings')}
                    style={styles.centerTabWrap}
                  >
                    <View style={[styles.centerTabCircle, { backgroundColor: colors.primary, borderColor: colors.tabBg }]}>
                      <Ionicons name={active ? 'list' : 'calendar-outline'} size={22} color="#fff" />
                    </View>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: colors.primary, marginTop: 2 }}>
                      {lang === 'bn' ? tab.bn : tab.en}
                    </Text>
                  </TouchableOpacity>
                );
              }
              return (
                <TouchableOpacity
                  key={tab.key}
                  onPress={() => navigateTab(tab.key)}
                  style={styles.tabItem}
                >
                  <Ionicons
                    name={(active ? tab.icon : `${tab.icon}-outline`) as any}
                    size={20}
                    color={active ? colors.primary : colors.textMuted}
                  />
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: active ? '800' : '600',
                      color: active ? colors.primary : colors.textMuted,
                      marginTop: 2,
                    }}
                  >
                    {lang === 'bn' ? tab.bn : tab.en}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Modals */}
        <BookingModal
          visible={newBookingOpen}
          onClose={() => setNewBookingOpen(false)}
          roomId={activeRoom.id}
          customers={customers}
          initialDate={newBookingPrefill.date}
          initialSlot={newBookingPrefill.slot}
          lang={lang}
          colors={colors}
          onCreated={loadRoomData}
        />

        <BookingDetailSheet
          bookingId={detailBookingId}
          room={activeRoom}
          role={activeRole}
          lang={lang}
          colors={colors}
          serverUrl={DEFAULT_SERVER_URL}
          onClose={() => setDetailBookingId(null)}
          onUpdated={loadRoomData}
        />

        {/* Add Customer Modal */}
        <Modal visible={addCustOpen} transparent animationType="fade" onRequestClose={() => setAddCustOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.modalHeaderRow}>
                <View style={[styles.modalHeaderIcon, { backgroundColor: colors.primarySoft }]}>
                  <Ionicons name="person-add-outline" size={20} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalHeaderTitle, { color: colors.text }]}>
                    {lang === 'bn' ? 'নতুন গ্রাহক যোগ করুন' : 'Add Customer'}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 1 }}>
                    {lang === 'bn' ? 'গ্রাহকের নাম ও মোবাইল নম্বর দিন' : 'Enter customer contact details'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setAddCustOpen(false)}
                  disabled={savingCustomer}
                  style={[styles.modalClosePill, { backgroundColor: colors.cardAlt }]}
                >
                  <Ionicons name="close" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <TextInput
                value={newCustName}
                onChangeText={setNewCustName}
                placeholder={lang === 'bn' ? 'গ্রাহকের নাম' : 'Customer Name'}
                placeholderTextColor={colors.textMuted}
                style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
              />
              <TextInput
                value={newCustPhone}
                onChangeText={setNewCustPhone}
                placeholder={lang === 'bn' ? 'মোবাইল নম্বর' : 'Phone Number'}
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
              />
              <TextInput
                value={newCustAddress}
                onChangeText={setNewCustAddress}
                placeholder={lang === 'bn' ? 'গ্রাহকের ঠিকানা / লোকেশন' : 'Customer Address / Location'}
                placeholderTextColor={colors.textMuted}
                style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
              />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                <TouchableOpacity onPress={() => setAddCustOpen(false)} disabled={savingCustomer} style={[styles.modalBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border, borderWidth: 1 }]}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বাতিল' : 'Cancel'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleAddCustomer} disabled={savingCustomer} style={[styles.modalBtn, { backgroundColor: colors.primary, opacity: savingCustomer ? 0.7 : 1 }]}>
                  {savingCustomer ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <ActivityIndicator size="small" color="#fff" />
                      <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সেভ হচ্ছে...' : 'Saving...'}</Text>
                    </View>
                  ) : (
                    <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সংরক্ষণ' : 'Save'}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Customer All Bookings History Modal (Confirmed, Tentative, Cancelled) */}
        <Modal visible={custHistoryOpen} animationType="slide" onRequestClose={() => setCustHistoryOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setCustHistoryOpen(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]} numberOfLines={1}>
                {custHistoryData?.name || ''}
              </Text>
              <View style={{ width: 48 }} />
            </View>

            <View style={{ padding: 14, gap: 8 }}>
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={{ fontWeight: '800', color: colors.text, fontSize: 15 }}>{custHistoryData?.name}</Text>
                <Text style={{ color: colors.primary, fontSize: 12, marginTop: 2 }}>📞 {custHistoryData?.phone}</Text>
                {custHistoryData?.address ? (
                  <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>📍 {custHistoryData.address}</Text>
                ) : null}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {(['', 'CONFIRMED', 'TENTATIVE', 'CANCELLED'] as const).map((st) => {
                  const active = custHistoryFilter === st;
                  return (
                    <TouchableOpacity
                      key={st || 'ALL'}
                      onPress={() => setCustHistoryFilter(st)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? colors.primary : colors.card,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '700', fontSize: 11 }}>
                        {st || (lang === 'bn' ? 'সব বুকিং' : 'All Bookings')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {custHistoryLoading ? (
              <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 30 }} />
            ) : (
              <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 10 }}>
                {custHistoryBookings
                  .filter((b) => !custHistoryFilter || b.status === custHistoryFilter)
                  .map((b) => (
                    <TouchableOpacity
                      key={b.id}
                      onPress={() => {
                        setCustHistoryOpen(false);
                        setDetailBookingId(b.id);
                      }}
                      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontWeight: '800', color: colors.primary, fontSize: 12 }}>{b.booking_number}</Text>
                        <Text
                          style={{
                            fontWeight: '800',
                            fontSize: 11,
                            color:
                              b.status === 'CONFIRMED'
                                ? colors.primary
                                : b.status === 'TENTATIVE'
                                  ? colors.amber
                                  : '#DC2626',
                          }}
                        >
                          {b.slot} • {b.status}
                        </Text>
                      </View>
                      <Text style={{ fontWeight: '700', color: colors.text, marginTop: 4 }}>{b.hall_name}</Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                        📅 {formatDualDateFromYMD(b.event_date, lang)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                {custHistoryBookings.length === 0 && (
                  <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 20 }}>
                    {lang === 'bn' ? 'এই গ্রাহকের কোনো বুকিং নেই' : 'No bookings found for this customer'}
                  </Text>
                )}
              </ScrollView>
            )}
          </SafeScreen>
        </Modal>

        {/* Add Expense Modal (Electricity Bill, Salary, Repair, etc.) */}
        <Modal visible={addExpenseOpen} transparent animationType="fade" onRequestClose={() => setAddExpenseOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.modalHeaderRow}>
                <View style={[styles.modalHeaderIcon, { backgroundColor: colors.amberSoft }]}>
                  <Ionicons name="receipt-outline" size={20} color={colors.amber} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalHeaderTitle, { color: colors.text }]}>
                    {lang === 'bn' ? 'নতুন খরচ যোগ করুন' : 'Add Expense'}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 1 }}>
                    {lang === 'bn' ? 'খরচের ধরন ও পরিমাণ লিখুন' : 'Select category and enter amount'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setAddExpenseOpen(false)}
                  disabled={savingExpense}
                  style={[styles.modalClosePill, { backgroundColor: colors.cardAlt }]}
                >
                  <Ionicons name="close" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {(['ELECTRICITY', 'SALARY', 'REPAIR', 'CLEANING', 'DECORATION_MATERIAL', 'FOOD', 'OTHER'] as const).map((cat) => (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setExpCategory(cat)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: expCategory === cat ? colors.primary : colors.bg,
                        borderColor: expCategory === cat ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Text style={{ color: expCategory === cat ? '#fff' : colors.text, fontSize: 11, fontWeight: '700' }}>
                      {cat === 'ELECTRICITY' ? 'বিদ্যুৎ বিল' : cat}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <TextInput
                value={expAmount}
                onChangeText={setExpAmount}
                keyboardType="numeric"
                placeholder={lang === 'bn' ? 'খরচের পরিমাণ (৳)' : 'Amount (৳)'}
                placeholderTextColor={colors.textMuted}
                style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
              />
              <TextInput
                value={expNote}
                onChangeText={setExpNote}
                placeholder={lang === 'bn' ? 'বিবরণ / নোট' : 'Note / Description'}
                placeholderTextColor={colors.textMuted}
                style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
              />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                <TouchableOpacity onPress={() => setAddExpenseOpen(false)} disabled={savingExpense} style={[styles.modalBtn, { backgroundColor: colors.cardAlt, borderColor: colors.border, borderWidth: 1 }]}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বাতিল' : 'Cancel'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleAddExpense} disabled={savingExpense} style={[styles.modalBtn, { backgroundColor: colors.primary, opacity: savingExpense ? 0.7 : 1 }]}>
                  {savingExpense ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <ActivityIndicator size="small" color="#fff" />
                      <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সেভ হচ্ছে...' : 'Saving...'}</Text>
                    </View>
                  ) : (
                    <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সংরক্ষণ' : 'Save'}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Notifications Modal */}
        <Modal visible={notificationsOpen} animationType="slide" onRequestClose={() => setNotificationsOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setNotificationsOpen(false)}
                style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="arrow-back" size={18} color={colors.text} />
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, marginLeft: 10 }]}>
                {lang === 'bn' ? 'বিজ্ঞপ্তি (Notifications)' : 'Notifications'}
              </Text>
              {unreadNotifCount > 0 && activeRoom && (
                <TouchableOpacity
                  onPress={async () => {
                    try {
                      await apiFetch(`/api/rooms/${activeRoom.id}/notifications/read-all`, { method: 'POST' });
                      setUnreadNotifCount(0);
                      setNotificationsList((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
                    } catch {}
                  }}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: colors.primarySoft }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: colors.primary }}>
                    {lang === 'bn' ? 'সব পঠিত' : 'Mark all read'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
            <ScrollView contentContainerStyle={styles.scrollPad}>
              {loadingNotifs ? (
                <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 40 }} />
              ) : notificationsList.length === 0 ? (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 28, alignItems: 'center', gap: 8 }]}>
                  <Ionicons name="notifications-off-outline" size={34} color={colors.textMuted} />
                  <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textMuted }}>
                    {lang === 'bn' ? 'কোনো বিজ্ঞপ্তি নেই' : 'No notifications yet'}
                  </Text>
                </View>
              ) : (
                notificationsList.map((n: any) => {
                  const isUnread = !n.is_read;
                  return (
                    <TouchableOpacity
                      key={n.id}
                      onPress={async () => {
                        if (isUnread && activeRoom) {
                          try {
                            await apiFetch(`/api/rooms/${activeRoom.id}/notifications/${n.id}/read`, { method: 'POST' });
                            setNotificationsList((prev) => prev.map((item) => (item.id === n.id ? { ...item, is_read: 1 } : item)));
                            setUnreadNotifCount((c) => Math.max(0, c - 1));
                          } catch {}
                        }
                      }}
                      style={[
                        styles.card,
                        {
                          backgroundColor: isUnread ? (themeMode === 'dark' ? '#0F2A1D' : '#F0FDF4') : colors.card,
                          borderColor: isUnread ? '#86EFAC' : colors.border,
                          padding: 14,
                          gap: 4,
                        },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.text, flex: 1 }}>
                          {lang === 'bn' ? n.title_bn : n.title_en}
                        </Text>
                        {isUnread && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#0A7B3E' }} />}
                      </View>
                      <Text style={{ fontSize: 12.5, color: colors.textMuted, lineHeight: 18 }}>
                        {lang === 'bn' ? n.message_bn : n.message_en}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Logged-in User Personal Profile & Settings Modal */}
        <Modal visible={profileModalOpen} animationType="slide" onRequestClose={() => setProfileModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setProfileModalOpen(false)}
                style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="arrow-back" size={18} color={colors.text} />
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, marginLeft: 10 }]}>
                {lang === 'bn' ? 'ব্যক্তিগত প্রোফাইল ও সেটিংস' : 'My Profile & Settings'}
              </Text>
            </View>

            <ScrollView contentContainerStyle={styles.scrollPad}>
              <View style={{ alignItems: 'center', marginBottom: 18 }}>
                <TouchableOpacity onPress={handlePickProfilePhoto} activeOpacity={0.8} style={{ position: 'relative' }}>
                  {editProfilePic ? (
                    <Image source={{ uri: editProfilePic }} style={{ width: 88, height: 88, borderRadius: 44, borderWidth: 2, borderColor: '#06203B' }} />
                  ) : (
                    <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: '#06203B', alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontSize: 32, fontWeight: '800', color: '#FFFFFF' }}>
                        {(editProfileName || user?.name || 'U').slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={{ position: 'absolute', bottom: 0, right: 0, width: 28, height: 28, borderRadius: 14, backgroundColor: '#0A7B3E', borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="camera" size={14} color="#FFFFFF" />
                  </View>
                </TouchableOpacity>
                <Text style={{ fontWeight: '800', fontSize: 16.5, color: colors.text, marginTop: 10 }}>
                  {editProfileName || user?.name}
                </Text>
                <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, marginTop: 6 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0A7B3E' }}>
                    {lang === 'bn' ? `বর্তমান রোল: ${activeRole}` : `Current Role: ${activeRole}`}
                  </Text>
                </View>
              </View>

              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 16, gap: 10 }]}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted }}>
                  {lang === 'bn' ? 'আপনার নাম' : 'Display Name'}
                </Text>
                <TextInput
                  value={editProfileName}
                  onChangeText={setEditProfileName}
                  placeholder={lang === 'bn' ? 'আপনার নাম লিখুন' : 'Your Name'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                />

                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted }}>
                  {lang === 'bn' ? 'প্রোফাইল ছবি' : 'Profile Photo'}
                </Text>
                <TouchableOpacity
                  onPress={handlePickProfilePhoto}
                  style={[styles.modalBtn, { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12 }]}
                >
                  <Ionicons name="image-outline" size={18} color="#0A7B3E" />
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                    {lang === 'bn' ? 'ফোন থেকে ছবি পরিবর্তন করুন' : 'Choose Photo from Phone'}
                  </Text>
                </TouchableOpacity>

                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted }}>
                  {lang === 'bn' ? 'পছন্দের ভাষা ও থিম' : 'Language & Theme'}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setLang((l) => (l === 'bn' ? 'en' : 'bn'))}
                    style={[styles.modalBtn, { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }]}
                  >
                    <Ionicons name="globe-outline" size={15} color={colors.text} />
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12.5 }}>
                      {lang === 'bn' ? 'ভাষা: বাংলা' : 'Language: English'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={toggleThemeMode}
                    style={[styles.modalBtn, { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }]}
                  >
                    <Ionicons name={themeMode === 'dark' ? 'moon' : 'sunny-outline'} size={15} color={colors.text} />
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12.5 }}>
                      {themeMode === 'dark' ? (lang === 'bn' ? 'ডার্ক থিম' : 'Dark') : (lang === 'bn' ? 'হালকা থিম' : 'Light')}
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  onPress={handleSaveProfile}
                  disabled={savingProfile}
                  style={[styles.primaryFullBtn, { backgroundColor: '#0A7B3E', marginTop: 4 }]}
                >
                  {savingProfile ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryFullBtnText}>
                      {lang === 'bn' ? 'প্রোফাইল সংরক্ষণ করুন' : 'Save Profile'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>

              <View style={{ gap: 10, marginTop: 14 }}>
                {activeRole === 'OWNER' && activeRoom?.join_code && (
                  <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 16, gap: 10 }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="key-outline" size={16} color={colors.text} />
                        <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                          {lang === 'bn' ? 'রুম আইডি (Join Code)' : 'Room ID (Join Code)'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => setShowRoomCode((v) => !v)}
                        style={{ backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 }}
                      >
                        <Text style={{ color: colors.text, fontSize: 11.5, fontWeight: '700' }}>
                          {showRoomCode
                            ? lang === 'bn' ? 'লুকান' : 'Hide'
                            : lang === 'bn' ? 'দেখুন' : 'Show'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: colors.bg,
                        borderWidth: 1,
                        borderColor: colors.border,
                        borderRadius: 12,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                      }}
                    >
                      <Text style={{ fontSize: 17, fontWeight: '800', letterSpacing: 2, color: '#0A7B3E' }}>
                        {showRoomCode ? activeRoom.join_code : '••••••••'}
                      </Text>
                      <TouchableOpacity
                        onPress={async () => {
                          await Clipboard.setStringAsync(String(activeRoom.join_code));
                          setCopiedRoomCode(true);
                          setTimeout(() => setCopiedRoomCode(false), 2000);
                        }}
                        style={{ backgroundColor: '#06203B', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9 }}
                      >
                        <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>
                          {copiedRoomCode
                            ? lang === 'bn' ? '✓ কপি হয়েছে' : '✓ Copied'
                            : lang === 'bn' ? 'কপি' : 'Copy'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      disabled={regeneratingCode}
                      onPress={() => {
                        showAlert(
                          lang === 'bn' ? 'রুম আইডি পরিবর্তন করবেন?' : 'Regenerate Room ID?',
                          lang === 'bn'
                            ? 'নতুন কোড তৈরি করলে পূর্বের রুম আইডি তাৎক্ষণিকভাবে বাতিল হয়ে যাবে এবং কেউ পুরোনো কোড দিয়ে জয়েন করতে পারবে না।'
                            : 'Generating a new Room ID will invalidate the old code immediately. Are you sure?',
                          [
                            { text: lang === 'bn' ? 'বাতিল' : 'Cancel', style: 'cancel' },
                            {
                              text: lang === 'bn' ? 'নতুন কোড তৈরি করুন' : 'Regenerate',
                              style: 'destructive',
                              onPress: async () => {
                                setRegeneratingCode(true);
                                try {
                                  const res = await apiFetch<{ newJoinCode: string }>(
                                    `/api/rooms/${activeRoom.id}/regenerate-code`,
                                    { method: 'POST' }
                                  );
                                  setActiveRoom((prev: any) =>
                                    prev ? { ...prev, join_code: res.newJoinCode } : prev
                                  );
                                  setShowRoomCode(true);
                                  showAlert(
                                    lang === 'bn' ? 'সফল' : 'Success',
                                    lang === 'bn'
                                      ? 'নতুন রুম আইডি তৈরি হয়েছে এবং পুরোনো কোড বাতিল করা হয়েছে।'
                                      : 'New Room ID generated and old code revoked.',
                                    'success'
                                  );
                                } catch (err: any) {
                                  showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
                                } finally {
                                  setRegeneratingCode(false);
                                }
                              },
                            },
                          ],
                          'warning'
                        );
                      }}
                      style={{
                        paddingVertical: 10,
                        borderRadius: 10,
                        backgroundColor: '#FEE2E2',
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                      }}
                    >
                      <Ionicons name="refresh" size={14} color="#DC2626" />
                      <Text style={{ color: '#DC2626', fontWeight: '800', fontSize: 12.5 }}>
                        {regeneratingCode
                          ? lang === 'bn' ? 'তৈরি হচ্ছে...' : 'Regenerating...'
                          : lang === 'bn' ? 'রুম আইডি পুনর্নবীকরণ (Regenerate)' : 'Regenerate Room ID'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {activeRole === 'OWNER' && (
                  <TouchableOpacity
                    onPress={() => {
                      setProfileModalOpen(false);
                      setTimeout(() => openTeamAccessModal(), 150);
                    }}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }]}
                  >
                    <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="shield-checkmark-outline" size={18} color="#06203B" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                        {lang === 'bn' ? 'ম্যানেজার/স্টাফ ইনভাইট ও পিন রিসেট' : 'Member Invites & PIN Reset'}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 2 }}>
                        {lang === 'bn' ? 'এক-ব্যবহারযোগ্য কোড তৈরি ও ডিভাইস নিয়ন্ত্রণ' : 'Create single-use codes & manage devices'}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
                  </TouchableOpacity>
                )}

                {activeRole === 'OWNER' && (
                  <TouchableOpacity
                    onPress={() => {
                      setProfileModalOpen(false);
                      setTimeout(() => openClubSettings(), 150);
                    }}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }]}
                  >
                    <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="color-palette-outline" size={18} color="#0A7B3E" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                        {lang === 'bn' ? 'ক্লাব ব্র্যান্ডিং, লোগো ও ঠিকানা' : 'Club Branding, Logo & Address'}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 2 }}>
                        {lang === 'bn' ? 'লোগো, ক্লাবের নাম, ফোন ও ইমেইল পরিবর্তন করুন' : 'Edit logo, club name, phone & email'}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  onPress={async () => {
                    try {
                      await Share.share({
                        message:
                          lang === 'bn'
                            ? `${activeRoom?.name || 'লিলি কমিউনিটি সেন্টার'} — বুকিং ও হিসাব ব্যবস্থাপনা অ্যাপ`
                            : `${activeRoom?.name || 'Lily Community Center'} — Booking & Management App`,
                      });
                    } catch { }
                  }}
                  style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }]}
                >
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="share-social-outline" size={18} color={colors.text} />
                  </View>
                  <Text style={{ flex: 1, fontWeight: '800', color: colors.text, fontSize: 14 }}>
                    {lang === 'bn' ? 'অ্যাপটি শেয়ার করুন' : 'Share App'}
                  </Text>
                  <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={onCheckUpdates}
                  style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }]}
                >
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="cloud-download-outline" size={18} color="#0A7B3E" />
                  </View>
                  <Text style={{ flex: 1, fontWeight: '800', color: colors.text, fontSize: 14 }}>
                    {lang === 'bn' ? 'অ্যাপ আপডেট চেক করুন' : 'Check for App Updates'}
                  </Text>
                  <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleLogout}
                  style={{ backgroundColor: '#FEE2E2', borderRadius: 14, paddingVertical: 14, marginTop: 4 }}
                >
                  <Text style={{ fontWeight: '800', color: '#DC2626', textAlign: 'center', fontSize: 14 }}>
                    {lang === 'bn' ? 'এই ডিভাইস থেকে লগআউট' : 'Sign Out (This Device)'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleLogoutAll}
                  style={{ backgroundColor: colors.card, borderColor: '#DC2626', borderWidth: 1, borderRadius: 14, paddingVertical: 14 }}
                >
                  <Text style={{ fontWeight: '800', color: '#DC2626', textAlign: 'center', fontSize: 14 }}>
                    {lang === 'bn' ? 'সব ডিভাইস থেকে লগআউট করুন' : 'Sign Out From All Devices'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Calendar Direct Month Picker Modal */}
        <Modal visible={calMonthPickerOpen} transparent animationType="fade" onRequestClose={() => setCalMonthPickerOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.secHeading, { color: colors.text }]}>
                {lang === 'bn' ? 'মাস নির্বাচন করুন' : 'Select Month'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(lang === 'bn' ? EN_MONTHS_BN : EN_MONTHS).map((mName, idx) => {
                  const mStr = String(idx + 1).padStart(2, '0');
                  const curM = calMonthYM.split('-')[1];
                  const active = curM === mStr;
                  return (
                    <TouchableOpacity
                      key={mStr}
                      onPress={() => {
                        const y = calMonthYM.split('-')[0];
                        setCalMonthYM(`${y}-${mStr}`);
                        setCalMonthPickerOpen(false);
                      }}
                      style={[
                        styles.filterChip,
                        {
                          width: '31%',
                          alignItems: 'center',
                          backgroundColor: active ? colors.primary : colors.bg,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '800', fontSize: 12 }}>
                        {mName}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity onPress={() => setCalMonthPickerOpen(false)} style={[styles.modalBtn, { backgroundColor: colors.cardAlt, marginTop: 6 }]}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বন্ধ করুন' : 'Close'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Calendar Direct Year Picker Modal */}
        <Modal visible={calYearPickerOpen} transparent animationType="fade" onRequestClose={() => setCalYearPickerOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.secHeading, { color: colors.text }]}>
                {lang === 'bn' ? 'বছর নির্বাচন করুন' : 'Select Year'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {Array.from({ length: 12 }, (_, i) => 2023 + i).map((yr) => {
                  const curY = Number(calMonthYM.split('-')[0]);
                  const active = curY === yr;
                  return (
                    <TouchableOpacity
                      key={yr}
                      onPress={() => {
                        const m = calMonthYM.split('-')[1];
                        setCalMonthYM(`${yr}-${m}`);
                        setCalYearPickerOpen(false);
                      }}
                      style={[
                        styles.filterChip,
                        {
                          width: '31%',
                          alignItems: 'center',
                          backgroundColor: active ? colors.gold : colors.bg,
                          borderColor: active ? colors.gold : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? '#fff' : colors.text, fontWeight: '800', fontSize: 13 }}>
                        {lang === 'bn' ? toBanglaDigits(yr) : yr}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity onPress={() => setCalYearPickerOpen(false)} style={[styles.modalBtn, { backgroundColor: colors.cardAlt, marginTop: 6 }]}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বন্ধ করুন' : 'Close'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Home All Costs / Expenses Detail Modal (Date / Month / Year / Custom) */}
        <Modal visible={costModalOpen} animationType="slide" onRequestClose={() => setCostModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setCostModalOpen(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]}>
                {lang === 'bn' ? 'সকল খরচের বিবরণ' : 'All Expenses'}
              </Text>
              <TouchableOpacity
                onPress={() => setAddExpenseOpen(true)}
                style={[styles.retryPill, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 11 }}>
                  + {lang === 'bn' ? 'খরচ যোগ' : 'Add'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ padding: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TouchableOpacity
                  onPress={() => setDatePickerTarget('FROM')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শুরুর তারিখ' : 'From Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customFrom
                        ? (() => {
                            const [y, m, d] = customFrom.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>

                <Text style={{ color: colors.textMuted, fontWeight: '800' }}>→</Text>

                <TouchableOpacity
                  onPress={() => setDatePickerTarget('TO')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শেষ তারিখ' : 'To Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customTo
                        ? (() => {
                            const [y, m, d] = customTo.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>

              <View style={[styles.card, { backgroundColor: colors.crimsonSoft, borderColor: colors.crimson, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                <Text style={{ fontWeight: '800', color: colors.crimson, fontSize: 14 }}>
                  {lang === 'bn' ? 'মোট খরচ:' : 'Total Cost:'}
                </Text>
                <Text style={{ fontWeight: '800', color: colors.crimson, fontSize: 18 }}>
                  {formatCurrency(periodReport?.expenses ?? 0, lang)}
                </Text>
              </View>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 8 }}>
              {loadingPeriod && periodExpenses.length === 0 ? (
                <View style={{ alignItems: 'center', marginTop: 28, gap: 8 }}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 13 }}>
                    {lang === 'bn' ? 'খরচের ডাটা লোড হচ্ছে...' : 'Loading expenses...'}
                  </Text>
                </View>
              ) : periodExpenses.length === 0 ? (
                <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 24 }}>
                  {lang === 'bn' ? 'এই সময়ে কোনো খরচ রেকর্ড নেই।' : 'No expenses recorded for this period.'}
                </Text>
              ) : (
                periodExpenses.map((ex) => (
                  <View key={ex.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                        {ex.category === 'ELECTRICITY' ? '⚡ বিদ্যুৎ বিল (Electricity)' : ex.category}
                      </Text>
                      <Text style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 2 }}>
                        📅 {formatDualDateFromYMD(ex.expense_date, lang)}
                      </Text>
                      {ex.note ? (
                        <Text style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 2 }}>📝 {ex.note}</Text>
                      ) : null}
                    </View>
                    <Text style={{ fontWeight: '800', color: '#DC2626', fontSize: 15 }}>
                      {formatCurrency(ex.amount, lang)}
                    </Text>
                  </View>
                ))
              )}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Home Income Breakdown Modal (Who Paid, Where From, Selected by Month/Day Calendar) */}
        <Modal visible={incomeModalOpen} animationType="slide" onRequestClose={() => setIncomeModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setIncomeModalOpen(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]}>
                {lang === 'bn' ? 'আয়ের বিস্তারিত (Income)' : 'Income Breakdown'}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  const todayYMD = dashboard?.todayYMD || new Date().toISOString().slice(0, 10);
                  const y = parseInt(todayYMD.slice(0, 4), 10);
                  const m = parseInt(todayYMD.slice(5, 7), 10);
                  const lastDay = new Date(y, m, 0).getDate();
                  const ym = todayYMD.slice(0, 7);
                  setCustomFrom(`${ym}-01`);
                  setCustomTo(`${ym}-${String(lastDay).padStart(2, '0')}`);
                }}
                style={[styles.retryPill, { backgroundColor: colors.primarySoft }]}
              >
                <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 11 }}>
                  {lang === 'bn' ? 'চলতি মাস' : 'This Month'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ padding: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TouchableOpacity
                  onPress={() => setDatePickerTarget('FROM')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শুরুর তারিখ' : 'From Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customFrom
                        ? (() => {
                            const [y, m, d] = customFrom.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>

                <Text style={{ color: colors.textMuted, fontWeight: '800' }}>→</Text>

                <TouchableOpacity
                  onPress={() => setDatePickerTarget('TO')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শেষ তারিখ' : 'To Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customTo
                        ? (() => {
                            const [y, m, d] = customTo.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>

              <View style={[styles.card, { backgroundColor: colors.primarySoft, borderColor: colors.primary, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                <Text style={{ fontWeight: '800', color: colors.primary, fontSize: 14 }}>
                  {lang === 'bn' ? 'মোট সংগৃহীত আয়:' : 'Total Collected Income:'}
                </Text>
                <Text style={{ fontWeight: '800', color: colors.primary, fontSize: 18 }}>
                  {formatCurrency(periodPaymentsTotal, lang)}
                </Text>
              </View>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 10 }}>
              {loadingPeriod && periodPayments.length === 0 ? (
                <View style={{ alignItems: 'center', marginTop: 28, gap: 8 }}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 13 }}>
                    {lang === 'bn' ? 'আয়ের ডাটা লোড হচ্ছে...' : 'Loading income records...'}
                  </Text>
                </View>
              ) : periodPayments.length === 0 ? (
                <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 24 }}>
                  {lang === 'bn' ? 'এই সময়ে কোনো পেমেন্ট পাওয়া যায়নি।' : 'No payments received in this period.'}
                </Text>
              ) : (
                periodPayments.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() => {
                      setIncomeModalOpen(false);
                      setDetailBookingId(p.booking_id);
                    }}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 4 }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 15, flex: 1 }}>
                        {p.customer_name}
                      </Text>
                      <Text
                        style={{
                          fontWeight: '800',
                          fontSize: 15,
                          color: p.amount < 0 ? '#DC2626' : colors.primary,
                        }}
                      >
                        {p.amount >= 0 ? '+' : ''}
                        {formatCurrency(p.amount, lang)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>
                      📞 {p.customer_phone}
                      {p.customer_address ? ` • 📍 ${p.customer_address}` : ''}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      🏛️ {p.hall_name} ({p.slot}) • #{p.booking_number}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
                      🎉 {lang === 'bn' ? 'অনুষ্ঠান:' : 'Event:'} {formatDualDateFromYMD(p.event_date, lang)}
                    </Text>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 5, marginTop: 3 }}>
                      <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '700' }}>
                        💳 {p.payment_type} ({p.method}) • #{p.receipt_number}
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '700' }}>
                        📅 {formatDualDateFromYMD(p.payment_date, lang)}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Home Revenue Breakdown Modal (Who Contributes + Paid + Dues for Selected Dates) */}
        <Modal visible={revenueModalOpen} animationType="slide" onRequestClose={() => setRevenueModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setRevenueModalOpen(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]}>
                {lang === 'bn' ? 'মোট রাজস্বের বিস্তারিত' : 'Revenue Breakdown'}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  const todayYMD = dashboard?.todayYMD || new Date().toISOString().slice(0, 10);
                  const y = parseInt(todayYMD.slice(0, 4), 10);
                  const m = parseInt(todayYMD.slice(5, 7), 10);
                  const lastDay = new Date(y, m, 0).getDate();
                  const ym = todayYMD.slice(0, 7);
                  setCustomFrom(`${ym}-01`);
                  setCustomTo(`${ym}-${String(lastDay).padStart(2, '0')}`);
                }}
                style={[styles.retryPill, { backgroundColor: colors.primarySoft }]}
              >
                <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 11 }}>
                  {lang === 'bn' ? 'চলতি মাস' : 'This Month'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ padding: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TouchableOpacity
                  onPress={() => setDatePickerTarget('FROM')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শুরুর তারিখ' : 'From Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customFrom
                        ? (() => {
                            const [y, m, d] = customFrom.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>

                <Text style={{ color: colors.textMuted, fontWeight: '800' }}>→</Text>

                <TouchableOpacity
                  onPress={() => setDatePickerTarget('TO')}
                  style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 9.5, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'শেষ তারিখ' : 'To Date'}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text }} numberOfLines={1}>
                      {customTo
                        ? (() => {
                            const [y, m, d] = customTo.split('-').map(Number);
                            return lang === 'bn'
                              ? `${toBanglaDigits(d)} ${EN_MONTHS_BN[m - 1]} ${toBanglaDigits(y)}`
                              : `${d} ${EN_MONTHS[m - 1].slice(0, 3)} ${y}`;
                          })()
                        : 'Select'}
                    </Text>
                  </View>
                  <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>

              <View style={[styles.card, { backgroundColor: colors.goldSoft, borderColor: colors.gold, gap: 4 }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontWeight: '800', color: colors.gold, fontSize: 14 }}>
                    {lang === 'bn' ? 'মোট রাজস্ব (Total Revenue):' : 'Total Revenue:'}
                  </Text>
                  <Text style={{ fontWeight: '800', color: colors.gold, fontSize: 18 }}>
                    {formatCurrency(periodReport?.revenue ?? 0, lang)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                    {lang === 'bn' ? 'সংগৃহীত:' : 'Collected:'} {formatCurrency(periodReport?.collected ?? 0, lang)}
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#DC2626' }}>
                    {lang === 'bn' ? 'মোট বকেয়া:' : 'Total Dues:'} {formatCurrency(periodReport?.due ?? 0, lang)}
                  </Text>
                </View>
              </View>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 10 }}>
              {loadingPeriod && periodBookings.length === 0 ? (
                <View style={{ alignItems: 'center', marginTop: 28, gap: 8 }}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={{ color: colors.textMuted, fontWeight: '700', fontSize: 13 }}>
                    {lang === 'bn' ? 'রাজস্বের ডাটা লোড হচ্ছে...' : 'Loading revenue records...'}
                  </Text>
                </View>
              ) : periodBookings.length === 0 ? (
                <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 24 }}>
                  {lang === 'bn' ? 'এই সময়ে কোনো রাজস্ব বুকিং নেই।' : 'No revenue bookings in this period.'}
                </Text>
              ) : (
                periodBookings.map((b) => (
                  <TouchableOpacity
                    key={b.id}
                    onPress={() => {
                      setRevenueModalOpen(false);
                      setDetailBookingId(b.id);
                    }}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 4 }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 15, flex: 1 }}>
                        {b.customer_name}
                      </Text>
                      <Text style={{ fontWeight: '800', color: colors.gold, fontSize: 15 }}>
                        {formatCurrency(b.total_amount, lang)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>
                      📞 {b.customer_phone} • #{b.booking_number}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      🏛️ {b.hall_name} ({b.slot}) • 📅 {formatDualDateFromYMD(b.event_date, lang)}
                    </Text>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 5, marginTop: 3 }}>
                      <Text style={{ fontSize: 11.5, color: colors.primary, fontWeight: '700' }}>
                        {lang === 'bn' ? 'জমা:' : 'Paid:'} {formatCurrency(b.paid_amount ?? b.advance_amount ?? 0, lang)}
                      </Text>
                      <Text style={{ fontSize: 12, color: Number(b.due_amount) > 0 ? '#DC2626' : colors.primary, fontWeight: '800' }}>
                        {lang === 'bn' ? 'বকেয়া:' : 'Due:'} {formatCurrency(b.due_amount ?? 0, lang)}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Outstanding Dues List Modal (Who owes money + details) */}
        <Modal visible={duesModalOpen} animationType="slide" onRequestClose={() => setDuesModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setDuesModalOpen(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]}>
                {lang === 'bn' ? 'বকেয়া টাকার তালিকা (Dues)' : 'Outstanding Dues List'}
              </Text>
              <View style={{ width: 48 }} />
            </View>

            <View style={{ padding: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.crimsonSoft, borderColor: colors.crimson, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                <Text style={{ fontWeight: '800', color: colors.crimson, fontSize: 14 }}>
                  {lang === 'bn' ? 'সর্বমোট পাওনা / বকেয়া:' : 'Total Receivable Dues:'}
                </Text>
                <Text style={{ fontWeight: '800', color: colors.crimson, fontSize: 18 }}>
                  {formatCurrency(dashboard?.summaryCards?.totalDueAmount ?? 0, lang)}
                </Text>
              </View>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 30, gap: 10 }}>
              {allDuesList.length === 0 ? (
                <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 24 }}>
                  {lang === 'bn' ? 'কোনো বকেয়া টাকা নেই!' : 'No outstanding dues!'}
                </Text>
              ) : (
                allDuesList.map((d) => (
                  <TouchableOpacity
                    key={d.booking_id}
                    onPress={() => {
                      setDuesModalOpen(false);
                      setDetailBookingId(d.booking_id);
                    }}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 4 }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 15, flex: 1 }}>
                        {d.customer_name}
                      </Text>
                      <TouchableOpacity
                        onPress={() => Linking.openURL(`tel:${d.customer_phone}`)}
                        style={[styles.hdrBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
                      >
                        <Ionicons name="call" size={14} color={colors.primary} />
                      </TouchableOpacity>
                    </View>
                    <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>
                      📞 {d.customer_phone} • #{d.booking_number}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      🏛️ {d.hall_name} ({d.slot}) • 📅 {formatDualDateFromYMD(d.event_date, lang)}
                    </Text>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6, marginTop: 4 }}>
                      <Text style={{ fontSize: 11.5, color: colors.textMuted, fontWeight: '700' }}>
                        {lang === 'bn' ? 'মোট:' : 'Total:'} {formatCurrency(d.total_amount, lang)} | {lang === 'bn' ? 'জমা:' : 'Paid:'} {formatCurrency(d.paid_amount, lang)}
                      </Text>
                      <Text style={{ fontSize: 13, color: '#DC2626', fontWeight: '800' }}>
                        {lang === 'bn' ? 'পাবো:' : 'Due:'} {formatCurrency(d.due_amount, lang)}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Owner-Only Member Invites, PIN Reset & Devices Modal */}
        <Modal visible={teamAccessModalOpen && activeRole === 'OWNER'} animationType="slide" onRequestClose={() => setTeamAccessModalOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => {
                  setGeneratedInviteCode(null);
                  setTeamAccessModalOpen(false);
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.headerTitle, { color: colors.text, flex: 1, textAlign: 'center' }]}>
                {lang === 'bn' ? 'টিম ইনভাইট ও ডিভাইস' : 'Invites & Devices'}
              </Text>
              <View style={{ width: 48 }} />
            </View>

            <ScrollView contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 36 }}>
              {/* Create Single-Use Invite */}
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 8 }]}>
                <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                  ➕ {lang === 'bn' ? 'নতুন ম্যানেজার বা স্টাফ ইনভাইট' : 'Add Manager or Staff (Single-Use Code)'}
                </Text>
                <TextInput
                  value={newInviteName}
                  onChangeText={setNewInviteName}
                  placeholder={lang === 'bn' ? 'সদস্যের নাম লিখুন' : 'Member Name'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { borderColor: colors.border, color: colors.text }]}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['MANAGER', 'STAFF'] as const).map((r) => (
                    <TouchableOpacity
                      key={r}
                      onPress={() => setNewInviteRole(r)}
                      style={[
                        styles.modalBtn,
                        {
                          backgroundColor: newInviteRole === r ? colors.primary : colors.bg,
                          borderWidth: 1,
                          borderColor: newInviteRole === r ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: newInviteRole === r ? '#fff' : colors.text, fontWeight: '800', fontSize: 12 }}>
                        {r === 'MANAGER' ? (lang === 'bn' ? 'ম্যানেজার (Manager)' : 'Manager') : (lang === 'bn' ? 'স্টাফ (Staff)' : 'Staff')}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity
                  onPress={handleCreateInvite}
                  disabled={creatingInvite}
                  style={[styles.primaryFullBtn, { backgroundColor: colors.primary, opacity: creatingInvite ? 0.7 : 1 }]}
                >
                  {creatingInvite ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={styles.primaryFullBtnText}>
                      {lang === 'bn' ? 'এক-ব্যবহারযোগ্য কোড তৈরি করুন (২৪ ঘণ্টা)' : 'Generate Single-Use Code (24h)'}
                    </Text>
                  )}
                </TouchableOpacity>

                {generatedInviteCode && (
                  <View style={{ backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.crimson }}>
                      ⚠️ {lang === 'bn' ? 'এই কোডটি শুধুমাত্র একবারই দেখানো হবে! এখনই কপি করে নিন:' : 'Shown ONCE only! Copy and share securely now:'}
                    </Text>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontSize: 18, fontWeight: '800', letterSpacing: 2, color: colors.primary }}>
                        {generatedInviteCode}
                      </Text>
                      <TouchableOpacity
                        onPress={async () => {
                          await Clipboard.setStringAsync(generatedInviteCode);
                          setCopiedInviteCode(true);
                          setTimeout(() => setCopiedInviteCode(false), 2000);
                        }}
                        style={[styles.retryPill, { backgroundColor: colors.primary }]}
                      >
                        <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '800' }}>
                          {copiedInviteCode ? (lang === 'bn' ? '✓ কপি হয়েছে' : '✓ Copied') : (lang === 'bn' ? 'কপি' : 'Copy')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </View>

              {/* Devices List */}
              <Text style={[styles.secHeading, { color: colors.text }]}>
                📱 {lang === 'bn' ? 'সদস্যদের ডিভাইস' : 'Member Devices'} ({devicesList.length})
              </Text>
              {devicesList.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                  {lang === 'bn' ? 'কোনো সদস্যের ডিভাইস নিবন্ধিত নেই।' : 'No member devices registered yet.'}
                </Text>
              ) : (
                devicesList.map((d) => (
                  <View key={d.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, gap: 6 }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ fontWeight: '800', color: colors.text, fontSize: 14 }}>
                        {d.user_name} ({d.user_role})
                      </Text>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: d.status === 'REVOKED' ? colors.crimson : colors.primary }}>
                        {d.status}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>{d.device_name}</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        onPress={async () => {
                          const next = d.status === 'REVOKED' ? 'APPROVED' : 'REVOKED';
                          await apiFetch(`/api/rooms/${activeRoom.id}/devices/${d.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: next }),
                          });
                          const devRes = await apiFetch<{ devices: any[] }>(`/api/rooms/${activeRoom.id}/devices`);
                          setDevicesList(devRes.devices || []);
                        }}
                        style={[
                          styles.retryPill,
                          { backgroundColor: d.status === 'REVOKED' ? colors.primary : colors.crimson },
                        ]}
                      >
                        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                          {d.status === 'REVOKED'
                            ? lang === 'bn' ? 'পুনরায় অনুমোদন' : 'Approve'
                            : lang === 'bn' ? 'ডিভাইস বাতিল' : 'Revoke'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={async () => {
                          try {
                            const res = await apiFetch<{ inviteCode: string }>(
                              `/api/rooms/${activeRoom.id}/members/${d.user_id}/reset-pin`,
                              { method: 'POST' }
                            );
                            setGeneratedInviteCode(res.inviteCode);
                            showAlert(
                              lang === 'bn' ? 'পিন রিসেট সফল' : 'PIN Reset',
                              lang === 'bn' ? 'নতুন ইনভাইট কোড উপরে দেখানো হয়েছে এবং পুরোনো সব সেশন বাতিল হয়েছে।' : 'New single-use code shown above and all old sessions revoked.',
                              'success'
                            );
                          } catch (err: any) {
                            showAlert(lang === 'bn' ? 'ত্রুটি' : 'Error', err.message, 'error');
                          }
                        }}
                        style={[styles.retryPill, { backgroundColor: colors.gold }]}
                      >
                        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                          {lang === 'bn' ? 'পিন রিসেট' : 'Reset PIN'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}

              {/* Invites History */}
              <Text style={[styles.secHeading, { color: colors.text }]}>
                ✉️ {lang === 'bn' ? 'ইনভাইট তালিকা' : 'Invites'} ({invitesList.length})
              </Text>
              {invitesList.map((inv) => {
                const statusTxt = inv.used_at ? 'USED' : inv.revoked_at ? 'REVOKED' : inv.expires_at < Date.now() ? 'EXPIRED' : 'ACTIVE';
                return (
                  <View key={inv.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
                    <View>
                      <Text style={{ fontWeight: '800', color: colors.text }}>{inv.member_name} ({inv.role})</Text>
                      <Text style={{ fontSize: 11, color: colors.textMuted }}>{statusTxt}</Text>
                    </View>
                    {statusTxt === 'ACTIVE' && (
                      <TouchableOpacity
                        onPress={async () => {
                          await apiFetch(`/api/rooms/${activeRoom.id}/invites/${inv.id}`, { method: 'DELETE' });
                          const invRes = await apiFetch<{ invites: any[] }>(`/api/rooms/${activeRoom.id}/invites`);
                          setInvitesList(invRes.invites || []);
                        }}
                        style={[styles.retryPill, { backgroundColor: colors.crimson }]}
                      >
                        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                          {lang === 'bn' ? 'বাতিল' : 'Revoke'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </SafeScreen>
        </Modal>

        {/* Owner-Only Club Branding, Storage Image Picker & Logo Size Control Modal */}
        <Modal visible={clubSettingsOpen && activeRole === 'OWNER'} transparent animationType="slide" onRequestClose={() => setClubSettingsOpen(false)}>
          <View style={styles.modalBackdrop}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
              <View style={[styles.modalBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={[styles.secHeading, { color: colors.text }]}>
                  {lang === 'bn' ? 'ক্লাব ব্র্যান্ডিং ও লোগো সেটিংস (শুধুমাত্র Owner)' : 'Club Branding & Logo (Owner Only)'}
                </Text>

                {/* Live Logo Preview + Storage Image Picker + Size Control */}
                <View style={{ alignItems: 'center', padding: 12, borderRadius: 14, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, gap: 8 }}>
                  <Image
                    source={editClubLogo ? { uri: editClubLogo } : require('./assets/logo.png')}
                    style={{
                      width: Math.round(72 * editClubLogoScale),
                      height: Math.round(72 * editClubLogoScale),
                    }}
                    resizeMode="contain"
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      onPress={pickLogoFromStorage}
                      style={[styles.retryPill, { backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 8, paddingHorizontal: 12 }]}
                    >
                      <Ionicons name="image-outline" size={15} color="#fff" />
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>
                        {lang === 'bn' ? 'গ্যালারি থেকে ছবি নিন' : 'Pick Image from Storage'}
                      </Text>
                    </TouchableOpacity>
                    {editClubLogo ? (
                      <TouchableOpacity
                        onPress={() => setEditClubLogo('')}
                        style={[styles.retryPill, { backgroundColor: colors.crimsonSoft, borderWidth: 1, borderColor: colors.crimson, justifyContent: 'center' }]}
                      >
                        <Text style={{ color: colors.crimson, fontWeight: '700', fontSize: 11 }}>
                          {lang === 'bn' ? 'ডিফল্ট' : 'Reset'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  {/* Logo Size Control (- / +) */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted }}>
                      {lang === 'bn' ? 'লোগোর সাইজ:' : 'Logo Size:'}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setEditClubLogoScale((s) => Math.max(0.6, Number((s - 0.1).toFixed(2))))}
                      style={[styles.hdrBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                    >
                      <Text style={{ fontWeight: '800', fontSize: 15, color: colors.text }}>−</Text>
                    </TouchableOpacity>
                    <Text style={{ fontWeight: '800', fontSize: 13, color: colors.primary, minWidth: 42, textAlign: 'center' }}>
                      {Math.round(editClubLogoScale * 100)}%
                    </Text>
                    <TouchableOpacity
                      onPress={() => setEditClubLogoScale((s) => Math.min(1.6, Number((s + 0.1).toFixed(2))))}
                      style={[styles.hdrBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
                    >
                      <Text style={{ fontWeight: '800', fontSize: 15, color: colors.text }}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <TextInput
                  value={editClubName}
                  onChangeText={setEditClubName}
                  placeholder={lang === 'bn' ? 'ক্লাবের নাম' : 'Club Name'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { borderColor: colors.border, color: colors.text }]}
                />
                <TextInput
                  value={editClubAddress}
                  onChangeText={setEditClubAddress}
                  placeholder={lang === 'bn' ? 'ঠিকানা / লোকেশন' : 'Address / Location'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { borderColor: colors.border, color: colors.text }]}
                />
                <TextInput
                  value={editClubPhone}
                  onChangeText={setEditClubPhone}
                  placeholder={lang === 'bn' ? 'ফোন নম্বর (একাধিক হলে কমা দিন)' : 'Phones (comma separated)'}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.inputBox, { borderColor: colors.border, color: colors.text }]}
                />
                <TextInput
                  value={editClubEmail}
                  onChangeText={setEditClubEmail}
                  placeholder={lang === 'bn' ? 'ইমেইল ঠিকানা' : 'Email Address'}
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  style={[styles.inputBox, { borderColor: colors.border, color: colors.text }]}
                />
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textMuted, marginTop: 4 }}>
                  {lang === 'bn' ? 'থিমের মূল রঙ পছন্দ করুন:' : 'Select Theme Accent Color:'}
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                  {['#0E8A44', '#C62828', '#8C5E2A', '#582C4D', '#1D4ED8', '#0F766E'].map((hex) => (
                    <TouchableOpacity
                      key={hex}
                      onPress={() => setEditClubColor(hex)}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        backgroundColor: hex,
                        borderWidth: editClubColor === hex ? 3 : 1,
                        borderColor: editClubColor === hex ? colors.text : colors.border,
                      }}
                    />
                  ))}
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <TouchableOpacity onPress={() => setClubSettingsOpen(false)} disabled={savingBranding} style={[styles.modalBtn, { backgroundColor: colors.cardAlt }]}>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>{lang === 'bn' ? 'বাতিল' : 'Cancel'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={handleSaveClubSettings} disabled={savingBranding} style={[styles.modalBtn, { backgroundColor: colors.primary, opacity: savingBranding ? 0.7 : 1 }]}>
                    {savingBranding ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <ActivityIndicator size="small" color="#fff" />
                        <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সেভ হচ্ছে...' : 'Saving...'}</Text>
                      </View>
                    ) : (
                      <Text style={{ color: '#fff', fontWeight: '800' }}>{lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save Changes'}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </ScrollView>
          </View>
        </Modal>

        {/* Interactive Calendar Date Picker for Custom Date Range */}
        <DatePickerModal
          visible={datePickerTarget !== null}
          title={
            datePickerTarget === 'FROM' || datePickerTarget === 'BOOKINGS_FROM'
              ? lang === 'bn'
                ? 'শুরুর তারিখ নির্বাচন করুন'
                : 'Select From Date'
              : lang === 'bn'
              ? 'শেষ তারিখ নির্বাচন করুন'
              : 'Select To Date'
          }
          valueYMD={
            datePickerTarget === 'FROM'
              ? customFrom
              : datePickerTarget === 'TO'
              ? customTo
              : datePickerTarget === 'BOOKINGS_FROM'
              ? bookingsDateFrom
              : bookingsDateTo
          }
          lang={lang}
          colors={colors}
          onClose={() => setDatePickerTarget(null)}
          onSelectYMD={(ymd) => {
            if (datePickerTarget === 'FROM') {
              setCustomFrom(ymd);
              if (customTo && ymd > customTo) setCustomTo(ymd);
            } else if (datePickerTarget === 'TO') {
              setCustomTo(ymd);
              if (customFrom && ymd < customFrom) setCustomFrom(ymd);
            } else if (datePickerTarget === 'BOOKINGS_FROM') {
              setBookingsDateFrom(ymd);
              if (bookingsDateTo && ymd > bookingsDateTo) setBookingsDateTo(ymd);
              setBookingsVisibleCount(5);
            } else if (datePickerTarget === 'BOOKINGS_TO') {
              setBookingsDateTo(ymd);
              if (bookingsDateFrom && ymd < bookingsDateFrom) setBookingsDateFrom(ymd);
              setBookingsVisibleCount(5);
            }
          }}
        />
        <ModernToastBanner
          key={toastMsg?.key}
          visible={Boolean(toastMsg)}
          title={toastMsg?.text || ''}
          tone={toastMsg?.type || 'info'}
          colors={colors}
          topOffset={8}
          onDismiss={() => setToastMsg(null)}
        />
        <PrettyAlertModal alert={alertState} onDismiss={hideAlert} colors={colors} lang={lang} />
    </SafeScreen>
  );
}

function setLanguageAndSave(lang: 'bn' | 'en', setLang: React.Dispatch<React.SetStateAction<'bn' | 'en'>>) {
  setLang(lang === 'bn' ? 'en' : 'bn');
}

const SummaryCard: React.FC<{
  title: string;
  value: string;
  color: string;
  colors: any;
  onPress: () => void;
}> = ({ title, value, color, colors, onPress }) => {
  const { summaryCardWidth, isSmallPhone } = useResponsiveLayout();
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[
        styles.summaryCard,
        { width: summaryCardWidth, backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }} numberOfLines={1}>
        {title}
      </Text>
      <Text
        style={{ fontSize: isSmallPhone ? 17 : 20, fontWeight: '800', color, marginTop: 4 }}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </TouchableOpacity>
  );
};

function renderMiniCalendar(
  ym: string,
  bookings: any[],
  selectedDay: string | null,
  onSelect: (ymd: string) => void,
  colors: any,
  lang: 'bn' | 'en',
  _cellPx?: number
) {
  const [y, m] = ym.split('-').map(Number);
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: Array<Array<number | null>> = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  const dayHeaders = lang === 'bn' ? ['র', 'সো', 'ম', 'বু', 'বৃ', 'শু', 'শ'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, padding: 14, gap: 8 }]}>
      {/* 7-column day headers */}
      <View style={{ flexDirection: 'row', gap: 5 }}>
        {dayHeaders.map((h, i) => (
          <Text
            key={i}
            style={{
              flex: 1,
              textAlign: 'center',
              fontSize: 11.5,
              fontWeight: '800',
              color: i === 0 ? '#DC2626' : i === 5 ? '#0A7B3E' : colors.textMuted,
            }}
          >
            {h}
          </Text>
        ))}
      </View>

      {/* Row-by-row 7-column weeks (guarantees Saturday always renders) */}
      <View style={{ gap: 5 }}>
        {weeks.map((week, wIdx) => (
          <View key={wIdx} style={{ flexDirection: 'row', gap: 5 }}>
            {week.map((d, dIdx) => {
              if (!d) {
                return <View key={`e-${wIdx}-${dIdx}`} style={{ flex: 1, height: 42 }} />;
              }
              const ymd = `${ym}-${String(d).padStart(2, '0')}`;
              const isPast = ymd < getTodayDhakaYMD();
              const dayB = bookings.filter(
                (b) => b.event_date === ymd && b.status !== 'CANCELLED' && b.status !== 'NO_SHOW'
              );
              const isDayBooked = dayB.some((b) => b.slot === 'DAY' || b.slot === 'FULL');
              const isNightBooked = dayB.some((b) => b.slot === 'NIGHT' || b.slot === 'FULL');
              const isFullBooked = isDayBooked && isNightBooked;
              const isHalfBooked = (isDayBooked || isNightBooked) && !isFullBooked;
              const isSel = selectedDay === ymd;

              return (
                <TouchableOpacity
                  key={ymd}
                  onPress={() => onSelect(ymd)}
                  style={{
                    flex: 1,
                    height: 42,
                    borderRadius: 11,
                    overflow: 'hidden',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: isPast ? (isFullBooked || isHalfBooked ? 0.85 : 0.55) : 1,
                    backgroundColor: 'transparent',
                    borderWidth: isSel ? 2 : 1,
                    borderColor: isSel ? '#06203B' : colors.border,
                  }}
                >
                  {/* Top half (Day) & Bottom half (Night) booking color */}
                  <View
                    pointerEvents="none"
                    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                  >
                    <View style={{ flex: 1, backgroundColor: isDayBooked ? '#DC2626' : 'transparent' }} />
                    <View style={{ flex: 1, backgroundColor: isNightBooked ? '#DC2626' : 'transparent' }} />
                  </View>

                  <View
                    style={
                      isHalfBooked
                        ? {
                            backgroundColor: 'rgba(255,255,255,0.9)',
                            paddingHorizontal: 5,
                            paddingVertical: 1,
                            borderRadius: 6,
                          }
                        : undefined
                    }
                  >
                    <Text
                      style={{
                        fontSize: 13.5,
                        fontWeight: isSel || isFullBooked || isHalfBooked ? '800' : '700',
                        color: isFullBooked
                          ? '#FFFFFF'
                          : isHalfBooked
                          ? '#0F172A'
                          : colors.text,
                      }}
                    >
                      {lang === 'bn' ? toBanglaDigits(d) : d}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>

      {/* Legend */}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: '#DC2626' }} />
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
            {lang === 'bn' ? 'সম্পূর্ণ বুকড' : 'Full Booked'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 10, height: 10, borderRadius: 3, overflow: 'hidden', borderWidth: 1, borderColor: colors.border }}>
            <View style={{ flex: 1, backgroundColor: '#DC2626' }} />
            <View style={{ flex: 1, backgroundColor: 'transparent' }} />
          </View>
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
            {lang === 'bn' ? 'দিন/রাত বুকড' : 'Day/Night'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 10, height: 10, borderRadius: 3, borderWidth: 1, borderColor: colors.border, backgroundColor: 'transparent' }} />
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
            {lang === 'bn' ? 'খালি' : 'Free'}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  splashContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  splashGlowRing: {
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: '#F1F9F4',
    borderWidth: 2,
    borderColor: '#C6EBD4',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  splashLogo: { width: 205, height: 205 },
  splashTitle: { fontSize: 24, fontWeight: '800', color: '#C62828' },
  splashSub: { fontSize: 15, fontWeight: '700', color: '#0E8A44', marginTop: 2 },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginTop: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  retryPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  loginHeroBg: { width: '100%', minHeight: 300 },
  loginHeroOverlay: {
    flex: 1,
    backgroundColor: 'rgba(6, 30, 56, 0.80)',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 46,
    justifyContent: 'space-between',
    minHeight: 300,
  },
  loginTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  venueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 42, 70, 0.88)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  venueDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#10B981' },
  venueBadgeText: { color: '#E2E8F0', fontSize: 12, fontWeight: '700' },
  heroCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(15, 42, 70, 0.88)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginHeroBrand: { marginTop: 32 },
  loginHeroIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#0E8A44',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  loginHeroTitle: { color: '#FFFFFF', fontSize: 25, fontWeight: '800', letterSpacing: -0.3 },
  loginHeroSub: { color: '#CBD5E1', fontSize: 13, marginTop: 5, fontWeight: '500' },
  loginSheet: {
    flex: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    marginTop: -24,
    paddingHorizontal: 20,
    paddingTop: 26,
    paddingBottom: 28,
  },
  loginSheetTitle: { fontSize: 21, fontWeight: '800' },
  loginSheetSub: { fontSize: 13, marginTop: 4, marginBottom: 18 },
  roleCardsRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  roleCardBtn: {
    flex: 1,
    paddingVertical: 15,
    paddingHorizontal: 8,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginGreenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0A7B3E',
    paddingVertical: 15,
    borderRadius: 14,
  },
  loginGreenBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  loginInfoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  pillBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1 },
  loginInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 11, fontSize: 14, fontWeight: '600', width: '100%' },
  devLoginGrid: { width: '100%', gap: 10 },
  devHint: { fontSize: 12, fontWeight: '800', textAlign: 'center', marginBottom: 4 },
  roleLoginBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerBrand: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  headerLogo: { width: 46, height: 46, borderRadius: 10 },
  homeStatCard: { borderRadius: 16, borderWidth: 1, padding: 13, gap: 10 },
  homeStatTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  homeStatIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  homeStatBottom: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  headerTitle: { fontSize: 15, fontWeight: '800' },
  headerActions: { flexDirection: 'row', gap: 8 },
  hdrBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  scrollPad: { padding: 14, paddingBottom: 24 },
  heroCard: {
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroGreeting: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  heroDate: { color: '#E6F5EC', fontSize: 12, fontWeight: '600', marginTop: 4 },
  heroLogo: { width: 72, height: 72, backgroundColor: '#fff', borderRadius: 14, padding: 3 },
  quickRow: { flexDirection: 'row', gap: 10 },
  qaBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  grid2: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  summaryCard: {
    width: '48.3%',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  secHeading: { fontSize: 15, fontWeight: '800', marginTop: 4 },
  card: { padding: 14, borderRadius: 16, borderWidth: 1 },
  twoCol: { flexDirection: 'row', gap: 8 },
  slotPill: { flex: 1, padding: 10, borderRadius: 12 },
  statusTag: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  searchBox: { flex: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  addSquareBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  filterChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderWidth: 1 },
  bottomBarFloat: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 6,
    borderRadius: 28,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 6,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
    elevation: 8,
  },
  centerTabWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', marginTop: -22 },
  centerTabCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 6,
  },
  backIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotOptionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    gap: 8,
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  primaryFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
  },
  primaryFullBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  inputInline: { flex: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14 },
  joinBtn: { paddingHorizontal: 16, borderRadius: 12, justifyContent: 'center' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 10, 20, 0.56)',
    justifyContent: 'center',
    padding: 20,
  },
  modalBox: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 20,
    gap: 12,
    elevation: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.24,
    shadowRadius: 24,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 2,
  },
  modalHeaderIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeaderTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  modalClosePill: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputBox: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  modalBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    paddingVertical: 12,
    borderRadius: 14,
  },
  calRow: { flexDirection: 'row', marginBottom: 6 },
  calHead: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '800' },
  calGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  calCellEmpty: { width: '13.2%', aspectRatio: 1 },
  calCell: {
    width: '13.2%',
    aspectRatio: 1,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  calHalf: { position: 'absolute', left: 0, right: 0, height: '50%' },
  calNum: { fontSize: 11, fontWeight: '800' },
  calDetailItem: { paddingVertical: 8, borderTopWidth: 1, marginTop: 8 },
});
