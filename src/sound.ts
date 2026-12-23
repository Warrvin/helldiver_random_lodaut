// Subtle Web Audio API synthesizer for Super Destroyer terminal feedback
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function beep(freq: number, duration: number, type: OscillatorType = 'square', gainVal = 0.03) {
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  gain.gain.setValueAtTime(gainVal, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}

export const sound = {
  tick(enabled: boolean) {
    if (!enabled) return;
    beep(620 + Math.random() * 180, 0.035, 'square', 0.018);
  },
  confirm(enabled: boolean) {
    if (!enabled) return;
    beep(520, 0.07, 'triangle', 0.035);
    setTimeout(() => beep(780, 0.12, 'triangle', 0.035), 65);
  },
  lock(enabled: boolean, isLocked: boolean) {
    if (!enabled) return;
    beep(isLocked ? 340 : 540, 0.06, 'sine', 0.03);
  },
  click(enabled: boolean) {
    if (!enabled) return;
    beep(440, 0.04, 'triangle', 0.02);
  },
};
