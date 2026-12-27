// Zugangssperre: Fingerabdruck des Handys (WebAuthn) und ein Zugangscode als Ersatz.
// Sie sperrt die Anzeige der App. Die Dateien selbst werden nicht zusätzlich verschlüsselt.
const Sperre = (() => {
  const $ = i => document.getElementById(i), wurzel = document.documentElement, PFAD = 'einstellungen/sperre', FRIST = 60000;
  const zufall = n => crypto.getRandomValues(new Uint8Array(n));
  const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))), un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const hash = async (code, salz) => b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(salz), iterations: 310000 }, await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']), 256));
  let daten = null, zu = true, weg = 0, danach = null, laeuft = false, vorhang = false;

  const zeig = abbrechbar => {
    wurzel.classList.add('zu'); zu = true; $('zC').value = ''; $('zE').textContent = '';
    $('zF').hidden = !daten?.id; $('zA').hidden = !abbrechbar; $('zT').textContent = abbrechbar ? 'Zur Sicherheit bestätigen' : 'Belegmappe ist gesperrt';
    if (!$('z').open) $('z').showModal();
  };
  const auf = () => { zu = false; vorhang = false; wurzel.classList.remove('zu'); if ($('z').open) $('z').close(); const f = danach; danach = null; f?.(); };
  // Schließt Android das Sperrfenster über die Zurück-Geste, bleibt der Inhalt verborgen und es kommt sofort wieder
  $('z').addEventListener('close', () => { if (zu && !$('z').open) $('z').showModal(); });
  $('z').addEventListener('cancel', e => e.preventDefault());

  const finger = async () => {
    if (!daten?.id || laeuft) return; laeuft = true;
    try {
      const r = await navigator.credentials.get({ publicKey: { challenge: zufall(32), allowCredentials: [{ type: 'public-key', id: un64(daten.id), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
      if (new Uint8Array(r.response.authenticatorData)[32] & 4) auf(); else throw 0;
    } catch { if (zu) $('zE').textContent = 'Nicht entsperrt. Versuche es noch einmal oder nimm den Zugangscode.'; }
    laeuft = false;
  };
  const speicher = d => { daten = d; return Lokal.db.doc(PFAD).set(d); };
  $('zF').onclick = finger;
  $('zForm').onsubmit = async e => {
    e.preventDefault(); const E = $('zE'), rest = Math.ceil(((daten.bis || 0) - Date.now()) / 1000);
    if (rest > 0) { E.textContent = `Zu viele Versuche. Bitte ${rest} Sekunden warten.`; return; }
    if (!$('zC').value) return;
    $('zO').disabled = true; const ok = await hash($('zC').value, daten.salz) === daten.hash; $('zO').disabled = false; $('zC').value = '';
    if (ok) { if (daten.falsch) await speicher({ ...daten, falsch: 0, bis: 0 }); auf(); return; }
    const falsch = (daten.falsch || 0) + 1, pause = falsch % 5 ? 0 : 30000 * 2 ** Math.min(falsch / 5 - 1, 7);
    await speicher({ ...daten, falsch, bis: pause ? Date.now() + pause : 0 });
    E.textContent = pause ? `Zu viele Versuche. Bitte ${pause / 1000} Sekunden warten.` : 'Der Zugangscode stimmt nicht.';
  };
  $('zA').onclick = () => { danach = null; auf(); };

  document.addEventListener('visibilitychange', () => {
    if (!daten) return;
    if (document.hidden) { if (!zu) { weg = Date.now(); vorhang = true; wurzel.classList.add('zu'); } return; }
    if (!vorhang) return; vorhang = false;
    if (Date.now() - weg < FRIST) { wurzel.classList.remove('zu'); return; }
    danach = null; zeig(false); finger();
  });

  /* Einrichten */
  const male = () => { $('zStand').textContent = !daten ? 'Zurzeit kann jeder die Belege sehen, der dein entsperrtes Handy in der Hand hat.' : daten.id ? 'Die Sperre ist an, mit Fingerabdruck und Zugangscode.' : 'Die Sperre ist an, mit Zugangscode.'; $('zAn').textContent = daten ? 'Sperre ausschalten' : 'Sperre einrichten'; $('zJetzt').hidden = !daten; };
  $('zJetzt').onclick = () => zeig(false);
  $('zAn').onclick = () => {
    if (!daten) { $('eC1').value = $('eC2').value = $('eE').textContent = ''; $('e').showModal(); return; }
    danach = async () => { await Lokal.db.doc(PFAD).delete(); daten = null; male(); }; zeig(true); finger();
  };
  $('eForm').oninput = () => $('eE').textContent = '';
  $('eAb').onclick = () => $('e').close();
  $('eForm').onsubmit = async ev => {
    ev.preventDefault(); const c = $('eC1').value, E = $('eE');
    if (c.length < 6) { E.textContent = 'Der Zugangscode braucht mindestens 6 Zeichen.'; return; }
    if (c !== $('eC2').value) { E.textContent = 'Die beiden Codes stimmen nicht überein.'; return; }
    $('eO').disabled = true; let id = '', hinweis = '';
    try {
      if (!window.PublicKeyCredential || !await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) throw 0;
      const r = await navigator.credentials.create({ publicKey: { challenge: zufall(32), rp: { name: 'Belegmappe' }, user: { id: zufall(16), name: 'Belegmappe', displayName: 'Belegmappe' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, attestation: 'none', timeout: 60000 } });
      id = b64(r.rawId);
    } catch { hinweis = ' Der Fingerabdruck wurde nicht eingerichtet. Schalte die Sperre aus und wieder ein, um es noch einmal zu versuchen.'; }
    try { const salz = b64(zufall(16)); await speicher({ id, salz, hash: await hash(c, salz) }); $('e').close(); male(); $('zStand').textContent += hinweis; }
    catch { daten = null; E.textContent = 'Die Sperre konnte nicht gespeichert werden.'; }
    $('eO').disabled = false; $('eC1').value = $('eC2').value = '';
  };

  return {
    // Ruft start() erst auf, wenn die App entsperrt ist
    async beginn(start) {
      try { daten = await Lokal.db.doc(PFAD).get() || null; } catch { daten = null; }
      male(); danach = start; if (!daten) return auf(); zeig(false); finger();
    }
  };
})();
