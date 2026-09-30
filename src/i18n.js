// UI strings for the overlay (browser) and the pages served by the proxy. English by default, French available.
// This file is also inlined into the overlay bundle (src/bundle.js strips the `export` keywords): keep it plain JS.

export const STRINGS = {
  en: {
    fab: 'Send a design comment to Claude',
    hint: 'Tap the spot you want to comment',
    forClaude: 'Comment for Claude',
    thePage: 'the page',
    author: 'Your first name (optional)',
    placeholder: 'What should change here?',
    cancel: 'Cancel',
    send: 'Send',
    sending: 'Sending…',
    sent: (id) => `Sent (#${id}). Claude is on it.`,
    failed: 'Could not send — is the dev server running?',
    reply: (to, text) => `Claude, comment #${to}: ${text}`,
    pinsToggle: 'Show or hide comment markers',
    comment: (id) => `Comment #${id}`,
    todo: 'open',
    done: 'done',
    claude: 'Claude',
    close: 'Close',
    loginTitle: 'Password',
    loginKicker: 'Design review',
    loginLead: 'Work in progress: every comment sent from here goes straight to Claude.',
    loginButton: 'Enter',
    loginWrong: 'Wrong password.',
    loginLocked: 'Too many attempts. Try again in an hour.',
    phoneTitle: 'Design review',
    journalTitle: 'Change log',
    journalEmpty: 'Nothing yet.',
    journalChange: 'Change',
    journalOpen: 'open',
    journalDone: 'done',
    light: 'Light',
    dark: 'Dark',
  },
  fr: {
    fab: 'Envoyer un retour de design à Claude',
    hint: 'Touche l’endroit à commenter',
    forClaude: 'Retour pour Claude',
    thePage: 'la page',
    author: 'Ton prénom (facultatif)',
    placeholder: 'Qu’est-ce qu’on change ici ?',
    cancel: 'Annuler',
    send: 'Envoyer',
    sending: 'Envoi…',
    sent: (id) => `Envoyé (n° ${id}). Claude s’en occupe.`,
    failed: 'Envoi impossible — le serveur de dev tourne ?',
    reply: (to, text) => `Claude, retour n° ${to} : ${text}`,
    pinsToggle: 'Afficher ou masquer les repères des retours',
    comment: (id) => `Retour n° ${id}`,
    todo: 'en cours',
    done: 'fait',
    claude: 'Claude',
    close: 'Fermer',
    loginTitle: 'Mot de passe',
    loginKicker: 'Atelier de design',
    loginLead: 'Site de travail : chaque retour envoyé d’ici arrive directement chez Claude.',
    loginButton: 'Entrer',
    loginWrong: 'Mauvais mot de passe.',
    loginLocked: 'Trop d’essais. Réessaie dans une heure.',
    phoneTitle: 'Atelier de design',
    journalTitle: 'Journal des modifications',
    journalEmpty: 'Rien pour l’instant.',
    journalChange: 'Modification',
    journalOpen: 'en cours',
    journalDone: 'fait',
    light: 'Clair',
    dark: 'Sombre',
  },
};

export function t(lang) {
  return STRINGS[lang] ?? STRINGS.en;
}

/** Strings for `lang` ('auto' picks the first supported language of an Accept-Language header). */
export function langFrom(lang, acceptLanguage) {
  if (lang && lang !== 'auto') return t(lang);
  const wanted = String(acceptLanguage ?? '')
    .split(',')
    .map((part) => part.trim().slice(0, 2).toLowerCase());
  return t(wanted.find((code) => code in STRINGS) ?? 'en');
}
