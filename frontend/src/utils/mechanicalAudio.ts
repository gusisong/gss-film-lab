/**
 * Lightweight Web Audio API tactile micro-sound synthesizer for iOS Safari PWA.
 * Synthesizes 4-8ms low-gain pulses on user interaction; zero external audio assets.
 */

export type MechanicalSoundKind =
  | "detent"
  | "latch"
  | "switch"
  | "timer_bell"
  | "alert_chime"
  | "peel_tick"
  | "peel_release";

const STORAGE_KEY = "filmlab:mech_sound";

let sharedCtx: AudioContext | null = null;

export function isMechanicalSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function setMechanicalSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function playMechanicalSound(kind: MechanicalSoundKind): void {
  if (!isMechanicalSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (kind === "detent") {
      // 5ms highpass-filtered triangle pulse (1500Hz -> 340Hz)
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(1500, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.005);

      filter.type = "highpass";
      filter.frequency.setValueAtTime(800, now);

      gain.gain.setValueAtTime(0.042, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.005);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.0055);
      return;
    }

    if (kind === "latch") {
      // 7ms dual-oscillator mechanical film-advance latch pulse
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "triangle";
      osc1.frequency.setValueAtTime(920, now);
      osc1.frequency.exponentialRampToValueAtTime(220, now + 0.007);

      osc2.type = "sine";
      osc2.frequency.setValueAtTime(480, now);
      osc2.frequency.exponentialRampToValueAtTime(140, now + 0.007);

      gain.gain.setValueAtTime(0.048, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.007);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.0075);
      osc2.stop(now + 0.0075);
      return;
    }

    if (kind === "timer_bell") {
      // GraLab darkroom mechanical timer single brass ding (~240ms natural decay)
      const fundamental = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const strike = ctx.createOscillator();
      const strikeFilter = ctx.createBiquadFilter();
      const bellGain = ctx.createGain();
      const overtoneGain = ctx.createGain();
      const strikeGain = ctx.createGain();

      fundamental.type = "sine";
      fundamental.frequency.setValueAtTime(1318.5, now);

      overtone.type = "sine";
      overtone.frequency.setValueAtTime(2637, now);

      strike.type = "triangle";
      strike.frequency.setValueAtTime(3950, now);
      strikeFilter.type = "highpass";
      strikeFilter.frequency.setValueAtTime(2400, now);

      bellGain.gain.setValueAtTime(0.0001, now);
      bellGain.gain.linearRampToValueAtTime(0.062, now + 0.004);
      bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

      overtoneGain.gain.setValueAtTime(0.0001, now);
      overtoneGain.gain.linearRampToValueAtTime(0.022, now + 0.003);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

      strikeGain.gain.setValueAtTime(0.03, now);
      strikeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.006);

      fundamental.connect(bellGain);
      bellGain.connect(ctx.destination);

      overtone.connect(overtoneGain);
      overtoneGain.connect(ctx.destination);

      strike.connect(strikeFilter);
      strikeFilter.connect(strikeGain);
      strikeGain.connect(ctx.destination);

      fundamental.start(now);
      overtone.start(now);
      strike.start(now);
      fundamental.stop(now + 0.26);
      overtone.stop(now + 0.15);
      strike.stop(now + 0.007);
      return;
    }

    if (kind === "alert_chime") {
      // Subtle dual-tap damped mechanical warning (two 35ms pulses spaced 95ms apart)
      for (const offset of [0, 0.095]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = now + offset;
        osc.type = "triangle";
        osc.frequency.setValueAtTime(340, t);
        osc.frequency.exponentialRampToValueAtTime(220, t + 0.035);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.055, t + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.04);
      }
      return;
    }

    if (kind === "peel_tick" || kind === "peel_release") {
      // Short bandpass-filtered noise burst mimicking matte adhesive label peel
      const durationSec = kind === "peel_tick" ? 0.014 : 0.055;
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(kind === "peel_tick" ? 2100 : 1450, now);
      if (kind === "peel_release") {
        filter.frequency.exponentialRampToValueAtTime(520, now + durationSec);
      }
      filter.Q.setValueAtTime(kind === "peel_tick" ? 2.4 : 1.1, now);

      const gain = ctx.createGain();
      const peak = kind === "peel_tick" ? 0.022 : 0.042;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + durationSec + 0.005);
      return;
    }

    // "switch": 4ms crisp shutter/button micro-switch click
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(1800, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.004);

    gain.gain.setValueAtTime(0.036, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.004);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.0045);
  } catch {
    // Never allow Web Audio issues to disrupt UI interactions
  }
}
