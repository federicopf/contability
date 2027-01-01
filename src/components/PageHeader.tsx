import { Pressable, StyleSheet, Text, View } from 'react-native';

export function PageHeader({ title, onAdd }: { title: string; onAdd: () => void }) {
  return <View style={styles.row}>
    <Text style={styles.title} accessibilityRole="header">{title}</Text>
    <Pressable style={styles.button} onPress={onAdd} accessibilityRole="button">
      <Text style={styles.buttonText}>+ Aggiungi</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 4 },
  title: { flex: 1, color: '#172e28', fontSize: 32, fontWeight: '800', letterSpacing: -0.9 },
  button: { backgroundColor: '#195b4c', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 44, justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
