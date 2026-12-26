import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  Account, Frequency, Movement, Recurrence, addAccount, addMovement, addRecurrence, closeAccount,
  confirmRecurrence, deleteMovement, loadAccounts, loadMovements, loadRecurrences, parseCents,
  setRecurrenceActive, today, updateMovement, updateRecurrence,
} from './db';
import { DateField, DescriptionField, SelectField, formatDate } from './components/EntryFields';

type Tab = 'home' | 'accounts' | 'recurrences';
const euro = (cents: number) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100);
const frequencyLabel: Record<Frequency, string> = { weekly: 'Settimanale', monthly: 'Mensile', yearly: 'Annuale' };

function Button({ label, onPress, disabled = false, secondary = false }: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={disabled}
    style={[styles.button, secondary && styles.secondaryButton, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, secondary && styles.secondaryButtonText]}>{label}</Text>
  </Pressable>;
}

function QuickAction({ label, symbol, onPress, disabled = false }: {
  label: string; symbol: string; onPress: () => void; disabled?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
    style={[styles.quickAction, disabled && styles.disabled]}>
    <Text style={styles.quickSymbol}>{symbol}</Text>
    <Text style={styles.quickLabel}>{label}</Text>
  </Pressable>;
}

function Field({ label, value, onChangeText, numeric = false, placeholder }: {
  label: string; value: string; onChangeText: (value: string) => void; numeric?: boolean; placeholder?: string;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder}
      keyboardType={numeric ? 'decimal-pad' : 'default'} style={styles.input}
      placeholderTextColor="#8b939f" />
  </View>;
}

function Choices<T extends string>({ choices, value, onChange }: {
  choices: { value: T; label: string }[]; value: T; onChange: (value: T) => void;
}) {
  return <View style={styles.choices}>{choices.map(choice =>
    <Pressable key={choice.value} onPress={() => onChange(choice.value)}
      style={[styles.choice, value === choice.value && styles.choiceSelected]}>
      <Text style={[styles.choiceText, value === choice.value && styles.choiceTextSelected]}>{choice.label}</Text>
    </Pressable>,
  )}</View>;
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return <View style={styles.detailLine}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text style={styles.detailValue}>{value}</Text>
  </View>;
}

function MovementRow({ item, accountId, onPress }: { item: Movement; accountId?: number; onPress?: () => void }) {
  const transferOut = item.kind === 'transfer' && accountId === item.from_account_id;
  const transferIn = item.kind === 'transfer' && accountId === item.to_account_id;
  const sign = item.kind === 'expense' || transferOut ? '−' : item.kind === 'income' || transferIn ? '+' : '';
  return <Pressable style={styles.row} onPress={onPress} disabled={!onPress}
    accessibilityRole={onPress ? 'button' : undefined} accessibilityHint={onPress ? 'Modifica movimento' : undefined}>
    <View style={[styles.movementBadge, item.kind === 'expense' ? styles.expenseBadge : item.kind === 'income' ? styles.incomeBadge : styles.transferBadge]}>
      <Text style={[styles.movementBadgeText, item.kind === 'expense' ? styles.expenseBadgeText : styles.incomeBadgeText]}>
        {item.kind === 'expense' ? '−' : item.kind === 'income' ? '+' : '↔'}
      </Text>
    </View>
    <View style={styles.rowMain}>
      <Text style={styles.rowTitle}>{item.kind === 'transfer' ? 'Trasferimento' : item.description || (item.kind === 'income' ? 'Entrata' : 'Uscita')}</Text>
      <Text style={styles.muted}>{formatDate(item.date)} · {item.kind === 'transfer'
        ? `${item.from_name} → ${item.to_name}`
        : item.kind === 'income' ? item.to_name : item.from_name}</Text>
    </View>
    <Text style={[styles.rowAmount, sign === '−' && styles.negative]}>{sign}{euro(item.amount_cents)}</Text>
    {onPress && <Text style={styles.rowChevron}>›</Text>}
  </Pressable>;
}

export default function FinanceApp() {
  const db = useSQLiteContext();
  const [tab, setTab] = useState<Tab>('home');
  const contentRef = useRef<ScrollViewInstance>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [recurrences, setRecurrences] = useState<Recurrence[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [nextAccounts, nextMovements, nextRecurrences] = await Promise.all([
      loadAccounts(db), loadMovements(db), loadRecurrences(db),
    ]);
    setAccounts(nextAccounts);
    setMovements(nextMovements);
    setRecurrences(nextRecurrences);
    setLoading(false);
  }, [db]);

  useEffect(() => { refresh().catch(error => Alert.alert('Errore di lettura', String(error))); }, [refresh]);

  const run = async (action: () => Promise<void>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    try { await action(); await refresh(); after?.(); }
    catch (error) { Alert.alert('Operazione non riuscita', error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const [accountName, setAccountName] = useState('');
  const [opening, setOpening] = useState('0');
  const [openingSign, setOpeningSign] = useState<'positive' | 'negative'>('positive');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [movementOpen, setMovementOpen] = useState(false);
  const [editingMovementId, setEditingMovementId] = useState<number | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [showAllAccountMovements, setShowAllAccountMovements] = useState(false);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [recurrenceMode, setRecurrenceMode] = useState<'form' | 'details'>('form');
  const [selectedRecurrenceId, setSelectedRecurrenceId] = useState<number | null>(null);
  const [editingRecurrenceId, setEditingRecurrenceId] = useState<number | null>(null);
  const [kind, setKind] = useState<Movement['kind']>('expense');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState('');
  const [fromId, setFromId] = useState<number | null>(null);
  const [toId, setToId] = useState<number | null>(null);
  const [recDescription, setRecDescription] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recAccountId, setRecAccountId] = useState<number | null>(null);
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [dueDate, setDueDate] = useState(today());

  const openMovement = (movementKind: Movement['kind'], accountId?: number) => {
    setEditingMovementId(null);
    setKind(movementKind);
    setAmount('');
    setDate(today());
    setDescription('');
    setFromId(accountId ?? null);
    setToId(movementKind === 'transfer' ? null : accountId ?? null);
    setMovementOpen(true);
  };

  const editMovement = (item: Movement) => {
    setEditingMovementId(item.id);
    setKind(item.kind);
    setAmount((item.amount_cents / 100).toFixed(2).replace('.', ','));
    setDate(item.date);
    setDescription(item.description);
    setFromId(item.from_account_id);
    setToId(item.to_account_id);
    setMovementOpen(true);
  };

  const openRecurrence = (accountId: number | null = null) => {
    setRecurrenceMode('form');
    setEditingRecurrenceId(null);
    setRecDescription('');
    setRecAmount('');
    setRecAccountId(accountId);
    setFrequency('monthly');
    setDueDate(today());
    setRecurrenceOpen(true);
  };

  const editRecurrence = (item: Recurrence) => {
    setRecurrenceMode('form');
    setEditingRecurrenceId(item.id);
    setRecDescription(item.description);
    setRecAmount((item.amount_cents / 100).toFixed(2).replace('.', ','));
    setRecAccountId(item.account_id);
    setFrequency(item.frequency);
    setDueDate(item.next_due_date);
    setRecurrenceOpen(true);
  };

  const openRecurrenceDetails = (item: Recurrence) => {
    setSelectedRecurrenceId(item.id);
    setRecurrenceMode('details');
    setRecurrenceOpen(true);
  };

  const confirmDue = (item: Recurrence) => {
    Alert.alert('Conferma spesa', `Registrare ${euro(item.amount_cents)} su ${item.account_name}?`, [
      { text: 'Annulla', style: 'cancel' },
      { text: 'Conferma', onPress: () => run(() => confirmRecurrence(db, item.id)) },
    ]);
  };

  const accountChoices = accounts.map(account => ({ value: account.id, label: account.name }));
  const activeAccountIds = new Set(accounts.map(account => account.id));
  const canEditMovement = (item: Movement) =>
    (item.from_account_id === null || activeAccountIds.has(item.from_account_id)) &&
    (item.to_account_id === null || activeAccountIds.has(item.to_account_id));
  const editingMovement = movements.find(item => item.id === editingMovementId);
  const descriptions = [...movements.filter(item => item.kind !== 'transfer').map(item => item.description), ...recurrences.map(item => item.description)]
    .filter(item => item.trim())
    .filter((item, index, all) => all.findIndex(other => other.toLocaleLowerCase('it-IT') === item.toLocaleLowerCase('it-IT')) === index);
  const currentAccount = accounts.find(account => account.id === selectedAccountId);
  const accountMovements = currentAccount
    ? movements.filter(item => item.from_account_id === currentAccount.id || item.to_account_id === currentAccount.id)
    : [];
  const dueItems = recurrences.filter(item => item.active && item.next_due_date <= today());
  const selectedRecurrence = recurrences.find(item => item.id === selectedRecurrenceId);
  const dueIds = new Set(dueItems.map(item => item.id));
  const otherRecurrences = recurrences.filter(item => !dueIds.has(item.id));
  const month = today().slice(0, 7);
  const monthlyIncome = movements.filter(item => item.kind === 'income' && item.date.startsWith(month))
    .reduce((sum, item) => sum + item.amount_cents, 0);
  const monthlyExpenses = movements.filter(item => item.kind === 'expense' && item.date.startsWith(month))
    .reduce((sum, item) => sum + item.amount_cents, 0);
  const totalBalance = accounts.reduce((sum, account) => sum + account.balance_cents, 0);

  const showAccount = (id: number) => {
    contentRef.current?.scrollTo({ y: 0, animated: false });
    setSelectedAccountId(id);
    setShowAllAccountMovements(false);
    setDeleteOpen(false);
    setTab('accounts');
  };
  const changeTab = (next: Tab) => {
    contentRef.current?.scrollTo({ y: 0, animated: false });
    setTab(next);
    setDeleteOpen(false);
    if (next !== 'accounts') setSelectedAccountId(null);
  };

  return <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
    <StatusBar style="dark" />
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={contentRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {loading ? <ActivityIndicator size="large" color="#1e5b4b" /> : <>
          {tab === 'home' && <>
            <Text style={styles.pageTitle}>Panoramica</Text>
            <View style={styles.summary}>
              <Text style={styles.summaryLabel}>Saldo totale</Text>
              <Text style={styles.summaryValue}>{euro(totalBalance)}</Text>
              <Text style={styles.summaryHint}>{accounts.length} {accounts.length === 1 ? 'conto' : 'conti'} collegati</Text>
            </View>
            <View style={styles.stats}>
              <View style={[styles.stat, styles.statDivider]}><Text style={styles.statLabel}>Entrate del mese</Text>
                <Text style={styles.positive}>{euro(monthlyIncome)}</Text></View>
              <View style={styles.stat}><Text style={styles.statLabel}>Uscite del mese</Text>
                <Text style={styles.negative}>{euro(monthlyExpenses)}</Text></View>
            </View>
            {dueItems.length > 0 && <Pressable style={styles.dueBanner} onPress={() => changeTab('recurrences')}>
              <Text style={styles.rowTitle}>Spese da confermare</Text>
              <Text style={styles.dueCount}>{dueItems.length}</Text>
            </Pressable>}
            {accounts.length > 0 ? <>
              <Text style={styles.sectionTitle}>Aggiungi movimento</Text>
              <View style={styles.quickActions}>
                <QuickAction label="Uscita" symbol="−" onPress={() => openMovement('expense')} />
                <QuickAction label="Entrata" symbol="+" onPress={() => openMovement('income')} />
                <QuickAction label="Trasferisci" symbol="→" onPress={() => openMovement('transfer')} disabled={accounts.length < 2} />
              </View>
            </> : <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Inizia dal primo conto</Text>
              <Text style={styles.emptyCopy}>Aggiungi un conto per registrare entrate, uscite e trasferimenti.</Text>
              <Button label="Crea un conto" onPress={() => setAccountOpen(true)} />
            </View>}
            <Text style={styles.sectionTitle}>Ultimi movimenti</Text>
            {movements.length === 0 && <Text style={styles.empty}>Nessun movimento registrato.</Text>}
            {movements.slice(0, 5).map(item => <MovementRow key={item.id} item={item}
              onPress={canEditMovement(item) ? () => editMovement(item) : undefined} />)}
          </>}

          {tab === 'accounts' && !currentAccount && <>
            <View style={styles.pageHeading}>
              <Text style={[styles.pageTitle, styles.inlineTitle]}>Conti</Text>
              <Pressable style={styles.addAction} onPress={() => setAccountOpen(true)} accessibilityRole="button">
                <Text style={styles.addActionText}>+ Nuovo</Text>
              </Pressable>
            </View>
            <Text style={styles.pageSubhead}>{accounts.length} {accounts.length === 1 ? 'conto' : 'conti'} · Saldo totale {euro(totalBalance)}</Text>
            {accounts.length === 0 && <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Nessun conto</Text>
              <Text style={styles.emptyCopy}>Crea il primo conto per iniziare a tenere traccia del denaro.</Text>
              <Button label="Crea un conto" onPress={() => setAccountOpen(true)} />
            </View>}
            {accounts.map(account => {
              const linked = recurrences.filter(item => item.account_id === account.id && item.active).length;
              return <Pressable key={account.id} style={styles.accountCard} onPress={() => showAccount(account.id)}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{account.name}</Text>
                  <Text style={styles.muted}>{linked === 0 ? 'Nessuna ricorrenza' : linked === 1 ? '1 ricorrenza collegata' : `${linked} ricorrenze collegate`}</Text>
                </View>
                <View style={styles.accountAside}><Text style={[styles.rowAmount, account.balance_cents < 0 && styles.negative]}>{euro(account.balance_cents)}</Text><Text style={styles.accountChevron}>›</Text></View>
              </Pressable>;
            })}
          </>}

          {tab === 'accounts' && currentAccount && <>
            <Pressable onPress={() => {
              contentRef.current?.scrollTo({ y: 0, animated: false });
              setSelectedAccountId(null);
            }}><Text style={styles.back}>‹ Tutti i conti</Text></Pressable>
            <Text style={styles.pageTitle}>{currentAccount.name}</Text>
            <View style={styles.summary}>
              <Text style={styles.summaryLabel}>Saldo del conto</Text>
              <Text style={styles.summaryValue}>{euro(currentAccount.balance_cents)}</Text>
              <Text style={styles.summaryHint}>Saldo iniziale {euro(currentAccount.opening_cents)}</Text>
            </View>
            <View style={styles.quickActions}>
              <QuickAction label="Uscita" symbol="−" onPress={() => openMovement('expense', currentAccount.id)} />
              <QuickAction label="Entrata" symbol="+" onPress={() => openMovement('income', currentAccount.id)} />
              <QuickAction label="Trasferisci" symbol="→" onPress={() => openMovement('transfer', currentAccount.id)} disabled={accounts.length < 2} />
            </View>
            <Text style={styles.sectionTitle}>Movimenti</Text>
            {accountMovements.length === 0 &&
              <Text style={styles.empty}>Nessun movimento per questo conto.</Text>}
            {(showAllAccountMovements ? accountMovements : accountMovements.slice(0, 6))
              .map(item => <MovementRow key={item.id} item={item} accountId={currentAccount.id}
                onPress={canEditMovement(item) ? () => editMovement(item) : undefined} />)}
            {accountMovements.length > 6 && <Pressable onPress={() => setShowAllAccountMovements(!showAllAccountMovements)}
              accessibilityRole="button" style={styles.showMore}>
              <Text style={styles.showMoreText}>{showAllAccountMovements ? 'Mostra meno' : `Mostra tutti (${accountMovements.length})`}</Text>
            </Pressable>}
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Ricorrenze del conto</Text>
              <Pressable onPress={() => {
                openRecurrence(currentAccount.id);
              }} accessibilityRole="button"><Text style={styles.sectionAction}>+ Aggiungi</Text></Pressable>
            </View>
            {recurrences.filter(item => item.account_id === currentAccount.id).length === 0 &&
              <Text style={styles.empty}>Nessuna ricorrenza collegata.</Text>}
            {recurrences.filter(item => item.account_id === currentAccount.id).map(item =>
              <Pressable key={item.id} style={styles.row} onPress={() => openRecurrenceDetails(item)} accessibilityRole="button">
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{item.description}</Text>
                  <Text style={styles.muted}>{frequencyLabel[item.frequency]} · {formatDate(item.next_due_date)}{item.active ? '' : ' · In pausa'}</Text>
                </View>
                <Text style={styles.rowAmount}>{euro(item.amount_cents)}</Text>
                <Text style={styles.rowChevron}>›</Text>
              </Pressable>)}
            <Pressable onPress={() => {
              setDeleteTargetId(null);
              setDeleteOpen(!deleteOpen);
            }}><Text style={styles.deleteLink}>Elimina conto</Text></Pressable>
            {deleteOpen && <View style={styles.deleteCard}>
              <Text style={styles.cardTitle}>Elimina {currentAccount.name}</Text>
              <Text style={styles.deleteInfo}>Saldo attuale: {euro(currentAccount.balance_cents)}</Text>
              <Text style={styles.deleteInfo}>{currentAccount.balance_cents === 0
                ? 'Puoi eliminare questo conto. Se scegli un altro conto, anche le ricorrenze verranno spostate lì; altrimenti saranno sospese.'
                : 'Scegli un altro conto: il saldo o il debito verrà trasferito prima della chiusura. Anche le ricorrenze passeranno al conto scelto.'}</Text>
              {accounts.length > 1 && <SelectField label={currentAccount.balance_cents === 0
                ? 'Altro conto (facoltativo)' : 'Conto di destinazione'}
                options={accountChoices.filter(choice => choice.value !== currentAccount.id)}
                value={deleteTargetId} onChange={setDeleteTargetId} />}
              {currentAccount.balance_cents !== 0 && accounts.length === 1 &&
                <Text style={styles.hint}>Crea prima un altro conto.</Text>}
              <Button label="Conferma eliminazione"
                disabled={busy || (currentAccount.balance_cents !== 0 && deleteTargetId === null)}
                onPress={() => Alert.alert('Elimina conto', `Eliminare ${currentAccount.name}?`, [
                  { text: 'Annulla', style: 'cancel' },
                  { text: 'Elimina', style: 'destructive', onPress: () => run(
                    () => closeAccount(db, currentAccount.id, deleteTargetId),
                    () => { setDeleteOpen(false); setSelectedAccountId(null); },
                  ) },
                ])} />
            </View>}
          </>}

          {tab === 'recurrences' && <>
            <View style={styles.pageHeading}>
              <Text style={[styles.pageTitle, styles.inlineTitle]}>Ricorrenze</Text>
              <Pressable style={styles.addAction} onPress={() => openRecurrence()} accessibilityRole="button">
                <Text style={styles.addActionText}>+ Nuova</Text>
              </Pressable>
            </View>
            <Text style={styles.sectionTitle}>Da confermare {dueItems.length > 0 ? `(${dueItems.length})` : ''}</Text>
            {dueItems.length === 0 && <Text style={styles.empty}>Tutto in ordine, nessuna scadenza da confermare.</Text>}
            {dueItems.map(item => <View key={item.id} style={[styles.recurrenceCard, styles.dueCard]}>
              <View style={styles.recurrenceTop}>
                <Text style={styles.recurrenceName}>{item.description}</Text>
                <Text style={styles.recurrenceAmount}>{euro(item.amount_cents)}</Text>
              </View>
              <Text style={styles.muted}>Scadenza {formatDate(item.next_due_date)} · {item.account_name}</Text>
              <View style={styles.recurrenceActions}>
                <Pressable style={styles.manageButton} onPress={() => openRecurrenceDetails(item)} accessibilityRole="button">
                  <Text style={styles.manageText}>Gestisci</Text>
                </Pressable>
                <Pressable style={styles.confirmCompact} disabled={busy} onPress={() => confirmDue(item)}>
                  <Text style={styles.confirmCompactText}>Conferma</Text>
                </Pressable>
              </View>
            </View>)}
            {recurrences.length === 0 && <Text style={styles.empty}>Aggiungi una spesa ricorrente con “+ Nuova”.</Text>}
            {otherRecurrences.length > 0 && <Text style={styles.sectionTitle}>Altre ricorrenze</Text>}
            {otherRecurrences.map(item => <View key={item.id} style={styles.recurrenceCard}>
              <View style={styles.recurrenceTop}>
                <Text style={styles.recurrenceName}>{item.description}</Text>
                <Text style={styles.recurrenceAmount}>{euro(item.amount_cents)}</Text>
              </View>
              <Text style={styles.muted}>{frequencyLabel[item.frequency]} · {item.account_name} · {formatDate(item.next_due_date)}</Text>
              <View style={styles.recurrenceActions}>
                <View style={[styles.statusPill, !item.active && styles.statusPaused]}>
                  <Text style={[styles.statusText, !item.active && styles.statusPausedText]}>{item.active ? 'Attiva' : 'In pausa'}</Text>
                </View>
                <Pressable style={styles.manageButton} onPress={() => openRecurrenceDetails(item)} accessibilityRole="button">
                  <Text style={styles.manageText}>Gestisci</Text>
                </Pressable>
              </View>
            </View>)}
          </>}
        </>}
      </ScrollView>

      <View style={styles.tabs}>
        {([['home', 'Home'], ['accounts', 'Conti'], ['recurrences', 'Ricorrenze']] as const).map(([key, label]) =>
          <Pressable key={key} style={[styles.tab, tab === key && styles.tabActive]} onPress={() => changeTab(key)}>
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
          </Pressable>)}
      </View>
    </KeyboardAvoidingView>

    <Modal visible={movementOpen} animationType="slide" onRequestClose={() => setMovementOpen(false)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}>
          <Text style={styles.cardTitle}>{editingMovementId === null ? 'Nuovo movimento' : 'Modifica movimento'}</Text>
          <Pressable onPress={() => setMovementOpen(false)}><Text style={styles.link}>Chiudi</Text></Pressable>
        </View>
        <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          {editingMovement?.recurrence_id != null
            ? <Text style={styles.formIntro}>Spesa confermata da una ricorrenza. Le modifiche a questo movimento non cambiano le scadenze future.</Text>
            : <>
              <Text style={styles.label}>Tipo di movimento</Text>
              <Choices value={kind} onChange={setKind} choices={[
                { value: 'expense', label: 'Uscita' }, { value: 'income', label: 'Entrata' }, { value: 'transfer', label: 'Trasferimento' },
              ]} />
            </>}
          <Field label="Importo (€)" value={amount} onChangeText={setAmount} numeric placeholder="0,00" />
          {kind !== 'transfer' && <DescriptionField value={description} onChange={setDescription} suggestions={descriptions} />}
          {kind !== 'income' && <SelectField label="Conto di origine" options={accountChoices} value={fromId} onChange={id => {
            setFromId(id);
            if (kind === 'transfer' && toId === id) setToId(null);
          }} />}
          {kind !== 'expense' && <SelectField label="Conto di destinazione"
            options={kind === 'transfer' ? accountChoices.filter(choice => choice.value !== fromId) : accountChoices}
            value={toId} onChange={setToId} />}
          <DateField label="Data" value={date} onChange={setDate} />
          {editingMovementId !== null && <Pressable style={styles.destructiveAction} onPress={() => {
            const id = editingMovementId;
            Alert.alert('Elimina movimento', editingMovement?.recurrence_id != null
              ? 'Eliminare questa spesa? Se era l’ultima conferma, la scadenza tornerà da confermare.'
              : 'Eliminare questo movimento? Il saldo dei conti verrà aggiornato.', [
              { text: 'Annulla', style: 'cancel' },
              { text: 'Elimina', style: 'destructive', onPress: () => run(() => deleteMovement(db, id), () => setMovementOpen(false)) },
            ]);
          }}><Text style={styles.destructiveText}>Elimina movimento</Text></Pressable>}
        </ScrollView>
        <View style={styles.modalFooter}><Button label={editingMovementId === null ? 'Salva movimento' : 'Salva modifiche'}
          disabled={busy || accounts.length === 0} onPress={() => run(async () => {
            if (kind !== 'income' && fromId === null) throw new Error('Scegli il conto di origine.');
            if (kind !== 'expense' && toId === null) throw new Error('Scegli il conto di destinazione.');
            const fromAccountId = kind === 'income' ? null : fromId;
            const toAccountId = kind === 'expense' ? null : toId;
            if (editingMovementId === null) {
              await addMovement(db, kind, parseCents(amount), date, description, fromAccountId, toAccountId);
            } else {
              await updateMovement(db, editingMovementId, {
                kind, amount_cents: parseCents(amount), date, description,
                from_account_id: fromAccountId, to_account_id: toAccountId,
              });
            }
          }, () => setMovementOpen(false))} /></View>
      </SafeAreaView></SafeAreaProvider>
    </Modal>
    <Modal visible={accountOpen} animationType="slide" onRequestClose={() => setAccountOpen(false)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}>
          <Text style={styles.cardTitle}>Nuovo conto</Text>
          <Pressable onPress={() => setAccountOpen(false)}><Text style={styles.link}>Chiudi</Text></Pressable>
        </View>
        <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <Text style={styles.formIntro}>Dai un nome al conto e inserisci il saldo da cui vuoi partire. Per una carta con debito già esistente, scegli “Negativo”.</Text>
          <Field label="Nome del conto" value={accountName} onChangeText={setAccountName} placeholder="Es. Conto corrente" />
          <Field label="Saldo iniziale (€)" value={opening} onChangeText={setOpening} numeric placeholder="0,00" />
          <Text style={styles.label}>Segno del saldo iniziale</Text>
          <Choices choices={[{ value: 'positive', label: 'Positivo' }, { value: 'negative', label: 'Negativo' }]}
            value={openingSign} onChange={setOpeningSign} />
        </ScrollView>
        <View style={styles.modalFooter}><Button label="Crea conto" disabled={busy} onPress={() => run(
          () => addAccount(db, accountName, parseCents(opening, true) * (openingSign === 'negative' ? -1 : 1)),
          () => { setAccountName(''); setOpening('0'); setOpeningSign('positive'); setAccountOpen(false); },
        )} /></View>
      </SafeAreaView></SafeAreaProvider>
    </Modal>
    <Modal visible={recurrenceOpen} animationType="slide" onRequestClose={() => setRecurrenceOpen(false)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}>
          <Text style={styles.cardTitle}>{recurrenceMode === 'details' ? 'Ricorrenza' : editingRecurrenceId === null ? 'Nuova ricorrenza' : 'Modifica ricorrenza'}</Text>
          <Pressable onPress={() => {
            if (recurrenceMode === 'form' && editingRecurrenceId !== null && selectedRecurrenceId === editingRecurrenceId) {
              setRecurrenceMode('details');
            } else {
              setRecurrenceOpen(false);
            }
          }}><Text style={styles.link}>{recurrenceMode === 'form' && editingRecurrenceId !== null && selectedRecurrenceId === editingRecurrenceId ? 'Indietro' : 'Chiudi'}</Text></Pressable>
        </View>
        {recurrenceMode === 'details' && selectedRecurrence ? <>
          <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent}>
            <View style={styles.detailHero}>
              <Text style={styles.detailEyebrow}>SPESA RICORRENTE</Text>
              <Text style={styles.detailTitle}>{selectedRecurrence.description}</Text>
              <Text style={styles.detailAmount}>{euro(selectedRecurrence.amount_cents)}</Text>
              <View style={[styles.statusPill, !selectedRecurrence.active && styles.statusPaused]}>
                <Text style={[styles.statusText, !selectedRecurrence.active && styles.statusPausedText]}>
                  {selectedRecurrence.active ? 'Attiva' : 'In pausa'}
                </Text>
              </View>
            </View>
            <View style={styles.detailGroup}>
              <DetailLine label="Conto" value={selectedRecurrence.account_name} />
              <DetailLine label="Frequenza" value={frequencyLabel[selectedRecurrence.frequency]} />
              <DetailLine label="Prossima scadenza" value={formatDate(selectedRecurrence.next_due_date)} />
            </View>
            <Text style={styles.detailSectionTitle}>Gestione</Text>
            <Pressable style={styles.detailAction} onPress={() => editRecurrence(selectedRecurrence)} accessibilityRole="button">
              <View style={styles.rowMain}>
                <Text style={styles.detailActionTitle}>Modifica dettagli</Text>
                <Text style={styles.detailActionHint}>Importo, conto, frequenza e data</Text>
              </View>
              <Text style={styles.rowChevron}>›</Text>
            </Pressable>
            <Pressable style={styles.detailAction} disabled={busy}
              onPress={() => run(() => setRecurrenceActive(db, selectedRecurrence.id, !selectedRecurrence.active))}
              accessibilityRole="button">
              <View style={styles.rowMain}>
                <Text style={styles.detailActionTitle}>{selectedRecurrence.active ? 'Metti in pausa' : 'Riprendi ricorrenza'}</Text>
                <Text style={styles.detailActionHint}>{selectedRecurrence.active ? 'Non comparirà tra le spese da confermare' : 'Tornerà tra le spese da confermare alla scadenza'}</Text>
              </View>
              <Text style={styles.rowChevron}>›</Text>
            </Pressable>
          </ScrollView>
          {selectedRecurrence.active && selectedRecurrence.next_due_date <= today() &&
            <View style={styles.modalFooter}><Button label="Conferma e registra spesa" disabled={busy}
              onPress={() => confirmDue(selectedRecurrence)} /></View>}
        </> : recurrenceMode === 'form' && <>
          <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
            <DescriptionField value={recDescription} onChange={setRecDescription} suggestions={descriptions} />
            <Field label="Importo (€)" value={recAmount} onChangeText={setRecAmount} numeric placeholder="0,00" />
            <Text style={styles.label}>Frequenza</Text>
            <Choices value={frequency} onChange={setFrequency} choices={[
              { value: 'weekly', label: 'Settimanale' }, { value: 'monthly', label: 'Mensile' }, { value: 'yearly', label: 'Annuale' },
            ]} />
            <DateField label={editingRecurrenceId === null ? 'Prima scadenza' : 'Prossima scadenza'} value={dueDate} onChange={setDueDate} />
            <SelectField label="Conto da addebitare" options={accountChoices} value={recAccountId} onChange={setRecAccountId} />
          </ScrollView>
          <View style={styles.modalFooter}><Button label={editingRecurrenceId === null ? 'Crea ricorrenza' : 'Salva modifiche'}
            disabled={busy || accounts.length === 0} onPress={() => run(async () => {
              if (recAccountId === null) throw new Error('Scegli il conto da addebitare.');
              if (editingRecurrenceId === null) {
                await addRecurrence(db, recDescription, parseCents(recAmount), recAccountId, frequency, dueDate);
              } else {
                await updateRecurrence(db, editingRecurrenceId, recDescription, parseCents(recAmount), recAccountId, frequency, dueDate);
              }
            }, () => { setRecDescription(''); setRecAmount(''); setRecurrenceOpen(false); })} /></View>
        </>}
      </SafeAreaView></SafeAreaProvider>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: '#f7f9f6' },
  content: { paddingHorizontal: 18, paddingTop: 20, paddingBottom: 26 },
  pageHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  pageSubhead: { color: '#72847a', fontSize: 12, marginBottom: 18 },
  pageTitle: { color: '#193d33', fontSize: 23, fontWeight: '800', letterSpacing: -0.5, marginBottom: 15 },
  inlineTitle: { marginBottom: 0 },
  addAction: { backgroundColor: '#e4f0e9', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8 },
  addActionText: { color: '#1e5b4b', fontSize: 12, fontWeight: '700' },
  sectionTitle: { color: '#203c32', fontSize: 15, fontWeight: '700', marginBottom: 9, marginTop: 17 },
  sectionHeading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionAction: { color: '#1e5b4b', fontSize: 12, fontWeight: '700', padding: 8 },
  showMore: { alignItems: 'center', paddingVertical: 11 },
  showMoreText: { color: '#1e5b4b', fontSize: 13, fontWeight: '700' },
  quickActions: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 13, borderWidth: 1, borderColor: '#e5ece6', marginBottom: 4, overflow: 'hidden' },
  quickAction: { flex: 1, paddingVertical: 9, alignItems: 'center', gap: 2, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: '#e5ece6' },
  quickSymbol: { color: '#1e5b4b', fontSize: 19, fontWeight: '700', lineHeight: 22 },
  quickLabel: { color: '#27483c', fontSize: 11, fontWeight: '700' },
  summary: { backgroundColor: '#1e5b4b', borderRadius: 16, padding: 18, marginBottom: 10 },
  summaryLabel: { color: '#c7ded4', fontSize: 11 },
  summaryValue: { color: '#fff', fontSize: 27, fontWeight: '800', marginTop: 5 },
  summaryHint: { color: '#c7ded4', fontSize: 11, marginTop: 4 },
  stats: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 13, marginBottom: 10, overflow: 'hidden' },
  stat: { flex: 1, paddingVertical: 12, paddingHorizontal: 14 },
  statDivider: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: '#e3eae4' },
  statLabel: { color: '#687a6e', fontSize: 11, marginBottom: 4 },
  positive: { color: '#1e5b4b', fontSize: 15, fontWeight: '700' },
  negative: { color: '#b04d43', fontSize: 15, fontWeight: '700' },
  dueBanner: { backgroundColor: '#fff7ea', borderRadius: 12, paddingVertical: 11, paddingHorizontal: 14, marginBottom: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dueCount: { color: '#9b582d', fontSize: 17, fontWeight: '800' },
  row: { backgroundColor: '#fff', borderRadius: 13, padding: 14, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  movementBadge: { width: 35, height: 35, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  incomeBadge: { backgroundColor: '#e4f0e9' },
  expenseBadge: { backgroundColor: '#f9eae7' },
  transferBadge: { backgroundColor: '#e8eef5' },
  movementBadgeText: { color: '#285d80', fontSize: 19, fontWeight: '700' },
  incomeBadgeText: { color: '#1e5b4b' },
  expenseBadgeText: { color: '#b04d43' },
  accountCard: { backgroundColor: '#fff', borderRadius: 13, padding: 16, marginBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 10 },
  accountAside: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  accountChevron: { color: '#95a79c', fontSize: 24, lineHeight: 24 },
  rowMain: { flex: 1 },
  rowTitle: { color: '#203c32', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  rowAmount: { color: '#1e5b4b', fontSize: 14, fontWeight: '700' },
  rowChevron: { color: '#9aa99e', fontSize: 21, lineHeight: 23 },
  muted: { color: '#76827b', fontSize: 11, marginTop: 4, lineHeight: 16 },
  empty: { color: '#758078', marginBottom: 8, paddingVertical: 8, fontSize: 13 },
  emptyCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e9e2', borderRadius: 15, padding: 18, marginVertical: 8 },
  emptyTitle: { color: '#203c32', fontSize: 16, fontWeight: '700' },
  emptyCopy: { color: '#72847a', fontSize: 13, lineHeight: 19, marginTop: 6, marginBottom: 9 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 17, marginTop: 17, marginBottom: 12 },
  cardTitle: { color: '#203c32', fontSize: 17, fontWeight: '700', marginBottom: 12 },
  deleteCard: { backgroundColor: '#fff4f1', borderRadius: 18, padding: 18, marginTop: 10, marginBottom: 18 },
  deleteLink: { color: '#b04d43', fontSize: 14, fontWeight: '700', textAlign: 'center', padding: 14, marginTop: 10 },
  destructiveAction: { paddingVertical: 18, alignItems: 'center', marginTop: 8 },
  destructiveText: { color: '#b04d43', fontSize: 13, fontWeight: '700' },
  deleteInfo: { color: '#5d665f', fontSize: 13, lineHeight: 19, marginBottom: 12 },
  field: { marginBottom: 14 },
  label: { color: '#40574b', fontSize: 13, fontWeight: '600', marginBottom: 7 },
  input: { borderWidth: 1, borderColor: '#d5ded6', borderRadius: 11, paddingHorizontal: 13, paddingVertical: 11, color: '#203c32', fontSize: 16, backgroundColor: '#fbfcfa' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 15 },
  choice: { borderWidth: 1, borderColor: '#d6e0d8', borderRadius: 20, paddingHorizontal: 13, paddingVertical: 9 },
  choiceSelected: { backgroundColor: '#dcece3', borderColor: '#5d9b7d' },
  choiceText: { color: '#57675c', fontSize: 13, fontWeight: '600' },
  choiceTextSelected: { color: '#1e5b4b' },
  button: { backgroundColor: '#1e5b4b', borderRadius: 11, paddingVertical: 11, paddingHorizontal: 13, alignItems: 'center', marginTop: 8 },
  buttonText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  secondaryButton: { backgroundColor: '#dcece3' },
  secondaryButtonText: { color: '#1e5b4b' },
  disabled: { opacity: 0.45 },
  hint: { color: '#7a847d', fontSize: 12, marginTop: 9 },
  back: { color: '#1e5b4b', fontSize: 15, fontWeight: '700', marginBottom: 12 },
  link: { color: '#1e5b4b', fontSize: 13, fontWeight: '700', padding: 7 },
  recurrenceCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ece6', borderRadius: 13, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 9 },
  dueCard: { backgroundColor: '#fffbf5', borderColor: '#ead7b9', borderLeftWidth: 3 },
  recurrenceTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 },
  recurrenceName: { flex: 1, color: '#203c32', fontSize: 15, fontWeight: '700' },
  recurrenceAmount: { color: '#1e5b4b', fontSize: 16, fontWeight: '800' },
  recurrenceActions: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 7 },
  manageButton: { borderWidth: 1, borderColor: '#c9dcd0', borderRadius: 9, paddingHorizontal: 13, paddingVertical: 7, marginLeft: 'auto' },
  manageText: { color: '#1e5b4b', fontSize: 12, fontWeight: '700' },
  statusPill: { backgroundColor: '#e5f1e9', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start' },
  statusPaused: { backgroundColor: '#eef0ed' },
  statusText: { color: '#1e5b4b', fontSize: 11, fontWeight: '700' },
  statusPausedText: { color: '#6f7a72' },
  confirmCompact: { backgroundColor: '#1e5b4b', borderRadius: 9, paddingHorizontal: 13, paddingVertical: 8, marginLeft: 'auto' },
  confirmCompactText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  detailHero: { backgroundColor: '#fff', borderRadius: 16, padding: 20, marginBottom: 14 },
  detailEyebrow: { color: '#72847a', fontSize: 10, fontWeight: '700', letterSpacing: 1.1 },
  detailTitle: { color: '#203c32', fontSize: 21, fontWeight: '800', marginTop: 9 },
  detailAmount: { color: '#1e5b4b', fontSize: 28, fontWeight: '800', marginTop: 8 },
  detailGroup: { backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 15, marginBottom: 18 },
  detailLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e4ebe5' },
  detailLabel: { color: '#72847a', fontSize: 13 },
  detailValue: { color: '#203c32', fontSize: 13, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  detailSectionTitle: { color: '#203c32', fontSize: 14, fontWeight: '700', marginBottom: 9 },
  detailAction: { backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  detailActionTitle: { color: '#203c32', fontSize: 14, fontWeight: '700' },
  detailActionHint: { color: '#76827b', fontSize: 11, marginTop: 4, lineHeight: 16 },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#dce4dd', backgroundColor: '#fff', paddingHorizontal: 8, paddingTop: 5, paddingBottom: 3, gap: 5 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  tabActive: { backgroundColor: '#e4f0e9' },
  tabText: { color: '#718078', fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: '#1e5b4b', fontWeight: '800' },
  modalSafe: { flex: 1, backgroundColor: '#f5f6f2' },
  modalHeader: { padding: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalContent: { padding: 18, paddingBottom: 40 },
  modalFooter: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 14, backgroundColor: '#fff', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#dce4dd' },
  formIntro: { color: '#72847a', fontSize: 13, lineHeight: 19, marginBottom: 20 },
  recurrenceAside: { alignItems: 'flex-end' },
});
