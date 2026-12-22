// Windows PowerShell 5.1 reads scripts without BOM as ANSI – umlauts would arrive garbled.
// Keep the .ps1 files pure ASCII (use \u00e4 etc. inside the C# strings).
const fs = require('fs');
const path = require('path');

for (const name of ['winhelper.ps1', 'displaysetup.ps1']) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
  const bad = [...text].map((c, i) => [c, i]).filter(([c]) => c.charCodeAt(0) > 127);
  if (bad.length) {
    const line = text.slice(0, bad[0][1]).split('\n').length;
    console.error(`${name} must be ASCII only – found "${bad[0][0]}" in line ${line}`);
    process.exit(1);
  }
}
