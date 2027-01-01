import { StepForm, useFormSteps } from './components/StepForm';
import { FormHeader } from './components/FormHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  Account, AccountGroup, AccountType, Frequency, Movement, Obligation, Recurrence, addAccount, addAccountGroup, addMovement, addRecurrence, closeAccount,
  confirmRecurrence, deleteMovement, loadAccounts, loadMovements, loadObligations, loadRecurrences, parseCents, parseSignedCents,
  loadAccountGroups, nextDue, setRecurrenceActive, syncCreditCard, today, updateMovement, updateRecurrence, wipeAllData,
  PendingTransfer, addPendingTransfer, cancelPendingTransfer, loadPendingTransfers, settlePendingTransfer,
} from './db';
import { DateField, DescriptionField, SelectField, formatDate } from './components/EntryFields';
import ObligationsScreen from './ObligationsScreen';
import { importInitialData } from './initialImport';
import { exportCsv } from './exportCsv';

type Tab = 'home' | 'accounts' | 'recurrences' | 'obligations' | 'statistics' | 'settings';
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
    <View style={styles.quickIcon}><Text style={styles.quickSymbol}>{symbol}</Text></View>
    <Text style={styles.quickLabel}>{label}</Text>
  </Pressable>;
}

function SectionHeading({ title, action, onPress }: { title: string; action?: string; onPress?: () => void }) {
  return <View style={styles.sectionHeading}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {action && onPress && <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8}>
      <Text style={styles.sectionAction}>{action}</Text>
    </Pressable>}
  </View>;
}

function Field({ label, value, onChangeText, numeric = false, signed = false, placeholder }: {
  label: string; value: string; onChangeText: (value: string) => void; numeric?: boolean; signed?: boolean; placeholder?: string;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder}
      keyboardType={signed ? 'numeric' : numeric ? 'decimal-pad' : 'default'} style={styles.input}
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
      {item.kind === 'transfer' && !!item.description && <Text style={styles.muted}>{item.description}</Text>}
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
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [pendingTransfers, setPendingTransfers] = useState<PendingTransfer[]>([]);
  const [selectedPending, setSelectedPending] = useState<PendingTransfer | null>(null);
  const [arrivalDate, setArrivalDate] = useState(today);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const formSteps = useFormSteps();
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyAccount, setHistoryAccount] = useState(0);
  const [historyFiltersOpen, setHistoryFiltersOpen] = useState(false);
  const [historyMonth, setHistoryMonth] = useState(() => today().slice(0, 7));
  const [allHistory, setAllHistory] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(30);

  const refresh = useCallback(async () => {
    const [nextAccounts, nextMovements, nextRecurrences, nextObligations, nextGroups, nextPending] = await Promise.all([
      loadAccounts(db), loadMovements(db), loadRecurrences(db), loadObligations(db), loadAccountGroups(db), loadPendingTransfers(db),
    ]);
    setAccounts(nextAccounts);
    setGroups(nextGroups);
    setMovements(nextMovements);
    setRecurrences(nextRecurrences);
    setObligations(nextObligations);
    setPendingTransfers(nextPending);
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
  const [groups, setGroups] = useState<AccountGroup[]>([]);
  const [groupId, setGroupId] = useState<number | null>(null);
  const [subName, setSubName] = useState('');
  const openAccountForm = (parent: number | null = null) => {
    setAccountType('debit');
    setCreditLimit('');
    setCreditAvailable('');
    setGroupId(parent);
    setAccountName('');
    setSubName(parent === null ? 'Saldo' : '');
    setOpening('');
    formSteps.reset();
    setAccountOpen(true);
  };
  const [opening, setOpening] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [creditCardOpen, setCreditCardOpen] = useState(false);
  const [accountType, setAccountType] = useState<AccountType>('debit');
  const [creditLimit, setCreditLimit] = useState('');
  const [creditAvailable, setCreditAvailable] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [movementOpen, setMovementOpen] = useState(false);
  const [editingMovementId, setEditingMovementId] = useState<number | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [showAllAccountMovements, setShowAllAccountMovements] = useState(false);
  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [recurrenceMode, setRecurrenceMode] = useState<'form' | 'details'>('form');
  const [selectedRecurrenceId, setSelectedRecurrenceId] = useState<number | null>(null);
  const [editingRecurrenceId, setEditingRecurrenceId] = useState<number | null>(null);
  const [kind, setKind] = useState<Movement['kind']>('expense');
  const [amount, setAmount] = useState('');
  const [transferPending, setTransferPending] = useState(false);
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
    setTransferPending(false);
    setEditingMovementId(null);
    setKind(movementKind);
    setAmount('');
    setDate(today());
    setDescription('');
    setFromId(accountId ?? null);
    setToId(movementKind === 'transfer' ? null : accountId ?? null);
    formSteps.reset();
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
    formSteps.reset();
    setMovementOpen(true);
  };

  const openRecurrence = (accountId: number | null = null) => {
    formSteps.reset();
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
    formSteps.reset();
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
    Alert.alert(`Registra ${item.description}`, `${formatDate(item.next_due_date)} · ${euro(item.amount_cents)} · ${item.account_name}`, [
      { text: 'Annulla', style: 'cancel' },
      { text: 'Registra', onPress: () => run(() => confirmRecurrence(db, item.id, item.next_due_date)) },
    ]);
  };

  const accountChoices = accounts.map(account => ({ value: account.id, label: account.label }));
  const activeAccountIds = new Set(accounts.map(account => account.id));
  const canEditMovement = (item: Movement) =>
    item.obligation_id === null &&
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
  const currentDate = today();
  const dueItems = recurrences.filter(item => item.active && item.next_due_date <= currentDate);
  let pendingCount = 0;
  let pendingTotal = 0;
  for (const item of dueItems) {
    for (let date = item.next_due_date; date <= currentDate;) {
      pendingCount++;
      pendingTotal += item.amount_cents;
      const next = nextDue(date, item.frequency, item.anchor_day, item.anchor_month);
      if (next <= date) break;
      date = next;
    }
  }
  const selectedRecurrence = recurrences.find(item => item.id === selectedRecurrenceId);
  const recurrenceHistory = selectedRecurrence ? movements.filter(item =>
    item.kind === 'expense' && item.obligation_id === null &&
    item.description.trim().toLocaleLowerCase('it-IT') === selectedRecurrence.description.trim().toLocaleLowerCase('it-IT'),
  ) : [];
  const saveRecurrence = () => run(async () => {
    if (recAccountId === null) throw new Error('Scegli il sottoconto da addebitare.');
    const cents = parseCents(recAmount);
    if (editingRecurrenceId === null) {
      await addRecurrence(db, recDescription, cents, recAccountId, frequency, dueDate);
    } else {
      await updateRecurrence(db, editingRecurrenceId, recDescription, cents, recAccountId, frequency, dueDate);
    }
  }, () => {
    if (editingRecurrenceId === selectedRecurrenceId && editingRecurrenceId !== null) setRecurrenceMode('details');
    else setRecurrenceOpen(false);
  });
  const dueIds = new Set(dueItems.map(item => item.id));
  const otherRecurrences = recurrences.filter(item => !dueIds.has(item.id));
  const month = today().slice(0, 7);
  let monthlyRecurringRemaining = 0;
  for (const item of recurrences) {
    if (!item.active) continue;
    for (let date = item.next_due_date; date.slice(0, 7) <= month;) {
      if (date.startsWith(month)) monthlyRecurringRemaining += item.amount_cents;
      const next = nextDue(date, item.frequency, item.anchor_day, item.anchor_month);
      if (next <= date) break;
      date = next;
    }
  }
  const monthlyRecurringRecorded = movements.reduce((sum, item) =>
    item.recurrence_id !== null && item.kind === 'expense' && item.date.startsWith(month)
      ? sum + item.amount_cents : sum, 0);
  const historySearch = historyQuery.trim().toLocaleLowerCase('it-IT');
  const historyFilterCount = Number(!!historySearch) + Number(historyAccount !== 0);
  const historyAccountLabel = accountChoices.find(item => item.value === historyAccount)?.label;
  const historyResults = tab === 'statistics' ? movements.filter(item => {
    if (!allHistory && !item.date.startsWith(historyMonth)) return false;
    if (historyAccount !== 0 && item.from_account_id !== historyAccount && item.to_account_id !== historyAccount) return false;
    const searchable = [item.description, item.from_name, item.to_name, formatDate(item.date),
      item.kind === 'transfer' ? 'trasferimento' : item.kind === 'income' ? 'entrata' : 'uscita'];
    return searchable.some(value => value?.toLocaleLowerCase('it-IT').includes(historySearch));
  }) : [];
  let historyIncome = 0;
  let historyExpenses = 0;
  const byDescription = new Map<string, { label: string; cents: number; count: number }>();
  for (const item of historyResults) {
    if (item.obligation_id !== null || item.kind === 'transfer') continue;
    if (item.kind === 'income') {
      historyIncome += item.amount_cents;
      continue;
    }
    historyExpenses += item.amount_cents;
    const label = item.description.trim() || 'Senza descrizione';
    const key = label.toLocaleLowerCase('it-IT');
    const group = byDescription.get(key) ?? { label, cents: 0, count: 0 };
    group.cents += item.amount_cents;
    group.count++;
    byDescription.set(key, group);
  }
  const topExpenses = [...byDescription.values()].sort((a, b) => b.cents - a.cents).slice(0, 5);
  const historyMonthDate = new Date(`${historyMonth}-01T12:00:00`);
  const shiftHistoryMonth = (step: number) => {
    const next = new Date(historyMonthDate.getFullYear(), historyMonthDate.getMonth() + step, 1);
    setHistoryMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
    setHistoryLimit(30);
  };
  const monthlyIncome = movements.filter(item => item.kind === 'income' && item.obligation_id === null && item.date.startsWith(month))
    .reduce((sum, item) => sum + item.amount_cents, 0);
  const monthlyExpenses = movements.filter(item => item.kind === 'expense' && item.obligation_id === null && item.date.startsWith(month))
    .reduce((sum, item) => sum + item.amount_cents, 0);
  const totalBalance = accounts.reduce((sum, account) => sum + account.balance_cents, 0);
  const openCredits = obligations.filter(item => item.kind === 'credit').reduce((sum, item) => sum + item.remaining_cents, 0);
  const openDebts = obligations.filter(item => item.kind === 'debt').reduce((sum, item) => sum + item.remaining_cents, 0);
  const monthLabel = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(new Date());

  const showAccount = (id: number) => {
    contentRef.current?.scrollTo({ y: 0, animated: false });
    setSelectedAccountId(id);
    setShowAllAccountMovements(false);
    setDeleteOpen(false);
    setTab('accounts');
  };
  const changeTab = useCallback((next: Tab) => {
    contentRef.current?.scrollTo({ y: 0, animated: false });
    setTab(next);
    setDeleteOpen(false);
    if (next !== 'accounts') setSelectedAccountId(null);
  }, []);

  const backToAccounts = useCallback(() => {
    setSelectedAccountId(null);
    changeTab('accounts');
  }, [changeTab]);

  const closeRecurrence = () => {
    if (recurrenceMode === 'form' && editingRecurrenceId !== null && selectedRecurrenceId === editingRecurrenceId) {
      setRecurrenceMode('details');
    } else {
      setRecurrenceOpen(false);
    }
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'home') return false;
      if (tab === 'accounts' && selectedAccountId !== null) backToAccounts();
      else changeTab('home');
      return true;
    });
    return () => subscription.remove();
  }, [tab, selectedAccountId, backToAccounts, changeTab]);

  return <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
    <StatusBar style="dark" />
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={contentRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {loading ? <ActivityIndicator size="large" color="#1e5b4b" /> : <>
          {tab === 'home' && <>
            <Text style={styles.eyebrow}>CONTABILITY</Text>
            <View style={styles.pageHeading}>
              <Text style={[styles.pageTitle, styles.inlineTitle]}>Il tuo denaro</Text>
              <Pressable style={styles.settingsShortcut} onPress={() => changeTab('settings')} accessibilityRole="button">
                <Text style={styles.settingsShortcutText}>Impostazioni</Text>
              </Pressable>
            </View>
            <Text style={styles.pageSubhead}>Una panoramica chiara dei tuoi conti.</Text>
            <View style={styles.summary}>
              <Text style={styles.summaryLabel}>SALDO COMPLESSIVO</Text>
              <Text style={styles.summaryValue}>{euro(totalBalance)}</Text>
              <View style={styles.summaryFooter}>
                <Text style={styles.summaryHint}>{groups.length} {groups.length === 1 ? 'conto' : 'conti'}</Text>
                <Text style={styles.summaryHint}>{monthLabel}</Text>
              </View>
            </View>
            <SectionHeading title="Questo mese" />
            <View style={styles.stats}>
              <View style={[styles.stat, styles.incomeStat]}><Text style={styles.statLabel}>↑  Entrate</Text>
                <Text style={styles.positive}>{euro(monthlyIncome)}</Text></View>
              <View style={[styles.stat, styles.expenseStat]}><Text style={styles.statLabel}>↓  Uscite</Text>
                <Text style={styles.negative}>{euro(monthlyExpenses)}</Text></View>
            </View>
            {dueItems.length > 0 && <Pressable style={styles.dueBanner} onPress={() => changeTab('recurrences')}>
              <View style={styles.rowMain}><Text style={styles.dueTitle}>Spese da confermare</Text>
                <Text style={styles.dueHint}>Apri le ricorrenze per registrarle</Text></View>
              <Text style={styles.dueCount}>{pendingCount}  ›</Text>
            </Pressable>}
            {accounts.length > 0 ? <>
              <SectionHeading title="Nuovo movimento" />
              <View style={styles.quickActions}>
                <QuickAction label="Uscita" symbol="−" onPress={() => openMovement('expense')} />
                <QuickAction label="Entrata" symbol="+" onPress={() => openMovement('income')} />
                <QuickAction label="Trasferisci" symbol="→" onPress={() => openMovement('transfer')} disabled={accounts.length < 2} />
              </View>
            </> : <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Inizia dal primo conto</Text>
              <Text style={styles.emptyCopy}>Aggiungi un conto per registrare entrate, uscite e trasferimenti.</Text>
              <Button label="Crea un conto" onPress={() => openAccountForm()} />
            </View>}
            <SectionHeading title="Debiti e crediti" action="Apri ›" onPress={() => changeTab('obligations')} />
            <Pressable style={styles.obligationsPreview} onPress={() => changeTab('obligations')} accessibilityRole="button">
              <View style={styles.obligationsPreviewCell}><Text style={styles.obligationsPreviewLabel}>DA RICEVERE</Text>
                <Text style={styles.obligationsPreviewCredit}>{euro(openCredits)}</Text></View>
              <View style={styles.obligationsPreviewCell}><Text style={styles.obligationsPreviewLabel}>DA RESTITUIRE</Text>
                <Text style={styles.obligationsPreviewDebt}>{euro(openDebts)}</Text></View>
              <Text style={styles.rowChevron}>›</Text>
            </Pressable>
            {pendingTransfers.length > 0 && <Pressable style={styles.row} accessibilityRole="button"
              onPress={() => changeTab('accounts')}>
              <Text style={[styles.rowMain, styles.rowTitle]}>Trasferimenti pendenti</Text>
              <Text style={styles.rowAmount}>{pendingTransfers.length} ›</Text>
            </Pressable>}
            <SectionHeading title="Ultimi movimenti" action="Statistiche ›" onPress={() => changeTab('statistics')} />
            {movements.length === 0 && <Text style={styles.empty}>Nessun movimento registrato.</Text>}
            {movements.slice(0, 5).map(item => <MovementRow key={item.id} item={item}
              onPress={canEditMovement(item) ? () => editMovement(item) : undefined} />)}
          </>}

          {tab === 'accounts' && !currentAccount && <>
            <View style={styles.pageHeading}>
              <Text style={[styles.pageTitle, styles.inlineTitle]}>Conti</Text>
              <Pressable style={styles.addAction} onPress={() => openAccountForm()} accessibilityRole="button">
                <Text style={styles.addActionText}>+  Aggiungi</Text>
              </Pressable>
            </View>
            <View style={styles.accountsTotal}><Text style={styles.accountsTotalLabel}>Saldo complessivo</Text>
              <Text style={styles.accountsTotalValue}>{euro(totalBalance)}</Text></View>
            {pendingTransfers.length > 0 && <>
              <SectionHeading title={`Trasferimenti pendenti · ${pendingTransfers.length}`} />
              {pendingTransfers.map(item => <Pressable key={item.id} style={styles.row} accessibilityRole="button"
                onPress={() => { setArrivalDate(today()); setSelectedPending(item); }}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{item.from_name} → {item.to_name}</Text>
                  <Text style={styles.muted}>Inviato il {formatDate(item.sent_date)}</Text>
                </View>
                <Text style={styles.rowAmount}>{euro(item.amount_cents)}</Text>
                <Text style={styles.rowChevron}>›</Text>
              </Pressable>)}
            </>}
            {groups.length === 0 && <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Nessun conto</Text>
              <Text style={styles.emptyCopy}>Crea il primo conto per iniziare a tenere traccia del denaro.</Text>
              <Button label="Crea un conto" onPress={() => openAccountForm()} />
            </View>}
            {groups.map(group => {
              const children = accounts.filter(account => account.group_id === group.id);
              const total = children.reduce((sum, account) => sum + account.balance_cents, 0);
              return <View key={group.id} style={styles.accountGroup}>
                <View style={styles.accountGroupHeader}>
                  <Text style={styles.accountGroupName}>{group.name}</Text>
                  <Text style={[styles.accountGroupValue, total < 0 && styles.accountDebt]}>{euro(total)}</Text>
                </View>
                {children.map(account => {
                  const linked = recurrences.filter(item => item.account_id === account.id && item.active).length;
                  return <Pressable key={account.id} style={styles.accountCard} accessibilityRole="button"
                    onPress={() => showAccount(account.id)}>
                    <View style={styles.rowMain}>
                      <Text style={styles.accountName}>{account.name}</Text>
                      {linked > 0 && <Text style={styles.muted}>{linked === 1 ? '1 ricorrenza' : `${linked} ricorrenze`}</Text>}
                    </View>
                    {children.length > 1 && <Text style={[styles.accountBalance, account.balance_cents < 0 && styles.accountDebt]}>
                      {euro(account.balance_cents)}
                    </Text>}
                    <Text style={styles.accountChevron}>›</Text>
                  </Pressable>;
                })}
                <Pressable style={styles.accountCard} accessibilityRole="button" onPress={() => openAccountForm(group.id)}>
                  <Text style={styles.sectionAction}>+ Aggiungi sottoconto</Text>
                </Pressable>
              </View>;
            })}
          </>}

          {tab === 'accounts' && currentAccount && <>
            <Pressable style={styles.backButton} onPress={backToAccounts}><Text style={styles.back}>‹  Tutti i conti</Text></Pressable>
            <Text style={styles.eyebrow}>{groups.find(group => group.id === currentAccount.group_id)?.name}</Text>
            <Text style={styles.pageTitle}>{currentAccount.name}</Text>
            <View style={styles.summary}>
              <Text style={styles.summaryLabel}>{currentAccount.type === 'cash' ? 'CONTANTI' : currentAccount.type === 'credit' ? 'CREDITO RESIDUO' : 'SALDO ATTUALE'}</Text>
              <Text style={styles.summaryValue}>{euro(currentAccount.balance_cents + (currentAccount.credit_limit_cents ?? 0))}</Text>
              {currentAccount.credit_limit_cents !== null && <Text style={styles.summaryHint}>
                Plafond {euro(currentAccount.credit_limit_cents)} · Usato {euro(Math.max(0, -currentAccount.balance_cents))}
              </Text>}
            </View>
            <SectionHeading title="Registra" />
            <View style={styles.quickActions}>
              <QuickAction label="Uscita" symbol="−" onPress={() => openMovement('expense', currentAccount.id)} />
              <QuickAction label="Entrata" symbol="+" onPress={() => openMovement('income', currentAccount.id)} />
              <QuickAction label="Trasferisci" symbol="→" onPress={() => openMovement('transfer', currentAccount.id)} disabled={accounts.length < 2} />
            </View>
            <SectionHeading title="Movimenti" />
            {accountMovements.length === 0 &&
              <Text style={styles.empty}>Nessun movimento per questo conto.</Text>}
            {(showAllAccountMovements ? accountMovements : accountMovements.slice(0, 6))
              .map(item => <MovementRow key={item.id} item={item} accountId={currentAccount.id}
                onPress={canEditMovement(item) ? () => editMovement(item) : undefined} />)}
            {accountMovements.length > 6 && <Pressable onPress={() => setShowAllAccountMovements(!showAllAccountMovements)}
              accessibilityRole="button" style={styles.showMore}>
              <Text style={styles.showMoreText}>{showAllAccountMovements ? 'Mostra meno' : `Mostra tutti (${accountMovements.length})`}</Text>
            </Pressable>}
            <SectionHeading title="Ricorrenze del conto" action="+ Aggiungi" onPress={() => openRecurrence(currentAccount.id)} />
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
            <SectionHeading title="Gestione conto" />
            {currentAccount.credit_limit_cents !== null && <Pressable accessibilityRole="button"
              style={styles.row} onPress={() => {
                const limit = currentAccount.credit_limit_cents;
                if (limit === null) return;
                const inputAmount = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
                setCreditLimit(inputAmount(limit));
                setCreditAvailable(inputAmount(limit + currentAccount.balance_cents));
                formSteps.reset();
                setCreditCardOpen(true);
              }}>
              <Text style={[styles.rowMain, styles.rowTitle]}>Correggi plafond e residuo</Text>
              <Text style={styles.rowChevron}>›</Text>
            </Pressable>}
            <Pressable style={styles.deleteEntry} accessibilityRole="button" onPress={() => {
              setDeleteTargetId(null);
              setDeleteOpen(true);
            }}>
              <View style={styles.deleteIcon}><Text style={styles.deleteIconText}>×</Text></View>
              <View style={styles.rowMain}><Text style={styles.deleteEntryTitle}>Elimina sottoconto</Text>
                <Text style={styles.deleteEntryHint}>Chiudi il sottoconto e conserva lo storico</Text></View>
              <Text style={styles.deleteChevron}>›</Text>
            </Pressable>
          </>}

          {tab === 'recurrences' && <>
            <View style={styles.pageHeading}>
              <Text style={[styles.pageTitle, styles.inlineTitle]}>Ricorrenze</Text>
              <Pressable style={styles.addAction} onPress={() => openRecurrence()} accessibilityRole="button">
                <Text style={styles.addActionText}>+  Aggiungi</Text>
              </Pressable>
            </View>
            <SectionHeading title={monthLabel} />
            <View style={styles.accountsTotal}>
              <Text style={styles.accountsTotalLabel}>Totale previsto del mese</Text>
              <Text style={styles.accountsTotalValue}>{euro(monthlyRecurringRecorded + monthlyRecurringRemaining)}</Text>
            </View>
            <View style={styles.detailGroup}>
              <DetailLine label="Già registrato" value={euro(monthlyRecurringRecorded)} />
              <DetailLine label="Ancora da pagare" value={euro(monthlyRecurringRemaining)} />
            </View>
            <View style={styles.accountsTotal}>
              <Text style={styles.accountsTotalLabel}>{pendingCount} da registrare</Text>
              <Text style={styles.accountsTotalValue}>{euro(pendingTotal)}</Text>
            </View>
            {dueItems.map(item => <View key={item.id} style={[styles.recurrenceCard, styles.dueCard]}>
              <View style={styles.recurrenceTop}>
                <Text style={styles.recurrenceName}>{item.description}</Text>
                <Text style={styles.recurrenceAmount}>{euro(item.amount_cents)}</Text>
              </View>
              <Text style={styles.muted}>Scadenza {formatDate(item.next_due_date)}  ·  {item.account_name}</Text>
              <View style={styles.recurrenceActions}>
                <Pressable style={styles.manageButton} onPress={() => openRecurrenceDetails(item)} accessibilityRole="button">
                  <Text style={styles.manageText}>Gestisci</Text>
                </Pressable>
                <Pressable style={styles.confirmCompact} disabled={busy} onPress={() => confirmDue(item)}>
                  <Text style={styles.confirmCompactText}>Registra pagamento</Text>
                </Pressable>
              </View>
            </View>)}
            {recurrences.length === 0 && <Text style={styles.empty}>Aggiungi la prima spesa ricorrente per iniziare.</Text>}
            {otherRecurrences.length > 0 && <SectionHeading title={`Programmate e in pausa · ${otherRecurrences.length}`} />}
            {otherRecurrences.map(item => <Pressable key={item.id} style={styles.recurrenceCard}
              accessibilityRole="button" onPress={() => openRecurrenceDetails(item)}>
              <View style={styles.recurrenceTop}>
                <Text style={styles.recurrenceName}>{item.description}</Text>
                <Text style={styles.recurrenceAmount}>{euro(item.amount_cents)}</Text>
              </View>
              <Text style={styles.muted}>{frequencyLabel[item.frequency]}  ·  {item.account_name}</Text>
              <Text style={styles.recurrenceNext}>{item.active ? `Prossima: ${formatDate(item.next_due_date)}` : 'In pausa'}  ›</Text>
            </Pressable>)}
          </>}
          {tab === 'obligations' && <ObligationsScreen accounts={accounts} obligations={obligations} onChanged={refresh} />}
          {tab === 'statistics' && <>
            <View style={styles.pageHeading}>
              <Text style={styles.pageTitle}>Statistiche</Text>
              <Pressable style={styles.analysisFilterButton} accessibilityRole="button"
                accessibilityState={{ expanded: historyFiltersOpen }} onPress={() => setHistoryFiltersOpen(!historyFiltersOpen)}>
                <Text style={styles.link}>Filtri{historyFilterCount > 0 ? ` · ${historyFilterCount}` : ''}</Text>
              </Pressable>
            </View>
            <View style={styles.analysisPeriod}>
              {!allHistory && <Pressable style={styles.analysisArrow} accessibilityRole="button"
                accessibilityLabel="Mese precedente" onPress={() => shiftHistoryMonth(-1)}>
                <Text style={styles.analysisArrowText}>‹</Text>
              </Pressable>}
              <Text style={styles.analysisMonth}>{allHistory ? 'Tutto lo storico' :
                new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(historyMonthDate)}</Text>
              {!allHistory && <Pressable style={styles.analysisArrow} accessibilityRole="button"
                accessibilityLabel="Mese successivo" onPress={() => shiftHistoryMonth(1)}>
                <Text style={styles.analysisArrowText}>›</Text>
              </Pressable>}
            </View>
            {historyFiltersOpen && <View style={styles.analysisFilters}>
              <Choices value={allHistory ? 'all' : 'month'} onChange={value => {
                setAllHistory(value === 'all');
                setHistoryLimit(30);
              }} choices={[{ value: 'month', label: 'Per mese' }, { value: 'all', label: 'Tutto lo storico' }]} />
              <TextInput style={styles.input} placeholder="Cerca per descrizione, conto o data" accessibilityLabel="Cerca movimenti"
                value={historyQuery} onChangeText={value => { setHistoryQuery(value); setHistoryLimit(30); }} />
              <SelectField label="Sottoconto" value={historyAccount}
                options={[{ value: 0, label: 'Tutti i sottoconti' }, ...accountChoices]}
                onChange={id => { setHistoryAccount(id); setHistoryLimit(30); }} />
            </View>}
            {historyFilterCount > 0 && <View style={styles.analysisScope}>
              <Text style={[styles.rowMain, styles.muted]}>{[historyAccountLabel, historySearch ? `«${historyQuery.trim()}»` : null].filter(Boolean).join(' · ')}</Text>
              <Pressable accessibilityRole="button" onPress={() => { setHistoryAccount(0); setHistoryQuery(''); setHistoryLimit(30); }}>
                <Text style={styles.link}>Azzera filtri</Text>
              </Pressable>
            </View>}
            <View style={styles.analysisCard}>
              <View style={styles.analysisTotals}>
                <View style={styles.rowMain}>
                  <Text style={styles.statLabel}>Uscite</Text>
                  <Text style={styles.negative}>{euro(historyExpenses)}</Text>
                </View>
                <View style={styles.rowMain}>
                  <Text style={styles.statLabel}>Entrate</Text>
                  <Text style={styles.positive}>{euro(historyIncome)}</Text>
                </View>
              </View>
              <View style={styles.analysisNet}>
                <Text style={[styles.rowMain, styles.rowTitle]}>Entrate meno uscite</Text>
                <Text style={styles.rowAmount}>{euro(historyIncome - historyExpenses)}</Text>
              </View>
            </View>
            {topExpenses.length > 0 && <>
              <SectionHeading title="Dove hai speso di più" />
              <View style={styles.analysisCard}>{topExpenses.map(item => (
                <View key={item.label} style={styles.expenseBreakdown}>
                  <View style={styles.analysisExpenseRow}>
                    <Text style={[styles.rowMain, styles.rowTitle]}>{item.label}</Text>
                    <Text style={styles.detailValue}>{euro(item.cents)}</Text>
                  </View>
                  <Text style={styles.muted}>{item.count} {item.count === 1 ? 'spesa' : 'spese'} · {Math.round(100 * item.cents / historyExpenses)}% delle uscite</Text>
                  <View style={styles.expenseTrack}>
                    <View style={[styles.expenseFill, { width: `${100 * item.cents / historyExpenses}%` }]} />
                  </View>
                </View>
              ))}</View>
            </>}
            <SectionHeading title={`Movimenti · ${historyResults.length}`} />
            {historyResults.length === 0 && <Text style={styles.empty}>Nessun movimento trovato.</Text>}
            {historyResults.slice(0, historyLimit).map(item => <MovementRow key={item.id} item={item} />)}
            {historyResults.length > historyLimit && <Button label="Mostra altri movimenti" onPress={() => setHistoryLimit(historyLimit + 30)} />}
          </>}
          {tab === 'settings' && <>
            <Pressable style={styles.backButton} onPress={() => changeTab('home')} accessibilityRole="button">
              <Text style={styles.back}>‹  Torna alla Home</Text>
            </Pressable>
            <Text style={styles.pageTitle}>Impostazioni</Text>
            <SectionHeading title="Backup" />
            <Button label="Esporta tutti i dati in CSV" disabled={busy} onPress={() => run(() => exportCsv(db))} />
            {groups.length === 0 && accounts.length === 0 && obligations.length === 0 && <>
              <Button label="Importa dati iniziali" onPress={() => setImportOpen(true)} />
            </>}
            <View style={styles.settingsDanger}>
              <Text style={styles.settingsDangerTitle}>Riparti da zero</Text>
              <Text style={styles.settingsDangerText}>Elimina conti, movimenti, ricorrenze, debiti e crediti. Non si può annullare.</Text>
              <Pressable style={[styles.settingsWipeButton, busy && styles.disabled]} disabled={busy}
                accessibilityRole="button" onPress={() => Alert.alert(
                  'Cancellare tutti i dati?',
                  'Tutti i dati di Contability su questo telefono saranno eliminati. Non potrai recuperarli dall’app.',
                  [
                    { text: 'Annulla', style: 'cancel' },
                    { text: 'Cancella tutto', style: 'destructive', onPress: () => run(
                      () => wipeAllData(db),
                      () => { setSelectedAccountId(null); changeTab('home'); },
                    ) },
                  ],
                )}><Text style={styles.settingsWipeText}>Cancella tutti i dati</Text></Pressable>
            </View>
          </>}
        </>}
      </ScrollView>

      {tab !== 'settings' && <View style={styles.tabs}>
        {([['home', 'Home'], ['accounts', 'Conti'], ['statistics', 'Statistiche'], ['recurrences', 'Ricorrenze'], ['obligations', 'Debiti']] as const).map(([key, label]) =>
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
            style={[styles.tab, tab === key && styles.tabActive]} onPress={() => changeTab(key)}>
            <Text style={[styles.tabIcon, tab === key && styles.tabIconActive]}>
              {key === 'home' ? '⌂' : key === 'accounts' ? '▤' : key === 'statistics' ? '▥' : key === 'recurrences' ? '↻' : '⇄'}
            </Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
          </Pressable>)}
      </View>}
    </KeyboardAvoidingView>

    <Modal visible={selectedPending !== null} animationType="slide" onRequestClose={() => setSelectedPending(null)}>
      {selectedPending && <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <FormHeader title="Trasferimento pendente" saveLabel="Arrivato" disabled={busy}
          onClose={() => setSelectedPending(null)} onSave={() => run(
            () => settlePendingTransfer(db, selectedPending.id, arrivalDate),
            () => setSelectedPending(null),
          )} />
        <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent}>
          <DetailLine label="Da" value={selectedPending.from_name} />
          <DetailLine label="A" value={selectedPending.to_name} />
          <DetailLine label="Importo" value={euro(selectedPending.amount_cents)} />
          <DetailLine label="Inviato il" value={formatDate(selectedPending.sent_date)} />
          {!!selectedPending.description && <DetailLine label="Nota" value={selectedPending.description} />}
          <DateField label="Data di arrivo" value={arrivalDate} onChange={setArrivalDate} />
          <Text style={styles.formIntro}>Tocca Arrivato per registrare il trasferimento e aggiornare i saldi.</Text>
          <Pressable style={styles.destructiveAction} accessibilityRole="button" disabled={busy}
            onPress={() => Alert.alert('Annullare il trasferimento pendente?', 'Verrà rimosso dalla lista.', [
              { text: 'Indietro', style: 'cancel' },
              { text: 'Annulla trasferimento', style: 'destructive', onPress: () => run(
                () => cancelPendingTransfer(db, selectedPending.id), () => setSelectedPending(null),
              ) },
            ])}><Text style={styles.destructiveText}>Annulla trasferimento</Text></Pressable>
        </ScrollView>
      </SafeAreaView></SafeAreaProvider>}
    </Modal>
    <Modal visible={creditCardOpen && !!currentAccount} animationType="slide" onRequestClose={() => formSteps.back(() => setCreditCardOpen(false))}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <StepForm flow={formSteps} title="Carta di credito" onClose={() => setCreditCardOpen(false)}
          disabled={busy} onSave={() => run(async () => {
            if (!currentAccount) return;
            await syncCreditCard(db, currentAccount.id, parseCents(creditLimit), parseSignedCents(creditAvailable));
          }, () => setCreditCardOpen(false))} steps={[
          { title: 'Limite della carta', ready: !!creditLimit.trim(), content: <>
            <Field label="Plafond totale (€)" value={creditLimit} onChangeText={setCreditLimit} numeric placeholder="Es. 3000,00" />
          </> },
          { title: 'Credito disponibile', ready: !!creditAvailable.trim(), content: <>
            <Field label="Credito residuo (€)" value={creditAvailable} onChangeText={setCreditAvailable} signed placeholder="Es. 2738,61" />
            <Text style={styles.fieldHint}>Inserisci il residuo mostrato dall’app della carta per allineare il saldo.</Text>
          </> },
        ]} />
      </SafeAreaView></SafeAreaProvider>
    </Modal>
    <Modal visible={importOpen} animationType="slide" onRequestClose={() => setImportOpen(false)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <FormHeader title="Importa dati iniziali" saveLabel="Importa" onClose={() => setImportOpen(false)}
          disabled={busy || !importText.trim()} onSave={() => run(
            () => importInitialData(db, importText),
            () => { setImportText(''); setImportOpen(false); changeTab('home'); },
          )} />
        <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
          <TextInput style={[styles.input, { minHeight: 140, textAlignVertical: 'top' }]}
            multiline autoCorrect={false} autoCapitalize="none" accessibilityLabel="Dati da importare"
            placeholder="Incolla qui il blocco dei dati" value={importText} onChangeText={setImportText} />
        </ScrollView>
      </SafeAreaView></SafeAreaProvider>
    </Modal>
    <Modal visible={deleteOpen} animationType="slide" onRequestClose={() => setDeleteOpen(false)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}>
          <Text style={styles.cardTitle}>Elimina sottoconto</Text>
          <Pressable onPress={() => setDeleteOpen(false)}><Text style={styles.link}>Chiudi</Text></Pressable>
        </View>
        {currentAccount && <>
          <ScrollView style={styles.flex} contentContainerStyle={styles.modalContent}>
            <View style={styles.deleteHero}>
              <Text style={styles.deleteEyebrow}>SOTTOCONTO DA ELIMINARE</Text>
              <Text style={styles.deleteHeroTitle}>{currentAccount.label}</Text>
              <Text style={styles.deleteHeroAmount}>{euro(currentAccount.balance_cents)}</Text>
            </View>
            <Text style={styles.deleteExplanation}>{currentAccount.balance_cents === 0
              ? 'Il saldo è zero. I movimenti già registrati resteranno nello storico.'
              : 'Per chiudere questo conto, trasferisci prima il saldo o il debito su un altro conto. Lo storico resterà disponibile.'}</Text>
            {accounts.length > 1 && <SelectField label={currentAccount.balance_cents === 0
              ? 'Sposta le ricorrenze su (facoltativo)' : 'Trasferisci saldo e ricorrenze su'}
              options={accountChoices.filter(choice => choice.value !== currentAccount.id)}
              value={deleteTargetId} onChange={setDeleteTargetId} />}
            {currentAccount.balance_cents === 0 && deleteTargetId === null &&
              <Text style={styles.deleteExplanation}>Le ricorrenze collegate saranno messe in pausa.</Text>}
            {currentAccount.balance_cents !== 0 && accounts.length === 1 &&
              <View style={styles.deleteWarning}><Text style={styles.deleteWarningText}>Crea prima un altro conto per trasferire il saldo.</Text></View>}
            <Pressable style={[styles.deleteConfirm, (busy || (currentAccount.balance_cents !== 0 && deleteTargetId === null)) && styles.disabled]}
              disabled={busy || (currentAccount.balance_cents !== 0 && deleteTargetId === null)}
              accessibilityRole="button" onPress={() => Alert.alert('Elimina sottoconto', `Eliminare ${currentAccount.label}?`, [
                { text: 'Annulla', style: 'cancel' },
                { text: 'Elimina', style: 'destructive', onPress: () => run(
                  () => closeAccount(db, currentAccount.id, deleteTargetId),
                  () => { setDeleteOpen(false); setSelectedAccountId(null); },
                ) },
              ])}><Text style={styles.deleteConfirmText}>Conferma eliminazione</Text></Pressable>
            <Pressable style={styles.cancelDelete} onPress={() => setDeleteOpen(false)} accessibilityRole="button">
              <Text style={styles.cancelDeleteText}>Torna al conto</Text>
            </Pressable>
          </ScrollView>
        </>}
      </SafeAreaView></SafeAreaProvider>
    </Modal>

    <Modal visible={movementOpen} animationType="slide" onRequestClose={() => formSteps.back(() => setMovementOpen(false))}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <StepForm flow={formSteps} title={editingMovementId !== null ? 'Modifica movimento' : kind === 'expense' ? 'Nuova uscita' : kind === 'income' ? 'Nuova entrata' : 'Nuovo trasferimento'}
          onClose={() => setMovementOpen(false)} disabled={busy || accounts.length === 0}
          onSave={() => run(async () => {
              if (kind !== 'income' && fromId === null) throw new Error('Scegli il conto di origine.');
              if (kind !== 'expense' && toId === null) throw new Error('Scegli il conto di destinazione.');
              const fromAccountId = kind === 'income' ? null : fromId;
              const toAccountId = kind === 'expense' ? null : toId;
              if (editingMovementId === null) {
                if (kind === 'transfer' && transferPending && fromAccountId !== null && toAccountId !== null) {
                  await addPendingTransfer(db, parseCents(amount), date, description, fromAccountId, toAccountId);
                } else {
                  await addMovement(db, kind, parseCents(amount), date, description, fromAccountId, toAccountId);
                }
              } else {
                await updateMovement(db, editingMovementId, {
                  kind, amount_cents: parseCents(amount), date, description,
                  from_account_id: fromAccountId, to_account_id: toAccountId,
                });
              }
            }, () => setMovementOpen(false))} steps={[
          { title: kind === 'transfer' ? 'Importo del trasferimento' : 'Importo e descrizione', ready: !!amount.trim(), content: <>
            {editingMovement?.recurrence_id != null
              ? <Text style={styles.formIntro}>Spesa confermata da una ricorrenza. Le modifiche a questo movimento non cambiano le scadenze future.</Text>
              : editingMovementId !== null && <>
                <Text style={styles.label}>Tipo di movimento</Text>
                <Choices value={kind} onChange={setKind} choices={[
                  { value: 'expense', label: 'Uscita' }, { value: 'income', label: 'Entrata' }, { value: 'transfer', label: 'Trasferimento' },
                ]} />
              </>}
            {kind === 'transfer' && <Text style={styles.formIntro}>Sposta denaro tra due conti. Non verrà conteggiato come entrata o uscita.</Text>}
            <Field label="Importo (€)" value={amount} onChangeText={setAmount} numeric placeholder="0,00" />
            {kind !== 'transfer' && <DescriptionField value={description} onChange={setDescription} suggestions={descriptions} />}
          </> },
          { title: 'Sottoconti', ready: (kind === 'income' || fromId !== null) &&
            (kind === 'expense' || toId !== null) && (kind !== 'transfer' || fromId !== toId), content: <>
            {kind !== 'income' && <SelectField label="Sottoconto di origine" options={accountChoices} value={fromId} onChange={id => {
              setFromId(id);
              if (kind === 'transfer' && toId === id) setToId(null);
            }} />}
            {kind !== 'expense' && <SelectField label="Sottoconto di destinazione"
              options={kind === 'transfer' ? accountChoices.filter(choice => choice.value !== fromId) : accountChoices}
              value={toId} onChange={setToId} />}
            </> },
            { title: 'Data e dettagli', content: <>
            {kind === 'transfer' && editingMovementId === null && <View style={styles.row}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>In attesa di arrivo</Text>
                <Text style={styles.muted}>I saldi si aggiornano quando registri l’arrivo.</Text>
              </View>
              <Switch value={transferPending} onValueChange={setTransferPending} accessibilityLabel="In attesa di arrivo" />
            </View>}
            <DateField label={kind === 'transfer' && editingMovementId === null && transferPending ? 'Data di invio' : 'Data'} value={date} onChange={setDate} />
            {kind === 'transfer' && <Field label="Nota facoltativa" value={description} onChangeText={setDescription} />}
            {editingMovementId !== null && <Pressable style={styles.destructiveAction} onPress={() => {
              const id = editingMovementId;
              Alert.alert(editingMovement?.kind === 'transfer' ? 'Elimina trasferimento' : 'Elimina movimento', editingMovement?.kind === 'transfer'
                ? 'Il trasferimento sparirà da entrambi i sottoconti e i due saldi verranno ricalcolati.'
                : editingMovement?.recurrence_id != null
                ? 'Eliminare questa spesa? Se era l’ultima conferma, la scadenza tornerà da confermare.'
                : 'Eliminare questo movimento? Il saldo dei conti verrà aggiornato.', [
                { text: 'Annulla', style: 'cancel' },
                { text: 'Elimina', style: 'destructive', onPress: () => run(() => deleteMovement(db, id), () => setMovementOpen(false)) },
              ]);
            }}><Text style={styles.destructiveText}>Elimina movimento</Text></Pressable>}
            </> },
          ]} />
        </SafeAreaView></SafeAreaProvider>
      </Modal>
      <Modal visible={accountOpen} animationType="slide" onRequestClose={() => formSteps.back(() => setAccountOpen(false))}>
        <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
          <StepForm flow={formSteps} title={groupId === null ? 'Nuovo conto' : 'Nuovo sottoconto'}
            onClose={() => setAccountOpen(false)} disabled={busy}
            onSave={() => run(
              () => {
                const limit = accountType === 'credit' ? parseCents(creditLimit) : null;
                const balance = limit === null ? parseSignedCents(opening.trim() || '0') : parseSignedCents(creditAvailable) - limit;
                return groupId === null
                  ? addAccountGroup(db, accountName, subName, balance, limit, accountType === 'cash')
                  : addAccount(db, subName, balance, groupId, limit, accountType === 'cash');
              },
              () => { setAccountOpen(false); changeTab('accounts'); },
            )} steps={[
            { title: 'Nome e tipo', ready: !!subName.trim() && (groupId !== null || !!accountName.trim()), content: <>
            {groupId === null && <Field label="Nome del conto" value={accountName} onChangeText={setAccountName} placeholder="Es. Intesa" />}
            <Field label={groupId === null ? 'Nome del primo sottoconto' : 'Nome del sottoconto'} value={subName}
              onChangeText={setSubName} placeholder="Es. Risparmio" />
            <Text style={styles.label}>Tipo di sottoconto</Text>
            <Choices value={accountType} onChange={setAccountType} choices={[
              { value: 'debit', label: 'Debito' }, { value: 'credit', label: 'Credito' }, { value: 'cash', label: 'Contanti' },
            ]} />
            </> },
            { title: 'Saldo di partenza', ready: accountType !== 'credit' || !!(creditLimit.trim() && creditAvailable.trim()), content: <>
            {accountType === 'credit' ? <>
              <Field label="Plafond totale (€)" value={creditLimit} onChangeText={setCreditLimit} numeric placeholder="0,00" />
              <Field label="Credito residuo (€)" value={creditAvailable} onChangeText={setCreditAvailable} signed placeholder="0,00" />
            </> : <Field label="Saldo iniziale (€)" value={opening} onChangeText={setOpening} signed placeholder="0,00" />}
            </> },
          ]} />
        </SafeAreaView></SafeAreaProvider>
      </Modal>
      <Modal visible={recurrenceOpen} animationType="slide" onRequestClose={() => recurrenceMode === 'form' ? formSteps.back(closeRecurrence) : closeRecurrence()}>
        <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
          {recurrenceMode === 'details' && <View style={styles.modalHeader}>
              <Text style={styles.rowTitle}>Ricorrenza</Text>
              <Pressable onPress={() => setRecurrenceOpen(false)}><Text style={styles.link}>Chiudi</Text></Pressable>
            </View>}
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
              {selectedRecurrence.active && selectedRecurrence.next_due_date <= today() &&
                <View style={styles.detailPrimaryAction}>
                  <Button label={`Registra il pagamento del ${formatDate(selectedRecurrence.next_due_date)}`}
                    disabled={busy} onPress={() => confirmDue(selectedRecurrence)} />
                </View>}
              <Text style={styles.detailSectionTitle}>Gestione</Text>
              <Pressable style={styles.detailAction} onPress={() => editRecurrence(selectedRecurrence)} accessibilityRole="button">
                <View style={styles.detailActionIcon}><Text style={styles.detailActionSymbol}>✎</Text></View>
                <View style={styles.rowMain}>
                  <Text style={styles.detailActionTitle}>Modifica dettagli</Text>
                  <Text style={styles.detailActionHint}>Importo, conto, frequenza e data</Text>
                </View>
                <Text style={styles.rowChevron}>›</Text>
              </Pressable>
              <Pressable style={[styles.detailAction, styles.pauseAction]} disabled={busy}
                onPress={() => run(() => setRecurrenceActive(db, selectedRecurrence.id, !selectedRecurrence.active))}
                accessibilityRole="button">
                <View style={styles.pauseIcon}><Text style={styles.pauseSymbol}>{selectedRecurrence.active ? 'Ⅱ' : '▶'}</Text></View>
                <View style={styles.rowMain}>
                  <Text style={styles.pauseTitle}>{selectedRecurrence.active ? 'Metti in pausa' : 'Riprendi ricorrenza'}</Text>
                  <Text style={styles.detailActionHint}>{selectedRecurrence.active ? 'Non comparirà tra le spese da confermare' : 'Tornerà tra le spese da confermare alla scadenza'}</Text>
                </View>
                <Text style={styles.rowChevron}>›</Text>
              </Pressable>
              <SectionHeading title={`Movimenti con questo nome · ${recurrenceHistory.length}`} />
              {recurrenceHistory.length === 0 && <Text style={styles.empty}>Nessun movimento con questa descrizione.</Text>}
              {recurrenceHistory.map(item => <MovementRow key={item.id} item={item} />)}
            </ScrollView>
          </> : recurrenceMode === 'form' && <StepForm flow={formSteps}
            title={editingRecurrenceId === null ? 'Nuova ricorrenza' : 'Modifica ricorrenza'}
            onClose={closeRecurrence} disabled={busy || accounts.length === 0} onSave={saveRecurrence}
            steps={[
              { title: 'Descrizione e importo', ready: !!(recDescription.trim() && recAmount.trim()), content: <>
              <DescriptionField value={recDescription} onChange={setRecDescription} suggestions={descriptions} />
              <Field label="Importo (€)" value={recAmount} onChangeText={setRecAmount} numeric placeholder="0,00" />
            </> },
            { title: 'Frequenza e scadenza', content: <>
              <Text style={styles.label}>Frequenza</Text>
              <Choices value={frequency} onChange={setFrequency} choices={[
                { value: 'weekly', label: 'Settimanale' }, { value: 'monthly', label: 'Mensile' }, { value: 'yearly', label: 'Annuale' },
              ]} />
              <DateField label={editingRecurrenceId === null ? 'Prima scadenza' : 'Prossima scadenza'} value={dueDate} onChange={setDueDate} />
            </> },
            { title: 'Sottoconto', ready: recAccountId !== null, content: <>
              <SelectField label="Sottoconto da addebitare" options={accountChoices} value={recAccountId} onChange={setRecAccountId} />
            </> },
          ]} />}
      </SafeAreaView></SafeAreaProvider>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: '#f6f7f3' },
  content: { paddingHorizontal: 20, paddingTop: 26, paddingBottom: 44 },
  eyebrow: { color: '#65796d', fontSize: 11, fontWeight: '800', letterSpacing: 1.8, marginBottom: 9 },
  pageHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  settingsShortcut: { borderWidth: 1, borderColor: '#cbded1', backgroundColor: '#eaf3ec', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 9, minHeight: 40, justifyContent: 'center', marginLeft: 8 },
  settingsShortcutText: { color: '#176451', fontSize: 12, fontWeight: '800' },
  pageSubhead: { color: '#697a71', fontSize: 14, lineHeight: 20, marginBottom: 20 },
  pageTitle: { color: '#172e28', fontSize: 32, fontWeight: '800', letterSpacing: -0.9, marginBottom: 7 },
  inlineTitle: { marginBottom: 0 },
  addAction: { backgroundColor: '#195b4c', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 44, justifyContent: 'center' },
  addActionText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  sectionTitle: { color: '#172e28', fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, marginBottom: 12 },
  sectionAction: { color: '#176451', fontSize: 13, fontWeight: '800', paddingVertical: 5 },
  showMore: { alignItems: 'center', paddingVertical: 14 },
  showMoreText: { color: '#176451', fontSize: 14, fontWeight: '800' },
  quickActions: { flexDirection: 'row', gap: 9, marginBottom: 2 },
  quickAction: { flex: 1, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#e5e9e2', paddingVertical: 15, paddingHorizontal: 4, alignItems: 'center', gap: 9, minHeight: 96 },
  quickIcon: { width: 35, height: 35, borderRadius: 12, backgroundColor: '#e5f1eb', alignItems: 'center', justifyContent: 'center' },
  quickSymbol: { color: '#176451', fontSize: 22, fontWeight: '700', lineHeight: 25 },
  quickLabel: { color: '#25453a', fontSize: 12, fontWeight: '800', textAlign: 'center' },
  summary: { backgroundColor: '#173e35', borderRadius: 24, padding: 22, marginBottom: 2, minHeight: 161, justifyContent: 'center' },
  summaryLabel: { color: '#a9cdbd', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  summaryValue: { color: '#fff', fontSize: 34, fontWeight: '800', letterSpacing: -0.8, marginTop: 10 },
  summaryFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 15 },
  summaryHint: { color: '#bad1c5', fontSize: 12, marginTop: 6 },
  stats: { flexDirection: 'row', gap: 10, marginBottom: 2 },
  stat: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e9e2', borderRadius: 18, paddingVertical: 17, paddingHorizontal: 16, minHeight: 88 },
  statDivider: {},
  incomeStat: { borderTopWidth: 3, borderTopColor: '#348c6a' },
  expenseStat: { borderTopWidth: 3, borderTopColor: '#c9816f' },
  statLabel: { color: '#65786d', fontSize: 12, fontWeight: '700', marginBottom: 8 },
  analysisFilterButton: { backgroundColor: '#e5efe8', borderRadius: 12, minHeight: 44, justifyContent: 'center' },
  analysisPeriod: { minHeight: 48, flexDirection: 'row', alignItems: 'center', marginTop: 6, marginBottom: 12, backgroundColor: '#e5efe8', borderRadius: 14 },
  analysisMonth: { flex: 1, textAlign: 'center', color: '#173e35', fontSize: 16, fontWeight: '800', textTransform: 'capitalize' },
  analysisArrow: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  analysisArrowText: { color: '#176451', fontSize: 26 },
  analysisFilters: { padding: 14, marginBottom: 12, backgroundColor: '#fff', borderRadius: 16, gap: 8 },
  analysisScope: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  analysisCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e9e2', borderRadius: 16, paddingHorizontal: 15 },
  analysisTotals: { flexDirection: 'row', gap: 12, paddingVertical: 16 },
  analysisNet: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#dce8df', paddingVertical: 12 },
  analysisExpenseRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  expenseBreakdown: { paddingVertical: 10 },
  expenseTrack: { height: 5, marginTop: 6, borderRadius: 3, backgroundColor: '#e5efe8', overflow: 'hidden' },
  expenseFill: { height: 5, backgroundColor: '#28745f', borderRadius: 3 },
  positive: { color: '#176451', fontSize: 18, fontWeight: '800' },
  negative: { color: '#b34c43', fontSize: 18, fontWeight: '800' },
  dueBanner: { backgroundColor: '#fff4e4', borderWidth: 1, borderColor: '#f1d8b8', borderRadius: 17, paddingVertical: 16, paddingHorizontal: 17, marginTop: 18, flexDirection: 'row', alignItems: 'center', gap: 12 },
  dueTitle: { color: '#633f23', fontSize: 15, fontWeight: '800' },
  dueHint: { color: '#906c4b', fontSize: 12, marginTop: 4 },
  dueCount: { color: '#955225', fontSize: 17, fontWeight: '800' },
  obligationsPreview: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e9e2', borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  obligationsPreviewCell: { flex: 1 },
  obligationsPreviewLabel: { color: '#6f8175', fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  obligationsPreviewCredit: { color: '#176451', fontSize: 17, fontWeight: '800', marginTop: 6 },
  obligationsPreviewDebt: { color: '#b04e3e', fontSize: 17, fontWeight: '800', marginTop: 6 },
  row: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e8ebe6', borderRadius: 17, padding: 15, marginBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 73 },
  movementBadge: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  incomeBadge: { backgroundColor: '#e4f0e9' },
  expenseBadge: { backgroundColor: '#f9eae7' },
  transferBadge: { backgroundColor: '#e8eef5' },
  movementBadgeText: { color: '#285d80', fontSize: 19, fontWeight: '700' },
  incomeBadgeText: { color: '#1e5b4b' },
  expenseBadgeText: { color: '#b04d43' },
  accountsTotal: { backgroundColor: '#e5efe8', borderRadius: 14, padding: 13, marginTop: 12, marginBottom: 14, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  accountsTotalLabel: { color: '#537264', fontSize: 13, fontWeight: '700' },
  accountsTotalValue: { color: '#173e35', fontSize: 20, fontWeight: '800' },
  accountGroup: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ebe4', borderRadius: 16, marginBottom: 12, overflow: 'hidden' },
  accountGroupHeader: { backgroundColor: '#edf4ee', padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  accountGroupName: { flex: 1, color: '#173e35', fontSize: 17, fontWeight: '800' },
  accountGroupValue: { color: '#173e35', fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  accountDebt: { color: '#a83831' },
  accountCard: { paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e4ebe5', flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46 },
  accountName: { color: '#1d352c', fontSize: 16, fontWeight: '800' },
  accountBalance: { color: '#173e35', fontSize: 16, fontWeight: '800' },
  accountAside: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  accountChevron: { color: '#8ba398', fontSize: 23, lineHeight: 24 },
  rowMain: { flex: 1 },
  rowTitle: { color: '#20382e', fontSize: 14, fontWeight: '800', flexShrink: 1 },
  rowAmount: { color: '#176451', fontSize: 14, fontWeight: '800' },
  rowChevron: { color: '#9aa99e', fontSize: 21, lineHeight: 23 },
  muted: { color: '#718177', fontSize: 12, marginTop: 5, lineHeight: 17 },
  empty: { color: '#708076', marginBottom: 8, paddingVertical: 12, fontSize: 13, lineHeight: 19 },
  emptyCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e9e2', borderRadius: 20, padding: 21, marginVertical: 8 },
  emptyTitle: { color: '#203c32', fontSize: 18, fontWeight: '800' },
  emptyCopy: { color: '#72847a', fontSize: 13, lineHeight: 20, marginTop: 7, marginBottom: 12 },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 17, marginTop: 17, marginBottom: 12 },
  cardTitle: { color: '#203c32', fontSize: 17, fontWeight: '700', marginBottom: 12 },
  deleteEntry: { backgroundColor: '#fff6f4', borderWidth: 1.5, borderColor: '#e1a79d', borderRadius: 18, padding: 16, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76 },
  deleteIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#f8ddd8', alignItems: 'center', justifyContent: 'center' },
  deleteIconText: { color: '#ae4338', fontSize: 27, lineHeight: 30, fontWeight: '600' },
  deleteEntryTitle: { color: '#a83831', fontSize: 15, fontWeight: '800' },
  deleteEntryHint: { color: '#936a64', fontSize: 12, marginTop: 4 },
  deleteChevron: { color: '#b96b62', fontSize: 23 },
  deleteHero: { backgroundColor: '#fff1ed', borderWidth: 1, borderColor: '#edc8c0', borderRadius: 20, padding: 22, marginBottom: 20 },
  deleteEyebrow: { color: '#a34c40', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  deleteHeroTitle: { color: '#52342f', fontSize: 22, fontWeight: '800', marginTop: 12 },
  deleteHeroAmount: { color: '#a83831', fontSize: 25, fontWeight: '800', marginTop: 5 },
  deleteExplanation: { color: '#5f6e64', fontSize: 14, lineHeight: 21, marginBottom: 20 },
  deleteWarning: { backgroundColor: '#fff4e4', borderRadius: 13, padding: 16 },
  deleteWarningText: { color: '#7b542c', fontSize: 13, lineHeight: 19 },
  deleteConfirm: { backgroundColor: '#af443b', borderRadius: 13, minHeight: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15, marginTop: 16 },
  deleteConfirmText: { color: '#fff', fontSize: 14, fontWeight: '800', textAlign: 'center' },
  settingsDanger: { backgroundColor: '#fff6f4', borderWidth: 1.5, borderColor: '#e1a79d', borderRadius: 18, padding: 20, marginTop: 12 },
  settingsDangerTitle: { color: '#a83831', fontSize: 17, fontWeight: '800' },
  settingsDangerText: { color: '#856760', fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 17 },
  settingsWipeButton: { backgroundColor: '#af443b', borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  settingsWipeText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  cancelDelete: { alignItems: 'center', padding: 15, marginTop: 3 },
  cancelDeleteText: { color: '#476357', fontSize: 14, fontWeight: '800' },
  destructiveAction: { paddingVertical: 18, alignItems: 'center', marginTop: 8, borderWidth: 1, borderColor: '#e7b6ac', backgroundColor: '#fff4f1', borderRadius: 13 },
  destructiveText: { color: '#a83831', fontSize: 14, fontWeight: '800' },
  field: { marginBottom: 19 },
  fieldHint: { color: '#6c7d72', fontSize: 13, lineHeight: 19, marginTop: -7, marginBottom: 15 },
  label: { color: '#3e5a4b', fontSize: 13, fontWeight: '800', marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#d6e0d7', borderRadius: 13, paddingHorizontal: 15, paddingVertical: 13, color: '#203c32', fontSize: 16, backgroundColor: '#fff', minHeight: 50 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 20 },
  choice: { borderWidth: 1, borderColor: '#d6e0d8', borderRadius: 13, paddingHorizontal: 15, paddingVertical: 11, minHeight: 45, justifyContent: 'center', backgroundColor: '#fff' },
  choiceSelected: { backgroundColor: '#e1efe6', borderColor: '#348469' },
  choiceText: { color: '#57675c', fontSize: 13, fontWeight: '700' },
  choiceTextSelected: { color: '#176451', fontWeight: '800' },
  button: { backgroundColor: '#195b4c', borderRadius: 13, paddingVertical: 14, paddingHorizontal: 17, alignItems: 'center', justifyContent: 'center', minHeight: 50, marginTop: 8 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '800' },
  secondaryButton: { backgroundColor: '#dcece3' },
  secondaryButtonText: { color: '#1e5b4b' },
  disabled: { opacity: 0.45 },
  hint: { color: '#7a847d', fontSize: 12, marginTop: 9 },
  backButton: { alignSelf: 'flex-start', marginBottom: 22, minHeight: 36, justifyContent: 'center' },
  back: { color: '#176451', fontSize: 14, fontWeight: '800' },
  link: { color: '#176451', fontSize: 14, fontWeight: '800', padding: 8 },
  allClear: { backgroundColor: '#edf5ee', borderRadius: 17, padding: 17, flexDirection: 'row', alignItems: 'center', gap: 13 },
  allClearIcon: { color: '#176451', fontSize: 20, fontWeight: '800' },
  allClearTitle: { color: '#1d533e', fontSize: 15, fontWeight: '800' },
  allClearHint: { color: '#66816f', fontSize: 12, marginTop: 4 },
  recurrenceCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ece6', borderRadius: 18, padding: 17, marginBottom: 10 },
  dueCard: { backgroundColor: '#fffaf3', borderColor: '#ebd6b9', borderLeftWidth: 4, paddingLeft: 15 },
  dueEyebrow: { color: '#9b5b2f', fontSize: 10, fontWeight: '800', letterSpacing: 1.1, marginBottom: 9 },
  recurrenceTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  recurrenceName: { flex: 1, color: '#203c32', fontSize: 16, fontWeight: '800' },
  recurrenceAmount: { color: '#176451', fontSize: 17, fontWeight: '800' },
  recurrenceNext: { color: '#718177', fontSize: 12, marginTop: 6 },
  recurrenceActions: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 16 },
  manageButton: { borderWidth: 1, borderColor: '#c9dcd0', borderRadius: 11, paddingHorizontal: 14, paddingVertical: 10, marginLeft: 'auto', minHeight: 42, justifyContent: 'center' },
  manageText: { color: '#176451', fontSize: 13, fontWeight: '800' },
  statusPill: { backgroundColor: '#e5f1e9', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start' },
  statusPaused: { backgroundColor: '#eef0ed' },
  statusText: { color: '#1e5b4b', fontSize: 11, fontWeight: '700' },
  statusPausedText: { color: '#6f7a72' },
  confirmCompact: { backgroundColor: '#195b4c', borderRadius: 11, paddingHorizontal: 14, paddingVertical: 10, minHeight: 42, justifyContent: 'center' },
  confirmCompactText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  detailHero: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e9e2', borderRadius: 20, padding: 22, marginBottom: 14 },
  detailEyebrow: { color: '#72847a', fontSize: 10, fontWeight: '700', letterSpacing: 1.1 },
  detailTitle: { color: '#203c32', fontSize: 21, fontWeight: '800', marginTop: 9 },
  detailAmount: { color: '#1e5b4b', fontSize: 28, fontWeight: '800', marginTop: 8 },
  detailGroup: { backgroundColor: '#fff', borderRadius: 17, paddingHorizontal: 17, marginBottom: 22 },
  detailLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e4ebe5' },
  detailLabel: { color: '#72847a', fontSize: 13 },
  detailValue: { color: '#203c32', fontSize: 13, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  detailSectionTitle: { color: '#203c32', fontSize: 14, fontWeight: '700', marginBottom: 9 },
  detailPrimaryAction: { marginBottom: 23 },
  detailAction: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e9e2', borderRadius: 15, paddingHorizontal: 17, paddingVertical: 16, marginBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 69 },
  detailActionIcon: { width: 37, height: 37, backgroundColor: '#e3efe8', borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  detailActionSymbol: { color: '#176451', fontSize: 20, fontWeight: '700' },
  detailActionTitle: { color: '#203c32', fontSize: 14, fontWeight: '700' },
  detailActionHint: { color: '#76827b', fontSize: 11, marginTop: 4, lineHeight: 16 },
  pauseAction: { backgroundColor: '#fffaf1', borderColor: '#eed9b7' },
  pauseIcon: { width: 37, height: 37, backgroundColor: '#f6e8cd', borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  pauseSymbol: { color: '#986730', fontSize: 17, fontWeight: '800' },
  pauseTitle: { color: '#865b2e', fontSize: 14, fontWeight: '800' },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#e1e7df', backgroundColor: '#fff', paddingHorizontal: 10, paddingTop: 6, paddingBottom: 5, gap: 5 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 5, borderRadius: 13, minHeight: 53, gap: 1 },
  tabActive: { backgroundColor: '#e8f2eb' },
  tabIcon: { color: '#839087', fontSize: 21, lineHeight: 23, fontWeight: '700' },
  tabIconActive: { color: '#176451' },
  tabText: { color: '#718078', fontSize: 11, fontWeight: '700' },
  tabTextActive: { color: '#176451', fontWeight: '800' },
  modalSafe: { flex: 1, backgroundColor: '#f6f7f3' },
  modalHeader: { paddingHorizontal: 20, paddingVertical: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e8ece6' },
  modalContent: { padding: 20, paddingBottom: 40 },
  formIntro: { color: '#687a6f', fontSize: 14, lineHeight: 21, marginBottom: 24 },
  recurrenceAside: { alignItems: 'flex-end' },
});
