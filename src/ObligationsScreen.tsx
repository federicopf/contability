import { StepForm, useFormSteps } from './components/StepForm';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  Account, Obligation, ObligationKind, ObligationPayment, addObligation, deleteObligation,
  deleteObligationPayment, loadObligationPayments, parseCents, payObligation, today, updateObligation,
} from './db';
import { DateField, SelectField, formatDate } from './components/EntryFields';

const euro = (cents: number) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100);

function ActionButton({ label, onPress, disabled = false, destructive = false }: {
  label: string; onPress: () => void; disabled?: boolean; destructive?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
    style={[styles.button, destructive && styles.destructiveButton, disabled && styles.disabled]}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}

function TextField({ label, value, onChange, placeholder, numeric = false }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string; numeric?: boolean;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#8b939f"
      keyboardType={numeric ? 'decimal-pad' : 'default'} style={styles.input} />
  </View>;
}

function ToggleRow({ label, hint, value, onPress }: {
  label: string; hint: string; value: boolean; onPress: () => void;
}) {
  return <Pressable style={styles.toggleRow} onPress={onPress} accessibilityRole="switch"
    accessibilityState={{ checked: value }}>
    <View style={styles.grow}><Text style={styles.toggleTitle}>{label}</Text><Text style={styles.toggleHint}>{hint}</Text></View>
    <View style={[styles.toggle, value && styles.toggleOn]}><View style={[styles.toggleKnob, value && styles.toggleKnobOn]} /></View>
  </Pressable>;
}

export default function ObligationsScreen({ accounts, obligations, onChanged }: {
  accounts: Account[]; obligations: Obligation[]; onChanged: () => Promise<void>;
}) {
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const formSteps = useFormSteps();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [payments, setPayments] = useState<ObligationPayment[]>([]);
  const [kind, setKind] = useState<ObligationKind>('credit');
  const [person, setPerson] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(today());
  const [hasDueDate, setHasDueDate] = useState(false);
  const [dueDate, setDueDate] = useState(today());
  const [linkAccount, setLinkAccount] = useState(false);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(today());
  const [paymentLinkAccount, setPaymentLinkAccount] = useState(false);
  const [paymentAccountId, setPaymentAccountId] = useState<number | null>(null);

  const active = obligations.filter(item => item.remaining_cents > 0);
  const settled = obligations.filter(item => item.remaining_cents === 0);
  const creditTotal = active.filter(item => item.kind === 'credit').reduce((sum, item) => sum + item.remaining_cents, 0);
  const debtTotal = active.filter(item => item.kind === 'debt').reduce((sum, item) => sum + item.remaining_cents, 0);
  const selected = obligations.find(item => item.id === detailId);
  const accountChoices = accounts.map(item => ({ value: item.id, label: item.label }));

  const run = async (action: () => Promise<void>, after?: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try { await action(); await onChanged(); await after?.(); }
    catch (error) { Alert.alert('Operazione non riuscita', error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const openNew = (nextKind: ObligationKind = 'credit') => {
    setEditingId(null);
    setKind(nextKind);
    setPerson(''); setAmount(''); setDescription(''); setDate(today());
    setHasDueDate(false); setDueDate(today()); setLinkAccount(false); setAccountId(null);
    formSteps.reset();
    setFormOpen(true);
  };
  const openEdit = (item: Obligation) => {
    setEditingId(item.id);
    setKind(item.kind);
    setPerson(item.person);
    setAmount((item.amount_cents / 100).toFixed(2).replace('.', ','));
    setDescription(item.description);
    setDate(item.date);
    setHasDueDate(item.due_date !== null);
    setDueDate(item.due_date ?? today());
    formSteps.reset();
    setFormOpen(true);
  };
  const openDetails = async (item: Obligation) => {
    setPayments([]);
    setDetailId(item.id);
    try { setPayments(await loadObligationPayments(db, item.id)); }
    catch (error) { Alert.alert('Errore di lettura', String(error)); }
  };
  const openPayment = () => {
    if (!selected) return;
    setPaymentAmount((selected.remaining_cents / 100).toFixed(2).replace('.', ','));
    setPaymentDate(today()); setPaymentLinkAccount(false); setPaymentAccountId(null);
    formSteps.reset();
    setPaymentOpen(true);
  };
  const reloadPayments = async () => {
    if (detailId !== null) setPayments(await loadObligationPayments(db, detailId));
  };

  const obligationCard = (item: Obligation) => <Pressable key={item.id} style={styles.card}
    onPress={() => openDetails(item)} accessibilityRole="button" accessibilityHint="Apri dettagli e rimborsi">
    <View style={[styles.avatar, item.kind === 'debt' && styles.debtAvatar]}>
      <Text style={[styles.avatarText, item.kind === 'debt' && styles.debtAvatarText]}>{item.person.trim().charAt(0).toUpperCase()}</Text>
    </View>
    <View style={styles.grow}>
      <Text style={styles.cardPerson}>{item.person}</Text>
      <Text style={styles.cardMeta}>{item.remaining_cents === 0 ? 'Saldato' : item.kind === 'credit' ? 'Ti deve' : 'Devi a'}{item.remaining_cents > 0 && item.due_date ? `  ·  Entro ${formatDate(item.due_date)}` : ''}</Text>
      {!!item.description && <Text style={styles.cardDescription} numberOfLines={1}>{item.description}</Text>}
    </View>
    <View style={styles.cardRight}>
      <Text style={[styles.cardAmount, item.kind === 'debt' && styles.debtText]}>{euro(item.remaining_cents)}</Text>
      <Text style={styles.cardChevron}>Dettagli ›</Text>
    </View>
  </Pressable>;

  return <>
    <Text style={styles.eyebrow}>PRESTITI PERSONALI</Text>
    <View style={styles.heading}><Text style={styles.pageTitle}>Debiti e crediti</Text>
      <Pressable style={styles.addButton} onPress={() => openNew()} accessibilityRole="button"><Text style={styles.addText}>+  Nuovo</Text></Pressable>
    </View>
    <Text style={styles.pageHint}>Tieni traccia di chi ti deve denaro e di quanto devi restituire.</Text>
    <View style={styles.summaryRow}>
      <View style={styles.creditSummary}><Text style={styles.summaryLabel}>DA RICEVERE</Text>
        <Text style={styles.creditSummaryAmount}>{euro(creditTotal)}</Text></View>
      <View style={styles.debtSummary}><Text style={styles.summaryLabel}>DA RESTITUIRE</Text>
        <Text style={styles.debtSummaryAmount}>{euro(debtTotal)}</Text></View>
    </View>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>In sospeso</Text>
      <Text style={styles.count}>{active.length}</Text></View>
    {active.length === 0 && <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>Nessun debito o credito aperto</Text>
      <Text style={styles.emptyHint}>Aggiungi una persona e l'importo da tenere sotto controllo.</Text>
      <ActionButton label="Aggiungi ora" onPress={() => openNew()} />
    </View>}
    {active.filter(item => item.kind === 'credit').length > 0 && <Text style={styles.groupLabel}>MI DEVONO</Text>}
    {active.filter(item => item.kind === 'credit').map(obligationCard)}
    {active.filter(item => item.kind === 'debt').length > 0 && <Text style={styles.groupLabel}>DEVO IO</Text>}
    {active.filter(item => item.kind === 'debt').map(obligationCard)}
    {settled.length > 0 && <><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Saldati</Text>
      <Text style={styles.count}>{settled.length}</Text></View>{settled.map(obligationCard)}</>}

    <Modal visible={formOpen} animationType="slide" onRequestClose={() => formSteps.back(() => setFormOpen(false))}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <StepForm flow={formSteps} title={editingId === null ? 'Nuovo debito o credito' : 'Modifica voce'}
          onClose={() => setFormOpen(false)} disabled={busy}
          onSave={() => run(async () => {
            if (editingId === null) {
              if (linkAccount && accountId === null) throw new Error('Scegli il conto.');
              await addObligation(db, kind, person, parseCents(amount), description, date, hasDueDate ? dueDate : null,
                linkAccount ? accountId : null);
            } else {
              await updateObligation(db, editingId, person, parseCents(amount), description, date, hasDueDate ? dueDate : null);
            }
          }, () => setFormOpen(false))} steps={[
          { title: 'Persona e importo', ready: !!(person.trim() && amount.trim()), content: <>
            {editingId === null ? <><Text style={styles.label}>Chi deve restituire i soldi?</Text>
            <View style={styles.choiceRow}>
              <Pressable style={[styles.choice, kind === 'credit' && styles.creditChoice]} onPress={() => setKind('credit')}>
                <Text style={[styles.choiceText, kind === 'credit' && styles.creditChoiceText]}>Mi devono</Text></Pressable>
              <Pressable style={[styles.choice, kind === 'debt' && styles.debtChoice]} onPress={() => setKind('debt')}>
                <Text style={[styles.choiceText, kind === 'debt' && styles.debtChoiceText]}>Devo io</Text></Pressable>
            </View></> : <Text style={styles.formType}>{kind === 'credit' ? 'Credito · Ti devono dei soldi' : 'Debito · Devi restituire dei soldi'}</Text>}
            <TextField label="Persona" value={person} onChange={setPerson} placeholder="Es. Luca" />
            <TextField label="Importo totale (€)" value={amount} onChange={setAmount} placeholder="0,00" numeric />
            <TextField label="Motivo (facoltativo)" value={description} onChange={setDescription} placeholder="Es. Prestito per il viaggio" />
          </> },
          { title: 'Date e sottoconto', ready: editingId !== null || !linkAccount || accountId !== null, content: <>
            <DateField label="Data" value={date} onChange={setDate} />
            <ToggleRow label="Ha una scadenza" hint="Aggiungi una data entro cui saldare"
              value={hasDueDate} onPress={() => setHasDueDate(!hasDueDate)} />
            {hasDueDate && <DateField label="Scadenza" value={dueDate} onChange={setDueDate} />}
            {editingId === null && <><ToggleRow label="Registra sul conto" hint={kind === 'credit'
              ? 'Scala il prestito dal conto scelto' : 'Aggiungi il prestito al conto scelto'}
              value={linkAccount} onPress={() => { setLinkAccount(!linkAccount); setAccountId(null); }} />
            {linkAccount && <SelectField label="Conto" value={accountId} options={accountChoices} onChange={setAccountId} />}
            <Text style={styles.note}>Se non scegli un conto, terrai traccia del debito o credito senza modificare i saldi.</Text></>}
            {editingId !== null && selected?.initial_account_name &&
              <Text style={styles.note}>Movimento iniziale collegato a {selected.initial_account_name}. Le modifiche all'importo aggiornano anche il saldo del conto.</Text>}
          </> },
        ]} />
      </SafeAreaView></SafeAreaProvider>
    </Modal>

    <Modal visible={detailId !== null && !formOpen && !paymentOpen} animationType="slide" onRequestClose={() => setDetailId(null)}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}><Text style={styles.modalTitle}>{selected?.kind === 'credit' ? 'Credito' : 'Debito'}</Text>
          <Pressable onPress={() => setDetailId(null)}><Text style={styles.close}>Chiudi</Text></Pressable></View>
        {selected && <><ScrollView style={styles.grow} contentContainerStyle={styles.modalContent}>
          <View style={[styles.detailHero, selected.kind === 'debt' && styles.detailDebt]}>
            <Text style={styles.detailEyebrow}>{selected.remaining_cents === 0 ? 'SALDATO' : selected.kind === 'credit' ? 'TI DEVONO ANCORA' : 'DEVI ANCORA'}</Text>
            <Text style={styles.detailPerson}>{selected.person}</Text>
            <Text style={[styles.detailAmount, selected.kind === 'debt' && styles.debtText]}>{euro(selected.remaining_cents)}</Text>
          </View>
          <View style={styles.infoCard}>
            <View style={styles.infoRow}><Text style={styles.infoLabel}>Importo iniziale</Text><Text style={styles.infoValue}>{euro(selected.amount_cents)}</Text></View>
            <View style={styles.infoRow}><Text style={styles.infoLabel}>Già rimborsato</Text><Text style={styles.infoValue}>{euro(selected.paid_cents)}</Text></View>
            <View style={styles.infoRow}><Text style={styles.infoLabel}>Data</Text><Text style={styles.infoValue}>{formatDate(selected.date)}</Text></View>
            {selected.due_date && <View style={styles.infoRow}><Text style={styles.infoLabel}>Scadenza</Text><Text style={styles.infoValue}>{formatDate(selected.due_date)}</Text></View>}
            {!!selected.description && <View style={styles.infoRow}><Text style={styles.infoLabel}>Motivo</Text><Text style={styles.infoValue}>{selected.description}</Text></View>}
          </View>
          <Pressable style={styles.editEntry} onPress={() => openEdit(selected)} accessibilityRole="button">
            <Text style={styles.editText}>Modifica persona, importo o scadenza</Text><Text style={styles.editChevron}>›</Text>
          </Pressable>
          {selected.remaining_cents > 0 && <View style={styles.detailPrimaryAction}>
            <ActionButton label="Registra un rimborso" onPress={openPayment} />
          </View>}
          <Text style={styles.sectionTitle}>Rimborsi</Text>
          {payments.length === 0 && <Text style={styles.emptyHint}>Nessun rimborso registrato.</Text>}
          {payments.map(payment => <Pressable key={payment.id} style={styles.paymentRow} onPress={() => Alert.alert(
            'Elimina rimborso', `Eliminare il rimborso di ${euro(payment.amount_cents)}?${payment.account_id === null ? '' : ' Anche il saldo del conto sarà ripristinato.'}`, [
              { text: 'Annulla', style: 'cancel' },
              { text: 'Elimina', style: 'destructive', onPress: () => run(() => deleteObligationPayment(db, payment.id), reloadPayments) },
            ],
          )} accessibilityRole="button" accessibilityHint="Tocca per eliminare il rimborso">
            <View style={styles.grow}><Text style={styles.paymentTitle}>{formatDate(payment.date)}</Text>
              <Text style={styles.paymentMeta}>{payment.account_name ?? 'Nessun conto collegato'}  ·  Tocca per eliminare</Text></View>
            <Text style={styles.paymentAmount}>{euro(payment.amount_cents)}</Text>
          </Pressable>)}
          <Pressable style={styles.deleteEntry} onPress={() => Alert.alert(
            'Elimina voce', 'Eliminare questo debito o credito? Saranno eliminati anche i movimenti sui conti e i rimborsi collegati.', [
              { text: 'Annulla', style: 'cancel' },
              { text: 'Elimina', style: 'destructive', onPress: () => run(() => deleteObligation(db, selected.id), () => setDetailId(null)) },
            ],
          )} accessibilityRole="button"><Text style={styles.deleteText}>Elimina debito o credito</Text></Pressable>
        </ScrollView>
        </>}
      </SafeAreaView></SafeAreaProvider>
    </Modal>

    <Modal visible={paymentOpen} animationType="slide" onRequestClose={() => formSteps.back(() => setPaymentOpen(false))}>
      <SafeAreaProvider><SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        {selected && <StepForm flow={formSteps} title="Registra rimborso"
          onClose={() => setPaymentOpen(false)} disabled={busy || !selected}
          onSave={() => run(async () => {
            if (!selected) return;
            if (paymentLinkAccount && paymentAccountId === null) throw new Error('Scegli il conto.');
            await payObligation(db, selected.id, parseCents(paymentAmount), paymentDate,
              paymentLinkAccount ? paymentAccountId : null);
          }, async () => { await reloadPayments(); setPaymentOpen(false); })} steps={[
          { title: 'Importo e data', ready: !!paymentAmount.trim(), content: <>
            <View style={styles.remainingBanner}><Text style={styles.remainingLabel}>ANCORA DA SALDARE</Text>
              <Text style={styles.remainingAmount}>{euro(selected.remaining_cents)}</Text></View>
            <TextField label="Importo rimborsato (€)" value={paymentAmount} onChange={setPaymentAmount} numeric placeholder="0,00" />
            <DateField label="Data del rimborso" value={paymentDate} onChange={setPaymentDate} />
          </> },
          { title: 'Sottoconto del rimborso', ready: !paymentLinkAccount || paymentAccountId !== null, content: <>
            <ToggleRow label="Registra sul conto" hint={selected.kind === 'credit'
              ? 'Aggiungi l’incasso al conto scelto' : 'Scala il pagamento dal conto scelto'}
              value={paymentLinkAccount} onPress={() => { setPaymentLinkAccount(!paymentLinkAccount); setPaymentAccountId(null); }} />
            {paymentLinkAccount && <SelectField label="Conto" value={paymentAccountId} options={accountChoices} onChange={setPaymentAccountId} />}
          </> },
        ]} />}
      </SafeAreaView></SafeAreaProvider>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  eyebrow: { color: '#65796d', fontSize: 11, fontWeight: '800', letterSpacing: 1.8, marginBottom: 9 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pageTitle: { color: '#172e28', fontSize: 28, fontWeight: '800', letterSpacing: -0.8, flexShrink: 1 },
  pageHint: { color: '#697a71', fontSize: 14, lineHeight: 20, marginTop: 9, marginBottom: 20 },
  addButton: { backgroundColor: '#195b4c', borderRadius: 13, paddingHorizontal: 13, paddingVertical: 11, minHeight: 44, justifyContent: 'center' },
  addText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  summaryRow: { flexDirection: 'row', gap: 10 },
  creditSummary: { flex: 1, backgroundColor: '#e5f1e9', borderRadius: 18, padding: 16, minHeight: 89 },
  debtSummary: { flex: 1, backgroundColor: '#fff0e8', borderRadius: 18, padding: 16, minHeight: 89 },
  summaryLabel: { color: '#64786e', fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  creditSummaryAmount: { color: '#176451', fontSize: 20, fontWeight: '800', marginTop: 8 },
  debtSummaryAmount: { color: '#b04e3e', fontSize: 20, fontWeight: '800', marginTop: 8 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 27, marginBottom: 13 },
  sectionTitle: { color: '#172e28', fontSize: 18, fontWeight: '800' },
  count: { color: '#557061', backgroundColor: '#e8eee8', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 9, fontSize: 12, fontWeight: '800' },
  groupLabel: { color: '#73857a', fontSize: 11, fontWeight: '800', letterSpacing: 1.1, marginTop: 10, marginBottom: 9 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ebe4', borderRadius: 17, padding: 14, marginBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 79 },
  avatar: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#e0efe7', alignItems: 'center', justifyContent: 'center' },
  debtAvatar: { backgroundColor: '#f9e8df' },
  avatarText: { color: '#176451', fontSize: 17, fontWeight: '800' },
  debtAvatarText: { color: '#b04e3e' },
  cardPerson: { color: '#20382e', fontSize: 15, fontWeight: '800' },
  cardMeta: { color: '#718177', fontSize: 11, marginTop: 4 },
  cardDescription: { color: '#819087', fontSize: 11, marginTop: 3 },
  cardRight: { alignItems: 'flex-end' },
  cardAmount: { color: '#176451', fontSize: 15, fontWeight: '800' },
  cardChevron: { color: '#5d806e', fontSize: 11, fontWeight: '700', marginTop: 7 },
  debtText: { color: '#b04e3e' },
  emptyCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ebe4', borderRadius: 19, padding: 20 },
  emptyTitle: { color: '#20382e', fontSize: 16, fontWeight: '800' },
  emptyHint: { color: '#718177', fontSize: 13, lineHeight: 19, marginTop: 6, marginBottom: 11 },
  button: { backgroundColor: '#195b4c', borderRadius: 13, minHeight: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 },
  destructiveButton: { backgroundColor: '#af443b' },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  modalSafe: { flex: 1, backgroundColor: '#f6f7f3' },
  modalHeader: { backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e8ece6', paddingHorizontal: 20, paddingVertical: 17, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { color: '#203c32', fontSize: 17, fontWeight: '800', flexShrink: 1 },
  close: { color: '#176451', fontSize: 14, fontWeight: '800', padding: 8 },
  modalContent: { padding: 20, paddingBottom: 42 },
  field: { marginBottom: 19 },
  label: { color: '#3e5a4b', fontSize: 13, fontWeight: '800', marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#d6e0d7', borderRadius: 13, paddingHorizontal: 15, paddingVertical: 13, color: '#203c32', fontSize: 16, backgroundColor: '#fff', minHeight: 50 },
  choiceRow: { flexDirection: 'row', gap: 9, marginBottom: 20 },
  formType: { color: '#176451', backgroundColor: '#e5f1e9', borderRadius: 12, padding: 13, fontSize: 13, fontWeight: '800', marginBottom: 20 },
  choice: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: '#d6e0d7', borderRadius: 13, padding: 13, alignItems: 'center' },
  choiceText: { color: '#607166', fontSize: 13, fontWeight: '700' },
  creditChoice: { backgroundColor: '#e1efe6', borderColor: '#348469' },
  creditChoiceText: { color: '#176451', fontWeight: '800' },
  debtChoice: { backgroundColor: '#fff0e8', borderColor: '#d59577' },
  debtChoiceText: { color: '#a94b39', fontWeight: '800' },
  toggleRow: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e0e8df', borderRadius: 14, padding: 15, marginBottom: 15, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68 },
  toggleTitle: { color: '#29483a', fontSize: 14, fontWeight: '800' },
  toggleHint: { color: '#728077', fontSize: 11, lineHeight: 16, marginTop: 4 },
  toggle: { width: 43, height: 25, borderRadius: 13, backgroundColor: '#cbd5cb', padding: 3, justifyContent: 'center' },
  toggleOn: { backgroundColor: '#176451' },
  toggleKnob: { width: 19, height: 19, borderRadius: 10, backgroundColor: '#fff' },
  toggleKnobOn: { alignSelf: 'flex-end' },
  note: { color: '#728077', fontSize: 12, lineHeight: 18, marginBottom: 10 },
  detailHero: { backgroundColor: '#e5f1e9', borderRadius: 20, padding: 22, marginBottom: 14 },
  detailDebt: { backgroundColor: '#fff0e8' },
  detailEyebrow: { color: '#64786e', fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  detailPerson: { color: '#20382e', fontSize: 21, fontWeight: '800', marginTop: 10 },
  detailAmount: { color: '#176451', fontSize: 30, fontWeight: '800', marginTop: 4 },
  infoCard: { backgroundColor: '#fff', borderRadius: 17, paddingHorizontal: 17, marginBottom: 22 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e3e9e1', paddingVertical: 14 },
  infoLabel: { color: '#718177', fontSize: 13 },
  infoValue: { color: '#20382e', fontSize: 13, fontWeight: '800', textAlign: 'right', flexShrink: 1 },
  editEntry: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dce7dc', borderRadius: 14, padding: 15, marginBottom: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  editText: { color: '#176451', fontSize: 13, fontWeight: '800', flexShrink: 1 },
  editChevron: { color: '#176451', fontSize: 20 },
  detailPrimaryAction: { marginBottom: 25 },
  paymentRow: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ebe4', borderRadius: 14, padding: 15, marginTop: 9, flexDirection: 'row', alignItems: 'center', gap: 10 },
  paymentTitle: { color: '#20382e', fontSize: 14, fontWeight: '800' },
  paymentMeta: { color: '#77857a', fontSize: 11, marginTop: 5 },
  paymentAmount: { color: '#176451', fontSize: 14, fontWeight: '800' },
  deleteEntry: { borderWidth: 1, borderColor: '#e1a79d', backgroundColor: '#fff6f4', borderRadius: 14, padding: 16, marginTop: 26, alignItems: 'center' },
  deleteText: { color: '#a83831', fontSize: 14, fontWeight: '800' },
  remainingBanner: { backgroundColor: '#e5f1e9', borderRadius: 18, padding: 19, marginBottom: 22 },
  remainingLabel: { color: '#64786e', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  remainingAmount: { color: '#176451', fontSize: 25, fontWeight: '800', marginTop: 7 },
});
