import type { SQLiteDatabase } from 'expo-sqlite';

export type Account = { id: number; name: string; opening_cents: number; balance_cents: number };
export type Movement = {
  id: number;
  kind: 'income' | 'expense' | 'transfer';
  amount_cents: number;
  date: string;
  description: string;
  from_account_id: number | null;
  to_account_id: number | null;
  from_name: string | null;
  to_name: string | null;
  recurrence_id: number | null;
  recurrence_due_date: string | null;
};
export type Frequency = 'weekly' | 'monthly' | 'yearly';
export type Recurrence = {
  id: number;
  description: string;
  amount_cents: number;
  account_id: number;
  account_name: string;
  frequency: Frequency;
  next_due_date: string;
  anchor_day: number;
  anchor_month: number;
  active: number;
};

export function parseCents(value: string, allowZero = false): number {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new Error('Inserisci un importo valido in euro.');
  const [whole, fraction = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || (!allowZero && cents <= 0)) {
    throw new Error('L’importo deve essere maggiore di zero.');
  }
  return cents;
}

export function validDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Data non valida.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('La data inserita non esiste.');
  }
  return value;
}

export function today(): string {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

export function nextDue(date: string, frequency: Frequency, anchorDay: number, anchorMonth: number): string {
  const [year, month, day] = date.split('-').map(Number);
  if (frequency === 'weekly') {
    const next = new Date(Date.UTC(year, month - 1, day + 7));
    return next.toISOString().slice(0, 10);
  }
  const nextYear = frequency === 'yearly' ? year + 1 : year + (month === 12 ? 1 : 0);
  const nextMonth = frequency === 'yearly' ? anchorMonth : (month === 12 ? 1 : month + 1);
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(Math.min(anchorDay, lastDay)).padStart(2, '0')}`;
}

export async function initialize(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      opening_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_cents >= 0),
      opening_debt_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_debt_cents >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS recurrences (
      id INTEGER PRIMARY KEY NOT NULL,
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
      next_due_date TEXT NOT NULL,
      anchor_day INTEGER NOT NULL,
      anchor_month INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      from_account_id INTEGER REFERENCES accounts(id),
      to_account_id INTEGER REFERENCES accounts(id),
      recurrence_id INTEGER REFERENCES recurrences(id),
      recurrence_due_date TEXT,
      CHECK (
        (kind = 'income' AND from_account_id IS NULL AND to_account_id IS NOT NULL) OR
        (kind = 'expense' AND from_account_id IS NOT NULL AND to_account_id IS NULL) OR
        (kind = 'transfer' AND from_account_id IS NOT NULL AND to_account_id IS NOT NULL AND from_account_id != to_account_id)
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS unique_recurrence_occurrence
      ON movements(recurrence_id, recurrence_due_date)
      WHERE recurrence_id IS NOT NULL;
  `);
  const accountColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(accounts)');
  if (!accountColumns.some(column => column.name === 'closed_at')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN closed_at TEXT');
  }
  if (!accountColumns.some(column => column.name === 'opening_debt_cents')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN opening_debt_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_debt_cents >= 0)');
  }
}

export async function loadAccounts(db: SQLiteDatabase): Promise<Account[]> {
  return db.getAllAsync<Account>(`
    SELECT a.id, a.name, a.opening_cents - a.opening_debt_cents AS opening_cents,
      a.opening_cents - a.opening_debt_cents + COALESCE(SUM(CASE WHEN m.to_account_id = a.id THEN m.amount_cents ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN m.from_account_id = a.id THEN m.amount_cents ELSE 0 END), 0) AS balance_cents
    FROM accounts a LEFT JOIN movements m ON m.to_account_id = a.id OR m.from_account_id = a.id
    WHERE a.closed_at IS NULL
    GROUP BY a.id ORDER BY a.name COLLATE NOCASE
  `);
}

export async function loadMovements(db: SQLiteDatabase): Promise<Movement[]> {
  return db.getAllAsync<Movement>(`
    SELECT m.id, m.kind, m.amount_cents, m.date, m.description, m.from_account_id, m.to_account_id,
      m.recurrence_id, m.recurrence_due_date,
      source.name AS from_name, destination.name AS to_name
    FROM movements m
    LEFT JOIN accounts source ON source.id = m.from_account_id
    LEFT JOIN accounts destination ON destination.id = m.to_account_id
    ORDER BY m.date DESC, m.id DESC
  `);
}

export async function loadRecurrences(db: SQLiteDatabase): Promise<Recurrence[]> {
  return db.getAllAsync<Recurrence>(`
    SELECT r.*, a.name AS account_name FROM recurrences r
    JOIN accounts a ON a.id = r.account_id
    WHERE a.closed_at IS NULL
    ORDER BY r.active DESC, r.next_due_date, r.id
  `);
}

export async function addAccount(db: SQLiteDatabase, name: string, openingCents: number): Promise<void> {
  if (!name.trim()) throw new Error('Inserisci il nome del conto.');
  if (!Number.isSafeInteger(openingCents)) throw new Error('Inserisci un saldo iniziale valido.');
  await db.runAsync(
    'INSERT INTO accounts (name, opening_cents, opening_debt_cents) VALUES (?, ?, ?)',
    name.trim(), Math.max(0, openingCents), Math.max(0, -openingCents),
  );
}

export async function closeAccount(db: SQLiteDatabase, id: number, targetId: number | null): Promise<void> {
  if (id === targetId) throw new Error('Scegli un conto diverso.');
  await db.withTransactionAsync(async () => {
    const activeAccounts = await loadAccounts(db);
    const account = activeAccounts.find(item => item.id === id);
    const target = activeAccounts.find(item => item.id === targetId);
    if (!account) throw new Error('Conto non disponibile.');
    if (targetId !== null && !target) throw new Error('Conto di destinazione non disponibile.');
    if (account.balance_cents !== 0 && !target) {
      throw new Error('Scegli un conto dove spostare il saldo o il debito.');
    }

    if (account.balance_cents !== 0 && target) {
      const fromId = account.balance_cents > 0 ? account.id : target.id;
      const toId = account.balance_cents > 0 ? target.id : account.id;
      await db.runAsync(
        `INSERT INTO movements (kind, amount_cents, date, description, from_account_id, to_account_id)
         VALUES ('transfer', ?, ?, ?, ?, ?)`,
        Math.abs(account.balance_cents), today(), `Chiusura conto ${account.name}`, fromId, toId,
      );
    }

    if (target) {
      await db.runAsync('UPDATE recurrences SET account_id = ? WHERE account_id = ?', target.id, account.id);
    } else {
      await db.runAsync('UPDATE recurrences SET active = 0 WHERE account_id = ?', account.id);
    }
    await db.runAsync(
      "UPDATE accounts SET name = '[chiuso #' || id || '] ' || name, closed_at = CURRENT_TIMESTAMP WHERE id = ?",
      account.id,
    );
  });
}

export async function addMovement(
  db: SQLiteDatabase,
  kind: Movement['kind'],
  amountCents: number,
  date: string,
  description: string,
  fromId: number | null,
  toId: number | null,
): Promise<void> {
  validDate(date);
  if (kind === 'transfer' && fromId === toId) throw new Error('Scegli due conti diversi.');
  await db.runAsync(
    `INSERT INTO movements (kind, amount_cents, date, description, from_account_id, to_account_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    kind, amountCents, date, kind === 'transfer' ? '' : description.trim(), fromId, toId,
  );
}

type MovementInput = Pick<Movement, 'kind' | 'amount_cents' | 'date' | 'description' | 'from_account_id' | 'to_account_id'>;

async function requireEditableMovement(db: SQLiteDatabase, id: number): Promise<Movement> {
  const item = await db.getFirstAsync<Movement>(
    `SELECT m.*, source.closed_at AS from_closed_at, destination.closed_at AS to_closed_at
     FROM movements m
     LEFT JOIN accounts source ON source.id = m.from_account_id
     LEFT JOIN accounts destination ON destination.id = m.to_account_id
     WHERE m.id = ?`, id,
  ) as (Movement & { from_closed_at: string | null; to_closed_at: string | null }) | null;
  if (!item) throw new Error('Movimento non disponibile.');
  if (item.from_closed_at || item.to_closed_at) {
    throw new Error('I movimenti collegati a un conto chiuso non possono essere modificati.');
  }
  return item;
}

export async function updateMovement(db: SQLiteDatabase, id: number, input: MovementInput): Promise<void> {
  const item = await requireEditableMovement(db, id);
  validDate(input.date);
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents <= 0) throw new Error('Inserisci un importo valido.');
  if (item.recurrence_id !== null && input.kind !== 'expense') {
    throw new Error('Una spesa confermata deve restare un’uscita.');
  }
  if ((input.kind === 'income' && (input.from_account_id !== null || input.to_account_id === null)) ||
    (input.kind === 'expense' && (input.from_account_id === null || input.to_account_id !== null)) ||
    (input.kind === 'transfer' && (input.from_account_id === null || input.to_account_id === null || input.from_account_id === input.to_account_id))) {
    throw new Error('Controlla i conti del movimento.');
  }
  const ids = [input.from_account_id, input.to_account_id].filter((value): value is number => value !== null);
  for (const accountId of ids) {
    const account = await db.getFirstAsync<{ id: number }>('SELECT id FROM accounts WHERE id = ? AND closed_at IS NULL', accountId);
    if (!account) throw new Error('Scegli un conto attivo.');
  }
  await db.runAsync(
    `UPDATE movements SET kind = ?, amount_cents = ?, date = ?, description = ?, from_account_id = ?, to_account_id = ? WHERE id = ?`,
    input.kind, input.amount_cents, input.date, input.kind === 'transfer' ? '' : input.description.trim(),
    input.from_account_id, input.to_account_id, id,
  );
}

export async function deleteMovement(db: SQLiteDatabase, id: number): Promise<void> {
  await db.withTransactionAsync(async () => {
    const item = await requireEditableMovement(db, id);
    await db.runAsync('DELETE FROM movements WHERE id = ?', id);
    if (item.recurrence_id === null || !item.recurrence_due_date) return;
    const recurrence = await db.getFirstAsync<Recurrence>('SELECT * FROM recurrences WHERE id = ?', item.recurrence_id);
    if (!recurrence) return;
    const later = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM movements WHERE recurrence_id = ? AND recurrence_due_date > ?',
      item.recurrence_id, item.recurrence_due_date,
    );
    if (later?.count === 0 && recurrence.next_due_date === nextDue(
      item.recurrence_due_date, recurrence.frequency, recurrence.anchor_day, recurrence.anchor_month,
    )) {
      await db.runAsync('UPDATE recurrences SET next_due_date = ? WHERE id = ?', item.recurrence_due_date, item.recurrence_id);
    }
  });
}

export async function addRecurrence(
  db: SQLiteDatabase,
  description: string,
  amountCents: number,
  accountId: number,
  frequency: Frequency,
  dueDate: string,
): Promise<void> {
  validDate(dueDate);
  if (!description.trim()) throw new Error('Inserisci la descrizione della spesa.');
  const [, month, day] = dueDate.split('-').map(Number);
  await db.runAsync(
    `INSERT INTO recurrences (description, amount_cents, account_id, frequency, next_due_date, anchor_day, anchor_month)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    description.trim(), amountCents, accountId, frequency, dueDate, day, month,
  );
}

export async function updateRecurrence(
  db: SQLiteDatabase,
  id: number,
  description: string,
  amountCents: number,
  accountId: number,
  frequency: Frequency,
  dueDate: string,
): Promise<void> {
  validDate(dueDate);
  if (!description.trim()) throw new Error('Inserisci la descrizione della spesa.');
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Inserisci un importo valido.');
  const account = await db.getFirstAsync<{ id: number }>('SELECT id FROM accounts WHERE id = ? AND closed_at IS NULL', accountId);
  if (!account) throw new Error('Scegli un conto attivo.');
  const confirmed = await db.getFirstAsync<{ last_due_date: string | null }>(
    'SELECT MAX(recurrence_due_date) AS last_due_date FROM movements WHERE recurrence_id = ?', id,
  );
  if (confirmed?.last_due_date && dueDate <= confirmed.last_due_date) {
    throw new Error('Scegli una scadenza successiva all’ultima già confermata.');
  }
  const [, month, day] = dueDate.split('-').map(Number);
  const result = await db.runAsync(
    `UPDATE recurrences SET description = ?, amount_cents = ?, account_id = ?, frequency = ?, next_due_date = ?,
      anchor_day = ?, anchor_month = ? WHERE id = ?`,
    description.trim(), amountCents, accountId, frequency, dueDate, day, month, id,
  );
  if (result.changes === 0) throw new Error('Ricorrenza non disponibile.');
}

export async function confirmRecurrence(db: SQLiteDatabase, id: number): Promise<void> {
  await db.withTransactionAsync(async () => {
    const item = await db.getFirstAsync<Recurrence>('SELECT * FROM recurrences WHERE id = ? AND active = 1', id);
    if (!item) throw new Error('Spesa ricorrente non disponibile.');
    if (item.next_due_date > today()) throw new Error('Questa spesa non è ancora in scadenza.');
    await db.runAsync(
      `INSERT INTO movements (kind, amount_cents, date, description, from_account_id, recurrence_id, recurrence_due_date)
       VALUES ('expense', ?, ?, ?, ?, ?, ?)`,
      item.amount_cents, item.next_due_date, item.description, item.account_id, item.id, item.next_due_date,
    );
    await db.runAsync('UPDATE recurrences SET next_due_date = ? WHERE id = ?',
      nextDue(item.next_due_date, item.frequency, item.anchor_day, item.anchor_month), id);
  });
}

export async function setRecurrenceActive(db: SQLiteDatabase, id: number, active: boolean): Promise<void> {
  await db.runAsync('UPDATE recurrences SET active = ? WHERE id = ?', active ? 1 : 0, id);
}
