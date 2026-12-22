// Runs in a hidden window: captures the second screen and sends it to the deck via WebRTC.
const bridge = window.raspdeckDisplay;
let stream = null;
let pc = null;
let pending = [];

// called by display.js
window.startCapture = async () => {
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 }, cursor: 'always' },
      audio: false, // the sound stays on the PC
    });
    const [track] = stream.getVideoTracks();
    track.contentHint = 'motion';
    track.addEventListener('ended', () => bridge.send({ type: 'ended' }));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};

// Each "ready" from the deck starts a fresh connection (first start, reload, lost network).
async function connect() {
  if (pc) pc.close();
  pending = [];
  const conn = new RTCPeerConnection();
  pc = conn;
  conn.onicecandidate = (e) => {
    if (pc === conn && e.candidate) bridge.send({ type: 'signal', data: { candidate: e.candidate.toJSON() } });
  };
  const sender = conn.addTrack(stream.getVideoTracks()[0], stream);
  await conn.setLocalDescription(await conn.createOffer());
  const params = sender.getParameters();
  params.degradationPreference = 'maintain-resolution';
  if (params.encodings?.[0]) params.encodings[0].maxBitrate = 8_000_000;
  await sender.setParameters(params).catch(() => {});
  if (pc === conn) bridge.send({ type: 'signal', data: { sdp: conn.localDescription.toJSON() } });
}

let chain = Promise.resolve();
bridge.onSignal((data) => {
  chain = chain.then(async () => {
    if (!stream || !data) return;
    if (data.ready) {
      await connect();
    } else if (data.sdp && pc && pc.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription(data.sdp);
      for (const c of pending) await pc.addIceCandidate(c).catch(() => {});
      pending = [];
    } else if (data.candidate && pc) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else pending.push(data.candidate);
    }
  }).catch((err) => console.warn(err));
});
