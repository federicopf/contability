import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  addAccount, addMovement, addObligation, addRecurrence, closeAccount, confirmRecurrence,
  deleteMovement, deleteObligation, deleteObligationPayment, initialize, loadAccounts,
  loadMovements, loadObligationPayments, loadObligations, loadRecurrences,
  parseSignedCents, payObligation, today, updateMovement, updateObligation, updateRecurrence, wipeAllData,
} from '../src/db.ts';

function createAdapter() {
  const sqlite = new DatabaseSync(':memory:');
  return {
    execAsync: async sql => sqlite.exec(sql),
    runAsync: async (sql, ...params) => sqlite.prepare(sql).run(...params),
    getAllAsync: async (sql, ...params) => sqlite.prepare(sql).all(...params),
    getFirstAsync: async (sql, ...params) => sqlite.prepare(sql).get(...params) ?? null,
    withTransactionAsync: async task => {
      sqlite.exec('BEGIN');
      try {
        await task();
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

const db = createAdapter();
assert.equal(parseSignedCents('-125,50'), -12550);
assert.equal(parseSignedCents('0'), 0);
assert.equal(parseSignedCents('42,70'), 4270);
assert.throws(() => parseSignedCents('--10'), /valido/);
await initialize(db);
await addAccount(db, 'Conto A', 10000);
await addAccount(db, 'Conto B', 2000);
await addRecurrence(db, 'Affitto', 3000, 1, 'monthly', today());
await closeAccount(db, 1, 2);

let accounts = await loadAccounts(db);
assert.deepEqual(accounts.map(item => [item.name, item.balance_cents]), [['Conto B', 12000]]);
assert.equal((await loadRecurrences(db))[0].account_id, 2);
assert.equal((await loadMovements(db))[0].kind, 'transfer');
const closureMovementId = (await loadMovements(db))[0].id;
await assert.rejects(() => deleteMovement(db, closureMovementId), /conto chiuso/);

await addAccount(db, 'Conto A', 0);
await addMovement(db, 'expense', 5000, today(), 'Spesa', 3, null);
await assert.rejects(() => closeAccount(db, 3, null), /Scegli un conto/);
await closeAccount(db, 3, 2);
accounts = await loadAccounts(db);
assert.equal(accounts.find(item => item.name === 'Conto B')?.balance_cents, 7000);

await addAccount(db, 'Conto C', 0);
await addRecurrence(db, 'Abbonamento', 1000, 4, 'monthly', today());
await closeAccount(db, 4, null);
assert.equal((await loadRecurrences(db)).some(item => item.description === 'Abbonamento'), false);
assert.equal((await db.getFirstAsync('SELECT active FROM recurrences WHERE description = ?', 'Abbonamento')).active, 0);

const oldDb = createAdapter();
await oldDb.execAsync('CREATE TABLE accounts (id INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL UNIQUE, opening_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
await oldDb.execAsync("INSERT INTO accounts (name, opening_cents) VALUES ('Esistente', 5000)");
await initialize(oldDb);
const columns = await oldDb.getAllAsync('PRAGMA table_info(accounts)');
assert.equal(columns.some(column => column.name === 'closed_at'), true);
assert.equal(columns.some(column => column.name === 'opening_debt_cents'), true);
assert.equal((await loadAccounts(oldDb))[0].balance_cents, 5000);

const migrationDb = createAdapter();
await migrationDb.execAsync(`
  CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
    opening_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_cents >= 0),
    opening_debt_cents INTEGER NOT NULL DEFAULT 0, closed_at TEXT, created_at TEXT);
  CREATE TABLE movements (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', from_account_id INTEGER,
    to_account_id INTEGER, recurrence_id INTEGER, recurrence_due_date TEXT);
  INSERT INTO accounts (id, name, opening_cents) VALUES (1, 'Vecchio conto', 10000);
  INSERT INTO movements (kind, amount_cents, date, description, from_account_id)
    VALUES ('expense', 1000, '2026-12-01', 'Spesa esistente', 1);
`);
await initialize(migrationDb);
assert.equal((await migrationDb.getAllAsync('PRAGMA table_info(movements)'))
  .some(column => column.name === 'obligation_id'), true);
assert.equal((await loadAccounts(migrationDb))[0].balance_cents, 9000);
assert.equal((await loadMovements(migrationDb))[0].obligation_id, null);

const cardDb = createAdapter();
await initialize(cardDb);
await addAccount(cardDb, 'Banca', 100000);
await addAccount(cardDb, 'Carta', -20000);
assert.deepEqual((await loadAccounts(cardDb)).map(item => [item.name, item.opening_cents, item.balance_cents]),
  [['Banca', 100000, 100000], ['Carta', -20000, -20000]]);
await addMovement(cardDb, 'expense', 5000, today(), 'Acquisto', 2, null);
await addMovement(cardDb, 'transfer', 25000, today(), '', 1, 2);
assert.deepEqual((await loadAccounts(cardDb)).map(item => [item.name, item.balance_cents]),
  [['Banca', 75000], ['Carta', 0]]);

const editDb = createAdapter();
await initialize(editDb);
await addAccount(editDb, 'A', 10000);
await addAccount(editDb, 'B', 5000);
await addMovement(editDb, 'expense', 1000, today(), 'Spesa', 1, null);
let movement = (await loadMovements(editDb))[0];
await updateMovement(editDb, movement.id, {
  kind: 'expense', amount_cents: 2500, date: today(), description: 'Correzione',
  from_account_id: 2, to_account_id: null,
});
assert.equal((await loadAccounts(editDb)).find(item => item.name === 'B')?.balance_cents, 2500);
await deleteMovement(editDb, movement.id);
assert.equal((await loadAccounts(editDb)).find(item => item.name === 'B')?.balance_cents, 5000);

const loanDb = createAdapter();
await initialize(loanDb);
await addAccount(loanDb, 'Banca', 100000);
await addObligation(loanDb, 'credit', 'Luca', 20000, 'Prestito', today(), null, 1);
let credit = (await loadObligations(loanDb))[0];
assert.equal(credit.remaining_cents, 20000);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 80000);
await assert.rejects(() => deleteMovement(loanDb, credit.initial_movement_id), /Debiti e crediti/);
await payObligation(loanDb, credit.id, 5000, today(), 1);
credit = (await loadObligations(loanDb))[0];
assert.deepEqual([credit.paid_cents, credit.remaining_cents], [5000, 15000]);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 85000);
await assert.rejects(() => payObligation(loanDb, credit.id, 20000, today(), 1), /supera/);
const payment = (await loadObligationPayments(loanDb, credit.id))[0];
await deleteObligationPayment(loanDb, payment.id);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 80000);
await updateObligation(loanDb, credit.id, 'Luca B.', 25000, 'Prestito corretto', today(), '2027-01-31');
assert.equal((await loadObligations(loanDb))[0].remaining_cents, 25000);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 75000);
assert.equal((await loadMovements(loanDb))[0].description, 'Prestito a Luca B.');
await deleteObligation(loanDb, credit.id);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 100000);
assert.equal((await loadObligations(loanDb)).length, 0);
await addObligation(loanDb, 'debt', 'Marta', 30000, '', today(), null, null);
const debt = (await loadObligations(loanDb))[0];
await payObligation(loanDb, debt.id, 30000, today(), null);
assert.equal((await loadObligations(loanDb))[0].remaining_cents, 0);
assert.equal((await loadAccounts(loanDb))[0].balance_cents, 100000);
await addRecurrence(loanDb, 'Affitto test', 1000, 1, 'monthly', today());
await addMovement(loanDb, 'expense', 2000, today(), 'Spesa test', 1, null);
await wipeAllData(loanDb);
for (const table of ['accounts', 'movements', 'recurrences', 'obligations', 'obligation_payments']) {
  assert.equal((await loanDb.getFirstAsync(`SELECT COUNT(*) AS count FROM ${table}`)).count, 0);
}
await addAccount(loanDb, 'Nuovo inizio', 0);
assert.equal((await loadAccounts(loanDb))[0].name, 'Nuovo inizio');

await addMovement(editDb, 'transfer', 4000, today(), '', 1, 2);
movement = (await loadMovements(editDb))[0];
await updateMovement(editDb, movement.id, {
  kind: 'transfer', amount_cents: 3000, date: today(), description: '',
  from_account_id: 2, to_account_id: 1,
});
assert.equal((await loadAccounts(editDb)).find(item => item.name === 'A')?.balance_cents, 13000);
await deleteMovement(editDb, movement.id);
assert.equal((await loadAccounts(editDb)).find(item => item.name === 'A')?.balance_cents, 10000);

await addRecurrence(editDb, 'Vecchia', 1000, 1, 'weekly', today());
const recurrenceId = (await loadRecurrences(editDb))[0].id;
await updateRecurrence(editDb, recurrenceId, 'Nuova', 1200, 2, 'monthly', today());
let recurrence = (await loadRecurrences(editDb))[0];
assert.deepEqual([recurrence.description, recurrence.amount_cents, recurrence.account_id, recurrence.frequency],
  ['Nuova', 1200, 2, 'monthly']);
await confirmRecurrence(editDb, recurrenceId);
await assert.rejects(() => updateRecurrence(editDb, recurrenceId, 'Nuova', 1200, 2, 'monthly', today()),
  /già confermata/);
movement = (await loadMovements(editDb))[0];
await deleteMovement(editDb, movement.id);
recurrence = (await loadRecurrences(editDb))[0];
assert.equal(recurrence.next_due_date, today());
assert.equal((await loadAccounts(editDb)).find(item => item.name === 'B')?.balance_cents, 5000);

console.log('Verifica SQLite completata: conti, movimenti, ricorrenze, debiti, crediti e reset.');
