import type { SQLiteDatabase } from 'expo-sqlite';
import { addAccount, addRecurrence, parseCents, parseSignedCents, today, validDate } from './db';

export async function importInitialData(db: SQLiteDatabase, input: string): Promise<void> {
  const rows = input.trim().split(/\r?\n/).filter(line => line.trim())
    .map(line => line.split('|').map(field => field.trim()));
  if (!rows.length) throw new Error('Incolla i dati da importare.');

  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ occupied: number }>(`
      SELECT EXISTS(SELECT 1 FROM account_groups)
        OR EXISTS(SELECT 1 FROM accounts)
        OR EXISTS(SELECT 1 FROM obligations) AS occupied
    `);
    if (existing?.occupied) throw new Error('L’importazione iniziale richiede un archivio vuoto.');

    const groups = new Map<string, number>();
    for (const [index, row] of rows.entries()) {
      try {
        const [type, name, detail, amount, date] = row;
        const standard = (type === 'CONTO' || type === 'CONTANTI') && row.length === 4;
        const card = type === 'CARTA' && row.length === 5;
        if ((standard || card) && name && detail) {
          let groupId = groups.get(name);
          if (groupId === undefined) {
            const result = await db.runAsync('INSERT INTO account_groups (name) VALUES (?)', name);
            groupId = result.lastInsertRowId;
            groups.set(name, groupId);
          }
          const limit = card ? parseCents(amount) : null;
          const balance = limit === null ? parseSignedCents(amount) : parseSignedCents(date) - limit;
          await addAccount(db, detail, balance, groupId, limit, type === 'CONTANTI');
        } else if (type === 'CREDITO' && row.length === 3 && name) {
          await db.runAsync(
            "INSERT INTO obligations (kind, person, amount_cents, date) VALUES ('credit', ?, ?, ?)",
            name, parseCents(detail), today(),
          );
        } else if (type === 'MENSILE' && row.length === 6 && name && detail && amount) {
          const account = await db.getFirstAsync<{ id: number }>(
            'SELECT a.id FROM accounts a JOIN account_groups g ON g.id = a.group_id WHERE g.name = ? AND a.name = ?',
            detail, amount,
          );
          if (!account) throw new Error('Sottoconto non trovato.');
          await addRecurrence(db, name, parseCents(date), account.id, 'monthly', validDate(row[5]));
        } else {
          throw new Error('Formato non riconosciuto.');
        }
      } catch (error) {
        throw new Error(`Riga ${index + 1}: ${error instanceof Error ? error.message : 'Dati non validi.'}`);
      }
    }
  });
}
