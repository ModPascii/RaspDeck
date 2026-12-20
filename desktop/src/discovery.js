// Finds RaspDecks in the local network via mDNS/Bonjour (_raspdeck._tcp).
const { Bonjour } = require('bonjour-service');

function pickAddress(service) {
  const v4 = (service.addresses || []).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
  return v4[0] || service.referer?.address || service.host;
}

function discover(ms = 2500) {
  return new Promise((resolve) => {
    const found = new Map();
    let bonjour;
    try {
      bonjour = new Bonjour();
    } catch {
      resolve([]);
      return;
    }
    const browser = bonjour.find({ type: 'raspdeck' }, (service) => {
      const txt = service.txt || {};
      const id = txt.id || service.fqdn;
      found.set(id, {
        id,
        name: txt.name || service.name,
        host: pickAddress(service),
        hostname: txt.host ? `${txt.host}.local` : service.host,
        port: service.port,
        version: txt.version || '',
      });
    });
    setTimeout(() => {
      try {
        browser.stop();
        bonjour.destroy();
      } catch { /* ignore */ }
      resolve([...found.values()]);
    }, ms);
  });
}

module.exports = { discover };
