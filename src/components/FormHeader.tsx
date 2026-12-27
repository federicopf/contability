import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

export function FormHeader({ title, onClose, onSave, disabled = false, saveLabel = 'Salva' }: {
  title: string; onClose: () => void; onSave: () => void; disabled?: boolean; saveLabel?: string;
}) {
  return <View style={styles.bar}>
    <Pressable style={styles.back} accessibilityRole="button" accessibilityLabel="Indietro"
      onPress={() => { Keyboard.dismiss(); onClose(); }}>
      <Text style={styles.backText}>‹</Text>
    </Pressable>
    <Text style={styles.title} accessibilityRole="header">{title}</Text>
    <Pressable style={[styles.save, disabled && styles.disabled]} accessibilityRole="button" disabled={disabled}
      onPress={() => { Keyboard.dismiss(); onSave(); }}>
      <Text style={styles.saveText}>{saveLabel}</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e8ece6' },
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  backText: { color: '#176451', fontSize: 30, lineHeight: 34 },
  title: { flex: 1, color: '#203c32', fontSize: 16, fontWeight: '800' },
  save: { minHeight: 44, backgroundColor: '#195b4c', borderRadius: 11, paddingHorizontal: 14, justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.45 },
});
