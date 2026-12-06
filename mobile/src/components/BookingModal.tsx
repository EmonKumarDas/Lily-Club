import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeScreen } from './ScreenShell';
import { DatePickerModal } from './DatePickerModal';
import { PrettyAlertModal, usePrettyAlert } from './PrettyAlertModal';
import { AppColors } from '../theme';
import { apiFetch } from '../api';
import { formatCurrency, formatDualDateFromYMD, getTodayDhakaYMD } from '../dateUtils';

interface BookingModalProps {
  visible: boolean;
  onClose: () => void;
  roomId: string;
  customers: any[];
  initialDate?: string;
  initialSlot?: 'DAY' | 'NIGHT' | 'FULL';
  lang: 'bn' | 'en';
  colors: AppColors;
  onCreated: () => void;
}

export const BookingModal: React.FC<BookingModalProps> = ({
  visible,
  onClose,
  roomId,
  customers,
  initialDate,
  initialSlot,
  lang,
  colors,
  onCreated,
}) => {
  const [customerMode, setCustomerMode] = useState<'NEW' | 'EXISTING'>('NEW');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustLocation, setNewCustLocation] = useState('');
  const [eventDate, setEventDate] = useState(initialDate || new Date().toISOString().slice(0, 10));
  const [slot, setSlot] = useState<'DAY' | 'NIGHT' | 'FULL'>(initialSlot || 'DAY');
  const [eventType, setEventType] = useState<'WEDDING' | 'HOLUD' | 'RECEPTION' | 'BIRTHDAY' | 'MEETING' | 'OTHER'>('WEDDING');
  const [guestCount, setGuestCount] = useState('250');
  const [price, setPrice] = useState('0');
  const [advance, setAdvance] = useState('0');
  const [status, setStatus] = useState<'TENTATIVE' | 'CONFIRMED'>('CONFIRMED');
  const [saving, setSaving] = useState(false);
  const savingLockRef = useRef(false);
  const [custPickerOpen, setCustPickerOpen] = useState(false);
  const [custQuery, setCustQuery] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const scrollRef = useRef<any>(null);
  const { alertState, showAlert, hideAlert } = usePrettyAlert();

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboardHeight(e.endCoordinates?.height || 260);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const filteredCustomers = customers.filter((c) => {
    if (!custQuery.trim()) return true;
    const q = custQuery.toLowerCase();
    return (
      (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    if (visible) {
      setCustomerId(customers[0]?.id || '');
      setCustomerMode('NEW');
      setNewCustName('');
      setNewCustPhone('');
      setNewCustLocation('');
      if (initialDate) setEventDate(initialDate);
      if (initialSlot) setSlot(initialSlot);
    }
  }, [visible, initialDate, initialSlot, customers]);

  const handleSave = async () => {
    if (savingLockRef.current || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      showAlert(
        lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Missing Fields',
        lang === 'bn' ? 'সঠিক তারিখ নির্বাচন করুন।' : 'Please select a valid date.',
        'warning'
      );
      return;
    }
    if (eventDate < getTodayDhakaYMD()) {
      showAlert(
        lang === 'bn' ? 'অবৈধ তারিখ' : 'Past Date Not Allowed',
        lang === 'bn' ? 'অতীত তারিখে বুকিং করা যাবে না।' : 'You cannot create a booking on a past date.',
        'warning'
      );
      return;
    }

    const resolvedCustomerId = customerId;
    if (customerMode === 'NEW') {
      if (newCustName.trim().length < 2 || newCustPhone.trim().length < 5) {
        showAlert(
          lang === 'bn' ? 'গ্রাহকের তথ্য দিন' : 'Customer Info Required',
          lang === 'bn'
            ? 'গ্রাহকের নাম (কমপক্ষে ২ অক্ষর) এবং সঠিক ফোন নম্বর দিন।'
            : 'Please enter customer name and valid phone number.',
          'warning'
        );
        return;
      }
    } else if (!resolvedCustomerId) {
      showAlert(
        lang === 'bn' ? 'গ্রাহক নির্বাচন করুন' : 'Select Customer',
        lang === 'bn' ? 'তালিকা থেকে একজন গ্রাহক নির্বাচন করুন।' : 'Please select an existing customer.',
        'warning'
      );
      return;
    }

    savingLockRef.current = true;
    setSaving(true);
    try {
      await apiFetch(`/api/rooms/${roomId}/bookings`, {
        method: 'POST',
        body: JSON.stringify({
          ...(customerMode === 'NEW'
            ? {
                new_customer: {
                  name: newCustName.trim(),
                  phone: newCustPhone.trim(),
                  address: newCustLocation.trim() || null,
                },
              }
            : { customer_id: resolvedCustomerId }),
          event_date: eventDate,
          slot,
          event_type: eventType,
          guest_count: Math.max(1, parseInt(guestCount, 10) || 100),
          hall_rent: parseFloat(price) || 0,
          advance_amount: parseFloat(advance) || 0,
          status,
        }),
      });
      onClose();
      void onCreated();
    } catch (err: any) {
      if (err?.status === 401) return;
      showAlert(lang === 'bn' ? 'বুকিং হয়নি' : 'Booking Failed', err.message, 'error');
    } finally {
      setSaving(false);
      savingLockRef.current = false;
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeScreen backgroundColor={colors.bg}>
        <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={onClose} style={[styles.iconBtn, { flexDirection: 'row', alignItems: 'center', gap: 2 }]} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="chevron-back" size={22} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
              {lang === 'bn' ? 'পিছনে' : 'Back'}
            </Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.text }]}>
            {lang === 'bn' ? 'নতুন বুকিং' : 'New Booking'}
          </Text>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.body, { paddingBottom: 48 + keyboardHeight }]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Date Calendar Picker Trigger (Original DatePickerModal) */}
          <Text style={[styles.label, { color: colors.textMuted }]}>
            {lang === 'bn' ? '📅 তারিখ নির্বাচন করুন' : '📅 Event Date'}
          </Text>
          <TouchableOpacity
            onPress={() => setDatePickerOpen(true)}
            style={[
              styles.dropdownTrigger,
              { backgroundColor: colors.card, borderColor: colors.primary },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14 }}>
                {formatDualDateFromYMD(eventDate, lang)}
              </Text>
              <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '700', marginTop: 2 }}>
                {eventDate} • {lang === 'bn' ? 'পরিবর্তন করতে ট্যাপ করুন' : 'Tap to change date'}
              </Text>
            </View>
            <Ionicons name="calendar-outline" size={22} color={colors.primary} />
          </TouchableOpacity>

          {/* Customer Details (Inline New Customer OR Select Existing) */}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 6 }}>
            <Text style={[styles.label, { color: colors.textMuted, marginTop: 0, marginBottom: 0 }]}>
              {lang === 'bn' ? 'গ্রাহকের তথ্য' : 'Customer Details'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <TouchableOpacity
                onPress={() => setCustomerMode('NEW')}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 16,
                  borderWidth: 1,
                  backgroundColor: customerMode === 'NEW' ? colors.primary : colors.card,
                  borderColor: customerMode === 'NEW' ? colors.primary : colors.border,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: '800', color: customerMode === 'NEW' ? '#fff' : colors.text }}>
                  + {lang === 'bn' ? 'নতুন গ্রাহক' : 'New'}
                </Text>
              </TouchableOpacity>
              {customers.length > 0 && (
                <TouchableOpacity
                  onPress={() => setCustomerMode('EXISTING')}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 16,
                    borderWidth: 1,
                    backgroundColor: customerMode === 'EXISTING' ? colors.primary : colors.card,
                    borderColor: customerMode === 'EXISTING' ? colors.primary : colors.border,
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '800', color: customerMode === 'EXISTING' ? '#fff' : colors.text }}>
                    {lang === 'bn' ? 'পুরাতন গ্রাহক' : 'Existing'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {customerMode === 'NEW' ? (
            <View style={{ gap: 8 }}>
              <TextInput
                value={newCustName}
                onChangeText={setNewCustName}
                placeholder={lang === 'bn' ? 'গ্রাহকের নাম *' : 'Customer Name *'}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
              <TextInput
                value={newCustPhone}
                onChangeText={setNewCustPhone}
                keyboardType="phone-pad"
                placeholder={lang === 'bn' ? 'মোবাইল নম্বর * (যেমন: 017...)' : 'Phone Number *'}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
              <TextInput
                value={newCustLocation}
                onChangeText={setNewCustLocation}
                placeholder={lang === 'bn' ? 'ঠিকানা / লোকেশন (ঐচ্ছিক)' : 'Location / Address (Optional)'}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
            </View>
          ) : (
            <TouchableOpacity
              onPress={() => {
                setCustQuery('');
                setCustPickerOpen(true);
              }}
              style={[
                styles.dropdownTrigger,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: selectedCustomer ? colors.text : colors.textMuted, fontWeight: '700', fontSize: 14 }} numberOfLines={1}>
                  {selectedCustomer
                    ? selectedCustomer.name
                    : lang === 'bn'
                    ? 'গ্রাহক নির্বাচন করুন...'
                    : 'Select customer...'}
                </Text>
                {selectedCustomer?.phone ? (
                  <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600', marginTop: 2 }}>
                    📞 {selectedCustomer.phone}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="chevron-down" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          )}

          {/* Slot Picker: DAY / NIGHT / FULL */}
          <Text style={[styles.label, { color: colors.textMuted }]}>{lang === 'bn' ? 'স্লট (দিন / রাত / দিন ও রাত)' : 'Slot'}</Text>
          <View style={styles.slotGrid}>
            {(['DAY', 'NIGHT', 'FULL'] as const).map((s) => {
              const active = slot === s;
              const icon = s === 'DAY' ? 'sunny' : s === 'NIGHT' ? 'moon' : 'partly-sunny';
              const lbl = s === 'DAY' ? (lang === 'bn' ? 'দিন' : 'Day') : s === 'NIGHT' ? (lang === 'bn' ? 'রাত' : 'Night') : (lang === 'bn' ? 'দিন ও রাত' : 'Full');
              return (
                <TouchableOpacity
                  key={s}
                  onPress={() => setSlot(s)}
                  style={[
                    styles.slotCard,
                    {
                      backgroundColor: active ? colors.primarySoft : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Ionicons name={icon as any} size={18} color={active ? colors.primary : colors.textMuted} />
                  <Text style={{ color: active ? colors.primary : colors.text, fontWeight: '700', fontSize: 12, marginTop: 4 }}>
                    {lbl}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Guest Count */}
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>{lang === 'bn' ? 'অতিথি সংখ্যা' : 'Guests'}</Text>
              <TextInput
                value={guestCount}
                onChangeText={setGuestCount}
                keyboardType="number-pad"
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
            </View>
          </View>

          {/* Event Type */}
          <Text style={[styles.label, { color: colors.textMuted }]}>{lang === 'bn' ? 'অনুষ্ঠানের ধরন' : 'Event Type'}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {(['WEDDING', 'HOLUD', 'RECEPTION', 'BIRTHDAY', 'MEETING', 'OTHER'] as const).map((et) => {
              const active = eventType === et;
              return (
                <TouchableOpacity
                  key={et}
                  onPress={() => setEventType(et)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? colors.goldSoft : colors.card,
                      borderColor: active ? colors.gold : colors.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? colors.gold : colors.text, fontWeight: '700', fontSize: 12 }}>{et}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Price & Advance */}
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>{lang === 'bn' ? 'ভাড়া (৳)' : 'Rent (৳)'}</Text>
              <TextInput
                value={price}
                onChangeText={setPrice}
                keyboardType="numeric"
                onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 180)}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>{lang === 'bn' ? 'অগ্রিম (৳)' : 'Advance (৳)'}</Text>
              <TextInput
                value={advance}
                onChangeText={setAdvance}
                keyboardType="numeric"
                onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 180)}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.text }]}
              />
            </View>
          </View>

          {/* Status */}
          <View style={styles.twoCol}>
            {(['CONFIRMED', 'TENTATIVE'] as const).map((st) => {
              const active = status === st;
              return (
                <TouchableOpacity
                  key={st}
                  onPress={() => setStatus(st)}
                  style={[
                    styles.statusBtn,
                    {
                      backgroundColor: active ? (st === 'CONFIRMED' ? colors.primarySoft : colors.amberSoft) : colors.card,
                      borderColor: active ? (st === 'CONFIRMED' ? colors.primary : colors.amber) : colors.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? (st === 'CONFIRMED' ? colors.primary : colors.amber) : colors.text, fontWeight: '700', fontSize: 13 }}>
                    {st === 'CONFIRMED' ? (lang === 'bn' ? 'নিশ্চিত (Confirmed)' : 'Confirmed') : (lang === 'bn' ? 'অস্থায়ী (Tentative)' : 'Tentative')}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            onPress={handleSave}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: saving ? 0.75 : 1 }]}
          >
            {saving ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator size="small" color="#fff" />
                <Text style={styles.saveBtnText}>
                  {lang === 'bn' ? 'বুকিং সংরক্ষণ হচ্ছে...' : 'Saving booking...'}
                </Text>
              </View>
            ) : (
              <Text style={styles.saveBtnText}>
                {lang === 'bn' ? 'বুকিং সংরক্ষণ করুন' : 'Save Booking'} ({formatCurrency(Number(price || 0), lang)})
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>

        {/* Searchable Customer Picker Modal */}
        <Modal visible={custPickerOpen} animationType="slide" onRequestClose={() => setCustPickerOpen(false)}>
          <SafeScreen backgroundColor={colors.bg}>
            <View style={[styles.header, { backgroundColor: colors.headerBg, borderBottomColor: colors.border }]}>
              <TouchableOpacity
                onPress={() => setCustPickerOpen(false)}
                style={[styles.iconBtn, { flexDirection: 'row', alignItems: 'center', gap: 2 }]}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                  {lang === 'bn' ? 'পিছনে' : 'Back'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.title, { color: colors.text }]}>
                {lang === 'bn' ? 'গ্রাহক খুঁজুন' : 'Select Customer'}
              </Text>
              <View style={{ width: 52 }} />
            </View>

            <View style={{ padding: 14 }}>
              <TextInput
                value={custQuery}
                onChangeText={setCustQuery}
                autoFocus
                placeholder={lang === 'bn' ? 'নাম বা ফোন নম্বর লিখুন...' : 'Search by name or phone...'}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.primary, color: colors.text }]}
              />
            </View>

            <FlatList
              data={filteredCustomers}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 24, gap: 8 }}
              ListEmptyComponent={
                <Text style={{ textAlign: 'center', color: colors.textMuted, marginTop: 24 }}>
                  {lang === 'bn' ? 'কোনো গ্রাহক পাওয়া যায়নি' : 'No matching customers found'}
                </Text>
              }
              renderItem={({ item }) => {
                const isSel = item.id === customerId;
                return (
                  <TouchableOpacity
                    onPress={() => {
                      setCustomerId(item.id);
                      setCustPickerOpen(false);
                    }}
                    style={[
                      styles.custRow,
                      {
                        backgroundColor: isSel ? colors.primarySoft : colors.card,
                        borderColor: isSel ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', fontSize: 14, color: colors.text }}>
                        {item.name}
                      </Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
                        📞 {item.phone}
                      </Text>
                    </View>
                    {isSel && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
                  </TouchableOpacity>
                );
              }}
            />
          </SafeScreen>
        </Modal>

        <DatePickerModal
          visible={datePickerOpen}
          title={lang === 'bn' ? 'অনুষ্ঠানের তারিখ নির্বাচন করুন' : 'Select Event Date'}
          valueYMD={eventDate}
          minYMD={getTodayDhakaYMD()}
          lang={lang}
          colors={colors}
          onClose={() => setDatePickerOpen(false)}
          onSelectYMD={(ymd) => setEventDate(ymd)}
        />
        <PrettyAlertModal alert={alertState} onDismiss={hideAlert} colors={colors} lang={lang} />
      </SafeScreen>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  iconBtn: { padding: 6 },
  title: { fontSize: 17, fontWeight: '800' },
  body: { padding: 16, gap: 10, paddingBottom: 40 },
  label: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  calendarBox: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    marginTop: 4,
  },
  chipRow: { gap: 8, paddingVertical: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, borderWidth: 1 },
  slotGrid: { flexDirection: 'row', gap: 8 },
  slotCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  twoCol: { flexDirection: 'row', gap: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontWeight: '600' },
  statusBtn: { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: 12, borderWidth: 1.5 },
  saveBtn: { marginTop: 12, paddingVertical: 15, borderRadius: 14, alignItems: 'center' },
  saveBtnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  custRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
});
