import { Suspense } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SQLiteProvider } from 'expo-sqlite';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import FinanceApp from './src/FinanceApp';
import { initialize } from './src/db';

export default function App() {
  return <SafeAreaProvider>
    <Suspense fallback={<View style={styles.loading}><ActivityIndicator size="large" color="#1e5b4b" /></View>}>
      <SQLiteProvider databaseName="contability-subaccounts.db" onInit={initialize} useSuspense>
        <FinanceApp />
      </SQLiteProvider>
    </Suspense>
  </SafeAreaProvider>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, justifyContent: 'center', backgroundColor: '#f5f6f2' },
});
