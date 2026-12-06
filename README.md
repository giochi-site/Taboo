# Parola Vietata!

Party game online in italiano per 4–12 persone. Crea una stanza, condividi il codice o il link e forma due squadre. Per parlare usate una chiamata di gruppo o giocate nella stessa stanza.

Ogni partita ha sei turni da 60 secondi. Chi dà gli indizi e il giudice avversario vedono la carta. Una risposta corretta vale +1, passare vale 0 e una parola vietata costa −1. I ruoli ruotano, il timer e i punti sono condivisi e il mazzo contiene 120 carte originali.

## Avvio in locale

Con Node.js 24, apri un terminale nella cartella del progetto ed esegui:

```sh
npm run dev
```

Apri [http://127.0.0.1:4173](http://127.0.0.1:4173). Per provare con più giocatori sullo stesso computer, apri il link d’invito in nuove schede e usa nomi diversi. Il rientro dopo un aggiornamento della pagina funziona nella stessa scheda. Usando schede duplicate, il browser può copiare la sessione originale.

Senza configurazione, il server locale conserva le stanze in memoria fino al riavvio. Per usare Redis anche in locale, copia `.env.example` in `.env.local` e compila entrambe le variabili.

## Pubblicazione da GitHub a Vercel

1. Carica i file di questa cartella nella radice di un repository GitHub e importalo su Vercel.
2. Usa il preset **Other**. Il file `vercel.json` imposta `public` come cartella del sito. La funzione `api/room.js` gestisce le stanze.
3. Crea un database Redis su Upstash o collegane uno esistente. In **Settings → Environment Variables** su Vercel aggiungi `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` per **Production**. Aggiungile anche per **Preview** se vuoi provare il multiplayer nei deploy di anteprima. Usa il token con accesso in scrittura.
4. Esegui un nuovo deploy. Apri l’URL pubblico, crea una stanza e condividi il link con chi deve entrare.

Le variabili Redis sono usate solo dal server. Conserva le credenziali su Vercel o nel file locale ignorato da Git. Le stanze condivise scadono dopo due ore senza modifiche.

[Configurazione Vercel](https://vercel.com/docs/project-configuration/vercel-json) · [Connessione a Upstash Redis](https://upstash.com/docs/redis/howto/connect-with-upstash-redis)
