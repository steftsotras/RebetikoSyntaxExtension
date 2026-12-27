'use strict';
/* Chrome shows its question about MIDI only over a page in a tab, not over the side panel.
   The answer counts for the whole extension, so this page is needed once. */
(async () => {
  const prefs = await chrome.runtime.sendMessage({ t: 'prefs' }), t = (el, en) => (prefs?.lang === 'en' ? en : el), text = document.querySelector('#text'), go = document.querySelector('#go');
  document.documentElement.lang = prefs?.lang ?? 'el';
  text.textContent = t('Πάτα το κουμπί και άφησε τον Chrome να βλέπει τις συσκευές MIDI. Μετά ακούει η πλαϊνή στήλη, όσο είναι ανοιχτή.', 'Press the button and let Chrome see your MIDI devices. After that the side panel listens, while it is open.');
  go.textContent = t('Σύνδεσε το MIDI', 'Connect MIDI');
  go.addEventListener('click', async () => {
    try { await navigator.requestMIDIAccess(); } catch {
      text.textContent = t('Ο Chrome δεν το επέτρεψε. Πάτα το εικονίδιο αριστερά από τη διεύθυνση για να το αλλάξεις.', 'Chrome did not allow it. Press the icon to the left of the address to change that.'); return;
    }
    await chrome.runtime.sendMessage({ t: 'prefs', patch: { midiOn: true } });
    text.textContent = t('Έτοιμο. Στην πλαϊνή στήλη, Μενού > Συντομεύσεις, πάτα το + δίπλα σε μια εντολή και μετά κάτι στη συσκευή σου. Αυτή τη σελίδα μπορείς να την κλείσεις.', 'Done. In the side panel, Menu > Shortcuts, press + next to a command and then something on your device. You can close this page.');
    go.hidden = true;
  });
})();
