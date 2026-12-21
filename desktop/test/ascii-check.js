// Windows PowerShell 5.1 reads scripts without BOM as ANSI – umlauts would arrive garbled.
// Keep winhelper.ps1 pure ASCII (use \u00e4 etc. inside the C# strings).
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'src', 'winhelper.ps1');
const text = fs.readFileSync(file, 'utf8');
const bad = [...text].map((c, i) => [c, i]).filter(([c]) => c.charCodeAt(0) > 127);
if (bad.length) {
  const line = text.slice(0, bad[0][1]).split('\n').length;
  console.error(`winhelper.ps1 must be ASCII only – found "${bad[0][0]}" in line ${line}`);
  process.exit(1);
}
