import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import type { SQLiteDatabase } from 'expo-sqlite';

const tables = [
  'account_groups', 'accounts', 'movements', 'recurrences',
  'pending_transfers', 'obligations', 'obligation_payments',
] as const;

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  return typeof value === 'number' ? String(value) : '"' + value.replace(/"/g, '""') + '"';
}

export async function exportCsv(db: SQLiteDatabase): Promise<void> {
  if (!await isAvailableAsync()) throw new Error('La condivisione di file non è disponibile.');
  const columns = new Set<string>();
  const records: { table: string; row: Record<string, string | number | null> }[] = [];
  await db.withTransactionAsync(async () => {
    for (const table of tables) {
      const schema = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
      for (const column of schema) columns.add(column.name);
      const rows = await db.getAllAsync<Record<string, string | number | null>>(`SELECT * FROM ${table} ORDER BY id`);
      for (const row of rows) records.push({ table, row });
    }
  });
  const fields = [...columns];
  const lines = [
    ['tabella', ...fields].map(csvCell).join(','),
    ...records.map(({ table, row }) => [table, ...fields.map(field => row[field] ?? null)].map(csvCell).join(',')),
  ];
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = new File(Paths.cache, `contability-${timestamp}.csv`);
  file.create();
  file.write('\uFEFF' + lines.join('\r\n') + '\r\n');
  try {
    await shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: 'Esporta dati CSV' });
  } catch (error) {
    file.delete();
    throw error;
  }
}
