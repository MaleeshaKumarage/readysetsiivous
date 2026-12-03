import type { Language } from '@/i18n';

// Text for the public signing page and its signature pad, in the language of the link the signer opened.
export const signCopy = {
  en: {
    loading: 'Loading…', agreement: 'Agreement', linkNotFound: 'Link not found',
    linkInvalid: 'This signing link is invalid or has expired. Contact the person who sent it to get a new link.',
    cancelled: 'This agreement has been cancelled and is no longer open for signing.', deactivated: 'This agreement has been deactivated.',
    download: 'Download signed document', signedCount: (signed: number, total: number) => `${signed}/${total} signed`, complete: ' — complete',
    youSigned: 'You have signed this agreement.', everyoneSigned: 'Everyone has signed. Download the completed document below.',
    waiting: 'Waiting for the remaining signers. You can return to this link to download the completed document once everyone has signed.',
    fullName: 'Full name', fullNamePlaceholder: 'Your full name', signature: 'Signature',
    signatureHint: 'Draw with your mouse/finger, or switch to Type and write your name.',
    sign: 'Sign', signing: 'Signing…', enterName: 'Please enter your full name.', drawFirst: 'Please draw or type your signature first.',
    failed: 'Signing failed. Please try again.', document: 'Agreement document',
    pad: { mode: 'Signature input mode', draw: 'Draw', type: 'Type', clear: 'Clear', clearLabel: 'Clear signature',
      canvas: 'Signature drawing area. Draw your signature using touch or mouse.', typePlaceholder: 'Type your name', typeLabel: 'Typed signature name' },
  },
  fi: {
    loading: 'Ladataan…', agreement: 'Sopimus', linkNotFound: 'Linkkiä ei löytynyt',
    linkInvalid: 'Tämä allekirjoituslinkki on virheellinen tai vanhentunut. Pyydä uusi linkki sen lähettäjältä.',
    cancelled: 'Tämä sopimus on peruttu, eikä sitä voi enää allekirjoittaa.', deactivated: 'Tämä sopimus on poistettu käytöstä.',
    download: 'Lataa allekirjoitettu asiakirja', signedCount: (signed: number, total: number) => `${signed}/${total} allekirjoittanut`, complete: ' — valmis',
    youSigned: 'Olet allekirjoittanut tämän sopimuksen.', everyoneSigned: 'Kaikki ovat allekirjoittaneet. Lataa valmis asiakirja alta.',
    waiting: 'Odotetaan muita allekirjoittajia. Voit palata tähän linkkiin ja ladata valmiin asiakirjan, kun kaikki ovat allekirjoittaneet.',
    fullName: 'Koko nimi', fullNamePlaceholder: 'Koko nimesi', signature: 'Allekirjoitus',
    signatureHint: 'Piirrä hiirellä tai sormella, tai valitse Kirjoita ja kirjoita nimesi.',
    sign: 'Allekirjoita', signing: 'Allekirjoitetaan…', enterName: 'Kirjoita koko nimesi.', drawFirst: 'Piirrä tai kirjoita allekirjoituksesi ensin.',
    failed: 'Allekirjoitus epäonnistui. Yritä uudelleen.', document: 'Sopimusasiakirja',
    pad: { mode: 'Allekirjoitustapa', draw: 'Piirrä', type: 'Kirjoita', clear: 'Tyhjennä', clearLabel: 'Tyhjennä allekirjoitus',
      canvas: 'Allekirjoitusalue. Piirrä allekirjoituksesi sormella tai hiirellä.', typePlaceholder: 'Kirjoita nimesi', typeLabel: 'Kirjoitettu allekirjoitus' },
  },
  sv: {
    loading: 'Laddar…', agreement: 'Avtal', linkNotFound: 'Länken hittades inte',
    linkInvalid: 'Den här signeringslänken är ogiltig eller har gått ut. Kontakta den som skickade den för att få en ny länk.',
    cancelled: 'Det här avtalet har avbrutits och kan inte längre signeras.', deactivated: 'Det här avtalet har inaktiverats.',
    download: 'Ladda ner det signerade dokumentet', signedCount: (signed: number, total: number) => `${signed}/${total} har signerat`, complete: ' — klart',
    youSigned: 'Du har signerat det här avtalet.', everyoneSigned: 'Alla har signerat. Ladda ner det färdiga dokumentet nedan.',
    waiting: 'Väntar på övriga undertecknare. Du kan återvända till den här länken och ladda ner det färdiga dokumentet när alla har signerat.',
    fullName: 'Fullständigt namn', fullNamePlaceholder: 'Ditt fullständiga namn', signature: 'Signatur',
    signatureHint: 'Rita med musen eller fingret, eller välj Skriv och skriv ditt namn.',
    sign: 'Signera', signing: 'Signerar…', enterName: 'Ange ditt fullständiga namn.', drawFirst: 'Rita eller skriv din signatur först.',
    failed: 'Signeringen misslyckades. Försök igen.', document: 'Avtalsdokument',
    pad: { mode: 'Sätt att signera', draw: 'Rita', type: 'Skriv', clear: 'Rensa', clearLabel: 'Rensa signaturen',
      canvas: 'Signaturyta. Rita din signatur med fingret eller musen.', typePlaceholder: 'Skriv ditt namn', typeLabel: 'Skriven signatur' },
  },
} satisfies Record<Language, unknown>;

export type SignPadCopy = typeof signCopy.en.pad;
export const signCopyFor = (lang: string | undefined) => signCopy[(lang === 'fi' || lang === 'sv' ? lang : 'en') as Language];
