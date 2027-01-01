import { useState } from 'react';
import type { ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FormHeader } from './FormHeader';

export function useFormSteps() {
  const [index, setIndex] = useState(0);
  return {
    index,
    reset: () => setIndex(0),
    next: () => setIndex(current => current + 1),
    back: (onClose: () => void) => {
      if (index === 0) onClose();
      else setIndex(index - 1);
    },
  };
}

export function StepForm({ title, flow, steps, onClose, onSave, disabled = false, saveLabel }: {
  title: string;
  flow: ReturnType<typeof useFormSteps>;
  steps: { title: string; content: ReactNode; ready?: boolean }[];
  onClose: () => void;
  onSave: () => void;
  disabled?: boolean;
  saveLabel?: string;
}) {
  const index = Math.min(flow.index, steps.length - 1);
  const step = steps[index];
  const last = index === steps.length - 1;
  return <>
    <FormHeader title={title} onClose={() => flow.back(onClose)}
      disabled={disabled || step.ready === false} saveLabel={last ? saveLabel : 'Avanti'}
      onSave={last ? onSave : () => { Keyboard.dismiss(); flow.next(); }} />
    <View style={styles.progress} accessibilityLabel={`Passaggio ${index + 1} di ${steps.length}`}>
      {steps.map((item, position) => <View key={item.title}
        style={[styles.segment, position <= index && styles.active]} />)}
    </View>
    <ScrollView key={index} style={styles.body} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title} accessibilityRole="header">{step.title}</Text>
      {step.content}
    </ScrollView>
  </>;
}

const styles = StyleSheet.create({
  progress: { flexDirection: 'row', gap: 6, paddingHorizontal: 20, paddingTop: 16 },
  segment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#dce8df' },
  active: { backgroundColor: '#28745f' },
  body: { flex: 1 },
  content: { padding: 20, paddingBottom: 36 },
  title: { color: '#173e35', fontSize: 24, fontWeight: '800', marginBottom: 18 },
});
