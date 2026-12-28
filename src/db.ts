import type { SQLiteDatabase } from 'expo-sqlite';

export type AccountGroup = { id: number; name: string };
export type AccountType = 'debit' | 'credit' | 'cash';
export type PendingTransfer = {
  id: number; amount_cents: number; sent_date: string; description: string;
  from_account_id: number; to_account_id: number; from_name: string; to_name: string;
};
export type Account = { id: number; name: string; group_id: number | null; label: string; opening_cents: number; balance_cents: number; credit_limit_cents: number | null; type: AccountType };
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
  obligation_id: number | null;
};
export type ObligationKind = 'credit' | 'debt';
export type Obligation = {
  id: number;
  kind: ObligationKind;
  person: string;
  amount_cents: number;
  paid_cents: number;
  remaining_cents: number;
  description: string;
  date: string;
  due_date: string | null;
  initial_movement_id: number | null;
  initial_account_name: string | null;
};
export type ObligationPayment = {
  id: number;
  obligation_id: number;
  amount_cents: number;
  date: string;
  account_id: number | null;
  account_name: string | null;
  movement_id: number | null;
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

export function parseSignedCents(value: string): number {
  const normalized = value.trim().replace('−', '-');
  const negative = normalized.startsWith('-');
  const cents = parseCents(negative ? normalized.slice(1) : normalized, true);
  return negative ? -cents : cents;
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
    CREATE TABLE IF NOT EXISTS account_groups (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL COLLATE NOCASE,
      group_id INTEGER REFERENCES account_groups(id),
      opening_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_cents >= 0),
      opening_debt_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_debt_cents >= 0),
      credit_limit_cents INTEGER CHECK (credit_limit_cents > 0),
      is_cash INTEGER NOT NULL DEFAULT 0 CHECK (is_cash IN (0, 1) AND (is_cash = 0 OR credit_limit_cents IS NULL)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at TEXT,
      UNIQUE (group_id, name)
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
    CREATE TABLE IF NOT EXISTS pending_transfers (
      id INTEGER PRIMARY KEY,
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      sent_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      from_account_id INTEGER NOT NULL REFERENCES accounts(id),
      to_account_id INTEGER NOT NULL REFERENCES accounts(id),
      CHECK (from_account_id <> to_account_id)
    );
    CREATE TABLE IF NOT EXISTS obligations (
      id INTEGER PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('credit', 'debt')),
      person TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      description TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL,
      due_date TEXT,
      initial_movement_id INTEGER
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
      obligation_id INTEGER REFERENCES obligations(id),
      CHECK (
        (kind = 'income' AND from_account_id IS NULL AND to_account_id IS NOT NULL) OR
        (kind = 'expense' AND from_account_id IS NOT NULL AND to_account_id IS NULL) OR
        (kind = 'transfer' AND from_account_id IS NOT NULL AND to_account_id IS NOT NULL AND from_account_id != to_account_id)
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS unique_recurrence_occurrence
      ON movements(recurrence_id, recurrence_due_date)
      WHERE recurrence_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS obligation_payments (
      id INTEGER PRIMARY KEY NOT NULL,
      obligation_id INTEGER NOT NULL REFERENCES obligations(id),
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      date TEXT NOT NULL,
      account_id INTEGER REFERENCES accounts(id),
      movement_id INTEGER REFERENCES movements(id)
    );
  `);
  const accountColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(accounts)');
  if (!accountColumns.some(column => column.name === 'credit_limit_cents')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN credit_limit_cents INTEGER CHECK (credit_limit_cents > 0)');
  }
  if (!accountColumns.some(column => column.name === 'is_cash')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN is_cash INTEGER NOT NULL DEFAULT 0 CHECK (is_cash IN (0, 1) AND (is_cash = 0 OR credit_limit_cents IS NULL))');
  }
  if (!accountColumns.some(column => column.name === 'group_id')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN group_id INTEGER REFERENCES account_groups(id)');
  }
  if (!accountColumns.some(column => column.name === 'closed_at')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN closed_at TEXT');
  }
  if (!accountColumns.some(column => column.name === 'opening_debt_cents')) {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN opening_debt_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_debt_cents >= 0)');
  }
  const movementColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(movements)');
  if (!movementColumns.some(column => column.name === 'obligation_id')) {
    await db.execAsync('ALTER TABLE movements ADD COLUMN obligation_id INTEGER REFERENCES obligations(id)');
  }
}

export function loadAccountGroups(db: SQLiteDatabase): Promise<AccountGroup[]> {
  return db.getAllAsync<AccountGroup>('SELECT id, name FROM account_groups ORDER BY name');
}

export async function addAccountGroup(db: SQLiteDatabase, name: string, subName: string, opening: number, creditLimit: number | null = null, isCash = false): Promise<void> {
  if (!name.trim()) throw new Error('Inserisci il nome del conto.');
  await db.withTransactionAsync(async () => {
    const result = await db.runAsync('INSERT INTO account_groups (name) VALUES (?)', name.trim());
    await addAccount(db, subName, opening, result.lastInsertRowId, creditLimit, isCash);
  });
}

export async function loadAccounts(db: SQLiteDatabase): Promise<Account[]> {
  return db.getAllAsync<Account>(`
    SELECT a.id, a.name, a.group_id, a.credit_limit_cents, COALESCE(g.name || ' - ', '') || a.name AS label,
      CASE WHEN a.credit_limit_cents IS NOT NULL THEN 'credit' WHEN a.is_cash = 1 THEN 'cash' ELSE 'debit' END AS type,
      a.opening_cents - a.opening_debt_cents AS opening_cents,
      a.opening_cents - a.opening_debt_cents + COALESCE(SUM(CASE WHEN m.to_account_id = a.id THEN m.amount_cents ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN m.from_account_id = a.id THEN m.amount_cents ELSE 0 END), 0) AS balance_cents
    FROM accounts a LEFT JOIN movements m ON m.to_account_id = a.id OR m.from_account_id = a.id
    LEFT JOIN account_groups g ON g.id = a.group_id
    WHERE a.closed_at IS NULL
    GROUP BY a.id ORDER BY a.name COLLATE NOCASE
  `);
}

export async function syncCreditCard(db: SQLiteDatabase, id: number, limit: number, available: number): Promise<void> {
  if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isSafeInteger(available)) {
    throw new Error('Controlla il plafond e il credito residuo.');
  }
  await db.withTransactionAsync(async () => {
    const account = (await loadAccounts(db)).find(item => item.id === id);
    if (!account) throw new Error('Sottoconto non disponibile.');
    if (account.credit_limit_cents === null) throw new Error('Il sottoconto non è una carta di credito.');
    const targetBalance = available - limit;
    const opening = targetBalance - (account.balance_cents - account.opening_cents);
    if (!Number.isSafeInteger(targetBalance) || !Number.isSafeInteger(opening)) throw new Error('Importo non valido.');
    await db.runAsync(
      'UPDATE accounts SET credit_limit_cents = ?, opening_cents = ?, opening_debt_cents = ? WHERE id = ?',
      limit, Math.max(0, opening), Math.max(0, -opening), id,
    );
  });
}

export async function loadMovements(db: SQLiteDatabase): Promise<Movement[]> {
  return db.getAllAsync<Movement>(`
    SELECT m.id, m.kind, m.amount_cents, m.date, m.description, m.from_account_id, m.to_account_id,
      m.recurrence_id, m.recurrence_due_date, m.obligation_id,
      COALESCE(sg.name || ' - ', '') || source.name AS from_name,
      COALESCE(dg.name || ' - ', '') || destination.name AS to_name
    FROM movements m
    LEFT JOIN accounts source ON source.id = m.from_account_id
    LEFT JOIN accounts destination ON destination.id = m.to_account_id
    LEFT JOIN account_groups sg ON sg.id = source.group_id
    LEFT JOIN account_groups dg ON dg.id = destination.group_id
    ORDER BY m.date DESC, m.id DESC
  `);
}

export async function loadRecurrences(db: SQLiteDatabase): Promise<Recurrence[]> {
  return db.getAllAsync<Recurrence>(`
    SELECT r.*, COALESCE(g.name || ' - ', '') || a.name AS account_name FROM recurrences r
    JOIN accounts a ON a.id = r.account_id
    LEFT JOIN account_groups g ON g.id = a.group_id
    WHERE a.closed_at IS NULL
    ORDER BY r.active DESC, r.next_due_date, r.id
  `);
}

export async function loadObligations(db: SQLiteDatabase): Promise<Obligation[]> {
  return db.getAllAsync<Obligation>(`
    SELECT o.*, COALESCE(g.name || ' - ', '') || a.name AS initial_account_name, COALESCE(SUM(p.amount_cents), 0) AS paid_cents,
      o.amount_cents - COALESCE(SUM(p.amount_cents), 0) AS remaining_cents
    FROM obligations o LEFT JOIN obligation_payments p ON p.obligation_id = o.id
    LEFT JOIN movements initial_movement ON initial_movement.id = o.initial_movement_id
    LEFT JOIN accounts a ON a.id = COALESCE(initial_movement.from_account_id, initial_movement.to_account_id)
    LEFT JOIN account_groups g ON g.id = a.group_id
    GROUP BY o.id
    ORDER BY (o.amount_cents - COALESCE(SUM(p.amount_cents), 0) > 0) DESC,
      o.due_date IS NULL, o.due_date, o.id DESC
  `);
}

export async function loadObligationPayments(db: SQLiteDatabase, obligationId: number): Promise<ObligationPayment[]> {
  return db.getAllAsync<ObligationPayment>(`
    SELECT p.*, COALESCE(g.name || ' - ', '') || a.name AS account_name FROM obligation_payments p
    LEFT JOIN accounts a ON a.id = p.account_id
    LEFT JOIN account_groups g ON g.id = a.group_id
    WHERE p.obligation_id = ? ORDER BY p.date DESC, p.id DESC
  `, obligationId);
}

async function requireActiveAccount(db: SQLiteDatabase, accountId: number): Promise<void> {
  const account = await db.getFirstAsync<{ id: number }>(
    'SELECT id FROM accounts WHERE id = ? AND closed_at IS NULL', accountId,
  );
  if (!account) throw new Error('Scegli un conto attivo.');
}

export async function addObligation(
  db: SQLiteDatabase, kind: ObligationKind, person: string, amountCents: number,
  description: string, date: string, dueDate: string | null, accountId: number | null,
): Promise<void> {
  validDate(date);
  if (dueDate) validDate(dueDate);
  if (kind !== 'credit' && kind !== 'debt') throw new Error('Scegli debito o credito.');
  if (!person.trim()) throw new Error('Inserisci il nome della persona.');
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Inserisci un importo valido.');
  await db.withTransactionAsync(async () => {
    if (accountId !== null) await requireActiveAccount(db, accountId);
    await db.runAsync(
      'INSERT INTO obligations (kind, person, amount_cents, description, date, due_date) VALUES (?, ?, ?, ?, ?, ?)',
      kind, person.trim(), amountCents, description.trim(), date, dueDate,
    );
    const inserted = await db.getFirstAsync<{ id: number }>('SELECT last_insert_rowid() AS id');
    const obligationId = inserted!.id;
    if (accountId !== null) {
      await db.runAsync(
        `INSERT INTO movements (kind, amount_cents, date, description, from_account_id, to_account_id, obligation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        kind === 'credit' ? 'expense' : 'income', amountCents, date,
        kind === 'credit' ? `Prestito a ${person.trim()}` : `Prestito da ${person.trim()}`,
        kind === 'credit' ? accountId : null, kind === 'debt' ? accountId : null, obligationId,
      );
      const insertedMovement = await db.getFirstAsync<{ id: number }>('SELECT last_insert_rowid() AS id');
      await db.runAsync('UPDATE obligations SET initial_movement_id = ? WHERE id = ?', insertedMovement!.id, obligationId);
    }
  });
}

export async function payObligation(
  db: SQLiteDatabase, obligationId: number, amountCents: number, date: string, accountId: number | null,
): Promise<void> {
  validDate(date);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Inserisci un importo valido.');
  await db.withTransactionAsync(async () => {
    const obligation = (await loadObligations(db)).find(item => item.id === obligationId);
    if (!obligation) throw new Error('Debito o credito non disponibile.');
    if (amountCents > obligation.remaining_cents) throw new Error('L’importo supera il saldo ancora aperto.');
    if (accountId !== null) await requireActiveAccount(db, accountId);
    let movementId: number | null = null;
    if (accountId !== null) {
      await db.runAsync(
        `INSERT INTO movements (kind, amount_cents, date, description, from_account_id, to_account_id, obligation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        obligation.kind === 'credit' ? 'income' : 'expense', amountCents, date,
        obligation.kind === 'credit' ? `Rimborso da ${obligation.person}` : `Rimborso a ${obligation.person}`,
        obligation.kind === 'debt' ? accountId : null,
        obligation.kind === 'credit' ? accountId : null, obligationId,
      );
      movementId = (await db.getFirstAsync<{ id: number }>('SELECT last_insert_rowid() AS id'))!.id;
    }
    await db.runAsync(
      'INSERT INTO obligation_payments (obligation_id, amount_cents, date, account_id, movement_id) VALUES (?, ?, ?, ?, ?)',
      obligationId, amountCents, date, accountId, movementId,
    );
  });
}

export async function updateObligation(
  db: SQLiteDatabase, obligationId: number, person: string, amountCents: number,
  description: string, date: string, dueDate: string | null,
): Promise<void> {
  validDate(date);
  if (dueDate) validDate(dueDate);
  if (!person.trim()) throw new Error('Inserisci il nome della persona.');
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('Inserisci un importo valido.');
  await db.withTransactionAsync(async () => {
    const obligation = (await loadObligations(db)).find(item => item.id === obligationId);
    if (!obligation) throw new Error('Debito o credito non disponibile.');
    if (amountCents < obligation.paid_cents) throw new Error('L’importo totale non può essere inferiore ai rimborsi già registrati.');
    const closedMovement = await db.getFirstAsync<{ id: number }>(`
      SELECT m.id FROM movements m
      LEFT JOIN accounts source ON source.id = m.from_account_id
      LEFT JOIN accounts destination ON destination.id = m.to_account_id
      WHERE m.obligation_id = ? AND (source.closed_at IS NOT NULL OR destination.closed_at IS NOT NULL)
      LIMIT 1
    `, obligationId);
    if (closedMovement) throw new Error('Non puoi modificare una voce collegata a un conto chiuso.');
    if (obligation.initial_movement_id !== null) {
      const initial = await db.getFirstAsync<{ account_id: number }>(`
        SELECT COALESCE(from_account_id, to_account_id) AS account_id
        FROM movements WHERE id = ?
      `, obligation.initial_movement_id);
      if (!initial) throw new Error('Movimento iniziale non disponibile.');
      await requireActiveAccount(db, initial.account_id);
      await db.runAsync(
        'UPDATE movements SET amount_cents = ?, date = ?, description = ? WHERE id = ?',
        amountCents, date,
        obligation.kind === 'credit' ? `Prestito a ${person.trim()}` : `Prestito da ${person.trim()}`,
        obligation.initial_movement_id,
      );
    }
    await db.runAsync(
      'UPDATE obligations SET person = ?, amount_cents = ?, description = ?, date = ?, due_date = ? WHERE id = ?',
      person.trim(), amountCents, description.trim(), date, dueDate, obligationId,
    );
    await db.runAsync(
      `UPDATE movements SET description = CASE WHEN id = ? THEN ? ELSE ? END WHERE obligation_id = ?`,
      obligation.initial_movement_id,
      obligation.kind === 'credit' ? `Prestito a ${person.trim()}` : `Prestito da ${person.trim()}`,
      obligation.kind === 'credit' ? `Rimborso da ${person.trim()}` : `Rimborso a ${person.trim()}`,
      obligationId,
    );
  });
}

export async function deleteObligationPayment(db: SQLiteDatabase, paymentId: number): Promise<void> {
  await db.withTransactionAsync(async () => {
    const payment = await db.getFirstAsync<ObligationPayment>(
      'SELECT * FROM obligation_payments WHERE id = ?', paymentId,
    );
    if (!payment) throw new Error('Rimborso non disponibile.');
    if (payment.account_id !== null) await requireActiveAccount(db, payment.account_id);
    await db.runAsync('DELETE FROM obligation_payments WHERE id = ?', paymentId);
    if (payment.movement_id !== null) await db.runAsync('DELETE FROM movements WHERE id = ?', payment.movement_id);
  });
}

export async function deleteObligation(db: SQLiteDatabase, obligationId: number): Promise<void> {
  await db.withTransactionAsync(async () => {
    const obligation = await db.getFirstAsync<{ id: number }>('SELECT id FROM obligations WHERE id = ?', obligationId);
    if (!obligation) throw new Error('Debito o credito non disponibile.');
    const closedMovement = await db.getFirstAsync<{ id: number }>(`
      SELECT m.id FROM movements m
      LEFT JOIN accounts source ON source.id = m.from_account_id
      LEFT JOIN accounts destination ON destination.id = m.to_account_id
      WHERE m.obligation_id = ? AND (source.closed_at IS NOT NULL OR destination.closed_at IS NOT NULL)
      LIMIT 1
    `, obligationId);
    if (closedMovement) throw new Error('Non puoi eliminare una voce collegata a un conto chiuso.');
    await db.runAsync('DELETE FROM obligation_payments WHERE obligation_id = ?', obligationId);
    await db.runAsync('DELETE FROM movements WHERE obligation_id = ?', obligationId);
    await db.runAsync('DELETE FROM obligations WHERE id = ?', obligationId);
  });
}

export async function wipeAllData(db: SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM obligation_payments');
    await db.runAsync('DELETE FROM movements');
    await db.runAsync('DELETE FROM recurrences');
    await db.runAsync('DELETE FROM obligations');
    await db.runAsync('DELETE FROM pending_transfers');
    await db.runAsync('DELETE FROM accounts');
    await db.runAsync('DELETE FROM account_groups');
  });
}

export async function addAccount(db: SQLiteDatabase, name: string, openingCents: number, groupId: number | null = null, creditLimit: number | null = null, isCash = false): Promise<void> {
  if (!name.trim()) throw new Error('Inserisci il nome del conto.');
  if (!Number.isSafeInteger(openingCents)) throw new Error('Inserisci un saldo iniziale valido.');
  await db.runAsync(
    'INSERT INTO accounts (name, opening_cents, opening_debt_cents, group_id, credit_limit_cents, is_cash) VALUES (?, ?, ?, ?, ?, ?)',
    name.trim(), Math.max(0, openingCents), Math.max(0, -openingCents), groupId, creditLimit, isCash ? 1 : 0,
  );
}

export async function closeAccount(db: SQLiteDatabase, id: number, targetId: number | null): Promise<void> {
  if (id === targetId) throw new Error('Scegli un conto diverso.');
  await db.withTransactionAsync(async () => {
    const pending = await db.getFirstAsync(
      'SELECT id FROM pending_transfers WHERE from_account_id = ? OR to_account_id = ? LIMIT 1', id, id,
    );
    if (pending) throw new Error('Registra o annulla i trasferimenti pendenti prima di chiudere il sottoconto.');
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

export function loadPendingTransfers(db: SQLiteDatabase): Promise<PendingTransfer[]> {
  return db.getAllAsync<PendingTransfer>(`
    SELECT p.*, COALESCE(sg.name || ' - ', '') || source.name AS from_name,
      COALESCE(dg.name || ' - ', '') || destination.name AS to_name
    FROM pending_transfers p
    JOIN accounts source ON source.id = p.from_account_id
    JOIN accounts destination ON destination.id = p.to_account_id
    LEFT JOIN account_groups sg ON sg.id = source.group_id
    LEFT JOIN account_groups dg ON dg.id = destination.group_id
    ORDER BY p.sent_date, p.id
  `);
}

export async function addPendingTransfer(db: SQLiteDatabase, amount: number, date: string, description: string, from: number, to: number): Promise<void> {
  validDate(date);
  if (date > today()) throw new Error('La data di invio non può essere futura.');
  if (from === to) throw new Error('Scegli due sottoconti diversi.');
  const result = await db.runAsync(`
    INSERT INTO pending_transfers (amount_cents, sent_date, description, from_account_id, to_account_id)
    SELECT ?, ?, ?, source.id, destination.id FROM accounts source, accounts destination
    WHERE source.id = ? AND destination.id = ? AND source.closed_at IS NULL AND destination.closed_at IS NULL
  `, amount, date, description.trim(), from, to);
  if (!result.changes) throw new Error('Uno dei due sottoconti non è disponibile.');
}

export async function settlePendingTransfer(db: SQLiteDatabase, id: number, arrivalDate: string): Promise<void> {
  validDate(arrivalDate);
  await db.withTransactionAsync(async () => {
    const transfer = await db.getFirstAsync<PendingTransfer>('SELECT * FROM pending_transfers WHERE id = ?', id);
    if (!transfer) throw new Error('Il trasferimento non è più in attesa.');
    if (arrivalDate < transfer.sent_date || arrivalDate > today()) {
      throw new Error('Scegli una data di arrivo tra la data di invio e oggi.');
    }
    await addMovement(db, 'transfer', transfer.amount_cents, arrivalDate, transfer.description,
      transfer.from_account_id, transfer.to_account_id);
    await db.runAsync('DELETE FROM pending_transfers WHERE id = ?', id);
  });
}

export async function cancelPendingTransfer(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM pending_transfers WHERE id = ?', id);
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
    kind, amountCents, date, description.trim(), fromId, toId,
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
  if (item.obligation_id !== null) {
    throw new Error('Gestisci questo movimento dalla sezione Debiti e crediti.');
  }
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
    input.kind, input.amount_cents, input.date, input.description.trim(),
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

export async function confirmRecurrence(db: SQLiteDatabase, id: number, expectedDate?: string): Promise<void> {
  await db.withTransactionAsync(async () => {
    const item = await db.getFirstAsync<Recurrence>('SELECT * FROM recurrences WHERE id = ? AND active = 1', id);
    if (!item) throw new Error('Spesa ricorrente non disponibile.');
    if (expectedDate && item.next_due_date !== expectedDate) throw new Error('La scadenza è già cambiata. Riapri la ricorrenza.');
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
