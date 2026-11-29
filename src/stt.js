// Speech-to-text providers behind one interface.
//   start({ lang, hints, onInterim, onFinal, onError, onEnd })  ->  stop()
// 1. 'wispr'   Wispr Flow REST API (https://api-docs.wisprflow.ai). Needs a key: either WISPR_API_KEY on the
//              bundled server (proxied at /api/stt, key never reaches the browser) or a key pasted in Settings
//              (kept only in this browser's localStorage, sent straight to Wispr). Without a key it reports "key not set".
// 2. 'browser' Web Speech API (Chrome/Edge/Android). No key. The working fallback so the app always starts.

export const WISPR_REST = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const LS_KEY = 'bolkhata.wisprKey';

// ---------- audio helpers (pure, unit-tested) ----------
export function downmixResample(channels, fromRate, toRate = 16000) {
  const n = channels[0].length, mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i] += ch[i] / channels.length;
  if (fromRate === toRate) return mono;
  const ratio = fromRate / toRate, out = new Float32Array(Math.floor(n / ratio));
  for (let i = 0; i < out.length; i++) { // box-filter average, good enough for speech
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += mono[j]; out[i] = s / Math.max(1, b - a);
  }
  return out;
}
export function encodeWav(samples, rate = 16000) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Uint8Array(buf);
}
export function toBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Request body per Wispr docs: base64 16 kHz WAV, ISO-639-1 language list, context with names for spelling. */
export function wisprBody(b64, lang, hints = []) {
  return { audio: b64, language: [lang.slice(0, 2)], context: { app: { name: 'BolKhata', type: 'other' }, dictionary_context: hints.slice(0, 200) } };
}

// ---------- key / config ----------
export const browserKey = () => { try { return localStorage.getItem(LS_KEY) || ''; } catch { return ''; } };
export const setBrowserKey = (k) => (k ? localStorage.setItem(LS_KEY, k.trim()) : localStorage.removeItem(LS_KEY));
let serverCfg = null;
export async function serverConfig() {
  if (serverCfg) return serverCfg;
  try { const r = await fetch('api/config', { cache: 'no-store' }); serverCfg = r.ok ? await r.json() : { wispr: false, server: false }; }
  catch { serverCfg = { wispr: false, server: false }; }
  return serverCfg;
}
export function wisprReady(cfg) { return !!(cfg?.wispr || browserKey()); }

// ---------- providers ----------
export function browserSupported() { return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

export function browserProvider() {
  let rec = null;
  return {
    id: 'browser',
    start({ lang, onInterim, onFinal, onError, onEnd }) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { onError?.('unsupported'); onEnd?.(); return; }
      let finalText = '';
      rec = new SR(); rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let interim = ''; finalText = '';
        for (const r of e.results) (r.isFinal ? (finalText += r[0].transcript + ' ') : (interim += r[0].transcript));
        onInterim?.((finalText + interim).trim());
      };
      rec.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') onError?.(e.error); };
      rec.onend = () => { const t = finalText.trim(); rec = null; if (t) onFinal?.(t); onEnd?.(); };
      try { rec.start(); } catch (e) { onError?.(String(e.message || e)); onEnd?.(); }
    },
    stop() { try { rec?.stop(); } catch {} },
  };
}

export function wisprProvider() {
  let stopFn = null;
  return {
    id: 'wispr',
    async start({ lang, hints = [], onInterim, onFinal, onError, onEnd }) {
      const cfg = await serverConfig();
      const key = browserKey();
      if (!cfg.wispr && !key) { onError?.('key not set'); onEnd?.(); return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
      catch (e) { onError?.('mic: ' + (e.name || e.message)); onEnd?.(); return; }
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const chunks = []; let heard = false, quietSince = performance.now(), done = false;
      const t0 = performance.now();
      proc.onaudioprocess = (ev) => {
        const d = new Float32Array(ev.inputBuffer.getChannelData(0)); chunks.push(d);
        let rms = 0; for (const x of d) rms += x * x; rms = Math.sqrt(rms / d.length);
        const now = performance.now();
        if (rms > 0.02) { heard = true; quietSince = now; }
        onInterim?.(heard ? '🎙 …' : '');
        if ((heard && now - quietSince > 1300) || now - t0 > 15000 || (!heard && now - t0 > 6000)) finish();
      };
      src.connect(proc); proc.connect(ctx.destination);
      const finish = async () => {
        if (done) return; done = true;
        proc.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop());
        const rate = ctx.sampleRate; ctx.close();
        if (!heard) { onEnd?.(); return; }
        const all = new Float32Array(chunks.reduce((s, c) => s + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
        const body = wisprBody(toBase64(encodeWav(downmixResample([all], rate))), lang, hints);
        onInterim?.('…');
        try {
          const r = cfg.wispr
            ? await fetch('api/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            : await fetch(WISPR_REST, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.detail || 'HTTP ' + r.status);
          if (j.text?.trim()) onFinal?.(j.text.trim());
        } catch (e) { onError?.('Wispr: ' + e.message); }
        onEnd?.();
      };
      stopFn = finish;
    },
    stop() { stopFn?.(); },
  };
}

/** setting: 'auto' | 'wispr' | 'browser'. Auto = Wispr when a key is available, else browser speech. */
export function pickProvider(setting, cfg) {
  if (setting === 'browser') return browserProvider();
  if (setting === 'wispr') return wisprProvider();
  return wisprReady(cfg) ? wisprProvider() : browserProvider();
}
