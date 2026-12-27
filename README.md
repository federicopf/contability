# Contability

App personale di contabilità per Android e iOS, realizzata con React Native (Expo) e SQLite locale. Tutti gli importi sono in euro.

## Avvio

Expo 58 richiede Node.js 22.13 o superiore. Nella cartella del progetto:

```bash
npm install
npx expo start
```

Se in WSL è ancora installato Node 20, dopo `npm install` puoi usare `npm run start:node22`: avvia Expo con Node 22 tramite `npx`. Per usare il tunnel, esegui `npm run start:tunnel`.

Apri il codice QR con Expo Go sul telefono. Il telefono e il computer devono poter comunicare sulla stessa rete; in alternativa usa `npx expo start --tunnel`.

## Requisiti concordati

- Un solo utente.
- Creazione di conti con nome e saldo iniziale positivo o negativo. Un conto "Carta di credito" può partire a debito: gli acquisti sono uscite e il pagamento dell'estratto conto è un trasferimento dal conto corrente alla carta.
- Chiusura di un conto con saldo zero. Se il saldo è positivo o negativo, la chiusura richiede un altro conto e registra il trasferimento necessario ad azzerarlo. Le ricorrenze vengono spostate al conto scelto oppure sospese quando non si sceglie una destinazione. Lo storico resta nel database.
- Registrazione di entrate e uscite con importo, data, descrizione e conto.
- Saldo e storico delle transazioni per ciascun conto.
- Trasferimenti di denaro tra due conti, con un addebito sul conto di origine e un accredito su quello di destinazione.
- Spese ricorrenti settimanali, mensili o annuali, ciascuna con importo, descrizione, conto e prossima scadenza.
- Le spese ricorrenti in scadenza vengono proposte all'utente. Solo la conferma manuale registra la spesa sul conto. Una scadenza confermata non può essere registrata due volte.
- Debiti e crediti personali con nome della persona, importo, motivo e scadenza facoltativa. Sono previsti rimborsi parziali e saldo residuo. Prestito e rimborsi possono essere collegati a un conto; in quel caso il saldo del conto si aggiorna, mentre il riepilogo delle normali entrate e uscite del mese li esclude.

## Prima versione

La Home mostra saldo totale, entrate e uscite del mese, ricorrenze da confermare e ultimi movimenti. La scheda Conti elenca i conti: aprendo un conto si vedono saldo, movimenti e ricorrenze collegate. La scheda Ricorrenze mostra tutte le spese periodiche e permette di crearle, modificarle e confermarle. Si può registrare un'entrata, un'uscita o un trasferimento dalla Home o dal dettaglio di un conto. Toccando un movimento si può correggerlo o eliminarlo; i movimenti legati a conti già chiusi restano bloccati per preservare i saldi di chiusura.

La scheda Debiti mostra separatamente quanto devi ricevere e quanto devi restituire. Puoi registrare un debito o credito senza collegare un conto (solo promemoria) oppure scegliere un conto per registrare lo scambio di denaro. I rimborsi possono essere parziali e collegati a un conto diverso. Per correggere una voce puoi modificarla o eliminarla; i movimenti collegati si gestiscono da questa scheda.

Dalla Home si apre Impostazioni. Il comando "Cancella tutti i dati" elimina in una sola transazione SQLite conti, movimenti, ricorrenze, debiti, crediti e rimborsi, dopo una conferma esplicita. Il database resta pronto per un nuovo inizio. L'operazione non è reversibile.

Le date si scelgono con il calendario e sono mostrate nel formato DD/MM/YYYY; i conti si selezionano da una lista e le descrizioni già usate sono suggerite durante la digitazione. Le ricorrenze possono essere messe in pausa. Se più scadenze sono arretrate, vengono confermate una alla volta.

Il database SQLite resta sul dispositivo. Disinstallare l'app o cancellarne i dati può eliminare la contabilità. Questa versione non include esportazione o backup.

## APK Android

La build personale installabile usa il profilo `release` in `eas.json` e il package Android `com.fgermani.contability`. Si crea con `EAS_NO_VCS=1 eas build --platform android --profile release` e viene firmata con la chiave gestita da Expo Build. Per le build successive incrementare `android.versionCode` in `app.json`.

## Aggiornamenti OTA

Dalla versione Android 1.0.1 l'app usa Expo Update sul canale `release`. Per pubblicare modifiche a JavaScript, schermate o risorse senza un nuovo APK: `EAS_NO_VCS=1 CI=1 TMPDIR="$PWD/.tmp" eas update --channel release --platform android --environment preview --message "Descrizione della modifica"`. Creare prima `.tmp` se manca. La build controlla gli aggiornamenti all'avvio, li scarica in background e li applica all'avvio successivo.

Modifiche alle librerie native, al package Android o alla configurazione nativa richiedono un nuovo APK. In quel caso aggiornare `expo.version` e `android.versionCode` in `app.json` prima di compilare: `runtimeVersion` segue `expo.version` per impedire l'invio di aggiornamenti incompatibili alle build precedenti.

L'app installata ha un database separato da quello del progetto aperto in Expo Go: i dati già inseriti in Expo Go non passano automaticamente all'APK.

La logica SQLite di chiusura dei conti si può verificare con `npx --yes node@22 --experimental-strip-types --experimental-sqlite scripts/verify-db.mjs`.

## Da definire

- Esportazione e backup dei dati.
- Eventuali categorie, filtri e riepiloghi.
