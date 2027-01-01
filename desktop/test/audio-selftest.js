// Tests which audio output a button switches to (src/audio.js). Runs without a sound card.
const assert = require('assert');
const { appId, nextOutput } = require('../src/audio');

const head = { id: '{a}', name: 'Kopfhörer' };
const speak = { id: '{b}', name: 'Lautsprecher' };
const tv = { id: '{c}', name: 'TV' };
const all = [head, speak, tv];

assert.strictEqual(appId('C:\\Apps\\Discord.EXE'), 'discord');
assert.strictEqual(appId('spotify'), 'spotify');
assert.strictEqual(appId(undefined), '');

// nothing chosen: through all of them
assert.strictEqual(nextOutput(all, '{a}', undefined), speak);
assert.strictEqual(nextOutput(all, '{c}', []), head);
// two chosen: back and forth, from elsewhere to the first one
assert.strictEqual(nextOutput(all, '{a}', [head, tv]), tv);
assert.strictEqual(nextOutput(all, '{c}', [head, tv]), head);
assert.strictEqual(nextOutput(all, '{b}', [head, tv]), head);
// one chosen: always this one
assert.strictEqual(nextOutput(all, '{b}', [tv]), tv);
assert.strictEqual(nextOutput(all, '{c}', [tv]), tv);
// new id after a driver update: the name counts
assert.strictEqual(nextOutput(all, '{b}', [{ id: '{old}', name: 'Kopfhörer' }]), head);
// unplugged
assert.throws(() => nextOutput([speak], '{b}', [head]), /„Kopfhörer“ ist nicht angeschlossen/);
assert.throws(() => nextOutput([speak], '{b}', [speak, head]), /„Kopfhörer“ ist nicht angeschlossen/);
assert.strictEqual(nextOutput([speak, tv], '{c}', [speak, head]), speak);
assert.throws(() => nextOutput([], '', []), /Kein Audiogerät gefunden/);
console.log('PASS audio outputs');
