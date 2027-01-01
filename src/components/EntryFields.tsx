import { useEffect, useState } from 'react';
import {
  Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';

export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

function toLocalDate(isoDate: string): Date {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function toIsoDate(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function DateField({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => toLocalDate(value));

  const showPicker = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: toLocalDate(value),
        mode: 'date',
        display: 'calendar',
        onChange: (event, selectedDate) => {
          if (event.type === 'set' && selectedDate) onChange(toIsoDate(selectedDate));
        },
      });
    } else {
      setDraft(toLocalDate(value));
      setOpen(true);
    }
  };

  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable onPress={showPicker} style={styles.input} accessibilityRole="button"
      accessibilityLabel={`${label}: ${formatDate(value)}. Apri calendario`}>
      <Text style={styles.inputText}>{formatDate(value)}</Text>
      <Text style={styles.affordance}>Scegli data ›</Text>
    </Pressable>
    {Platform.OS === 'ios' && <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>{label}</Text>
          <DateTimePicker value={draft} mode="date" display="spinner" locale="it-IT"
            onChange={(_, selectedDate) => { if (selectedDate) setDraft(selectedDate); }} />
          <Pressable style={styles.doneButton} onPress={() => {
            onChange(toIsoDate(draft));
            setOpen(false);
          }}><Text style={styles.doneText}>Conferma</Text></Pressable>
          <Pressable onPress={() => setOpen(false)}><Text style={styles.cancelText}>Annulla</Text></Pressable>
        </View>
      </View>
    </Modal>}
  </View>;
}

export function SelectField({ label, value, options, onChange }: {
  label: string; value: number | null;
  options: { value: number; label: string }[];
  onChange: (value: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.value === value);
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable style={styles.input} onPress={() => {
      Keyboard.dismiss();
      setOpen(!open);
    }} disabled={options.length === 0} accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${label}: ${selected?.label ?? 'Seleziona un conto'}`}>
      <Text style={[styles.inputText, !selected && styles.placeholder]}>
        {selected?.label ?? (options.length ? 'Seleziona un conto' : 'Crea prima un conto')}
      </Text>
      <View style={[styles.chevron, open && styles.chevronOpen]} />
    </Pressable>
    {open && <View style={styles.dropdown}>
      <ScrollView style={styles.options} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {options.map(option => <Pressable key={option.value} style={styles.option} onPress={() => {
          onChange(option.value);
          setOpen(false);
        }}>
          <Text style={[styles.optionText, option.value === value && styles.optionSelected]}>{option.label}</Text>
        </Pressable>)}
      </ScrollView>
    </View>}
  </View>;
}

export function DescriptionField({ value, onChange, suggestions }: {
  value: string; onChange: (value: string) => void; suggestions: string[];
}) {
  const [focused, setFocused] = useState(false);
  const query = value.trim().toLocaleLowerCase('it-IT');
  const [settledQuery, setSettledQuery] = useState('');
  useEffect(() => {
    if (!focused || query.length < 3) {
      setSettledQuery('');
      return;
    }
    const timer = setTimeout(() => setSettledQuery(query), 300);
    return () => clearTimeout(timer);
  }, [focused, query]);
  const matches = focused && query.length >= 3 && settledQuery === query ? suggestions
    .filter(item => item.toLocaleLowerCase('it-IT').includes(query))
    .slice(0, 3) : [];
  return <View style={styles.field}>
    <Text style={styles.label}>Descrizione</Text>
    <TextInput value={value} onChangeText={text => { setSettledQuery(''); onChange(text); }} placeholder="Es. Spesa alimentare"
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={styles.textInput} placeholderTextColor="#8b939f" />
    {focused && matches.length > 0 && <View style={styles.suggestions}>
      {matches.map(item => <Pressable key={item} style={styles.suggestion} onPressIn={() => {
        onChange(item);
        setFocused(false);
        Keyboard.dismiss();
      }}><Text style={styles.optionText}>{item}</Text></Pressable>)}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  field: { marginBottom: 19 },
  label: { color: '#3e5a4b', fontSize: 13, fontWeight: '800', marginBottom: 8 },
  input: {
    borderWidth: 1, borderColor: '#d6e0d7', borderRadius: 13,
    paddingHorizontal: 15, paddingVertical: 13, backgroundColor: '#fff', minHeight: 50,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  inputText: { color: '#203c32', fontSize: 15, fontWeight: '600', flexShrink: 1 },
  placeholder: { color: '#8b939f' },
  affordance: { color: '#176451', fontSize: 12, fontWeight: '800', marginLeft: 12 },
  chevron: {
    width: 10, height: 10, marginRight: 5, marginTop: -5,
    borderRightWidth: 2, borderBottomWidth: 2, borderColor: '#5d7567',
    transform: [{ rotate: '45deg' }],
  },
  chevronOpen: { marginTop: 5, transform: [{ rotate: '225deg' }] },
  textInput: {
    borderWidth: 1, borderColor: '#d6e0d7', borderRadius: 13,
    paddingHorizontal: 15, paddingVertical: 13, color: '#203c32', minHeight: 50,
    fontSize: 16, backgroundColor: '#fff',
  },
  suggestions: { borderWidth: 1, borderColor: '#d5ded6', borderRadius: 10, backgroundColor: '#fff', marginTop: 4 },
  suggestion: { paddingHorizontal: 13, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e1e8e2' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0006' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 22, paddingBottom: 34 },
  sheetTitle: { color: '#203c32', fontSize: 18, fontWeight: '700', marginBottom: 12 },
  dropdown: { borderWidth: 1, borderColor: '#d5ded6', borderRadius: 10, backgroundColor: '#fff', marginTop: 5, overflow: 'hidden' },
  options: { maxHeight: 240 },
  option: { paddingHorizontal: 13, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#dce4dd' },
  optionText: { color: '#203c32', fontSize: 16 },
  optionSelected: { color: '#1e5b4b', fontWeight: '700' },
  doneButton: { backgroundColor: '#1e5b4b', borderRadius: 10, padding: 13, alignItems: 'center', marginTop: 10 },
  doneText: { color: '#fff', fontWeight: '700' },
  cancelText: { color: '#1e5b4b', fontSize: 15, textAlign: 'center', marginTop: 18 },
});
