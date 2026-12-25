// Installs/removes the virtual display driver: copies the bundled files out of the app
// package and runs displaysetup.ps1 as administrator (Windows asks the user).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { t, tError } = require('./i18n');

const FILES = ['MttVDD.inf', 'MttVDD.cat', 'MttVDD.dll', 'vdd_settings.xml', 'LICENSE.txt'];

function unpack(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of FILES) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(__dirname, 'driver', f)));
  const script = path.join(dir, 'displaysetup.ps1');
  fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'displaysetup.ps1')));
  return script;
}

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** mode: install | uninstall. Resolves with { reboot, foreign } or throws with a readable message. */
async function setupDriver(mode, workDir) {
  if (process.platform !== 'win32') throw new Error(t('Den Bildschirm-Treiber gibt es nur für Windows'));
  if (process.arch !== 'x64') throw new Error(t('Der Bildschirm-Treiber ist nur für Windows auf x64 dabei'));
  const script = unpack(workDir);
  const result = path.join(workDir, 'result.json');
  fs.rmSync(result, { force: true });
  // Start-Process joins its arguments with spaces, so paths need their own double quotes.
  const args = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${script}"`,
    '-Mode', mode, '-Source', `"${workDir}"`, '-Result', `"${result}"`];
  const cmd = `try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList ${args.map(quote).join(',')} } catch { exit 5 }`;
  const code = await new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, stdio: 'ignore' });
    p.on('error', reject);
    p.on('exit', resolve);
  });
  if (code === 5) throw new Error(t('Abgebrochen: Windows braucht dafür deine Zustimmung als Administrator'));
  let res;
  try {
    res = JSON.parse(fs.readFileSync(result, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(t('Die Einrichtung wurde nicht abgeschlossen'));
  }
  if (!res.ok) throw new Error(tError(res.error || 'Unbekannter Fehler'));
  return { reboot: !!res.reboot, foreign: !!res.foreign };
}

module.exports = { setupDriver };
