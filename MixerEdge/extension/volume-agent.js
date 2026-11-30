// MixerEdge volume agent. Runs in the page (MAIN world) of Chrome apps that open in
// their own window. Windows sees all of Chrome as one audio session, so per-app volume
// has to happen inside the page: every <audio>/<video> element and every Web Audio
// graph is scaled by a factor (0..1) that the extension sets with __mixerEdgeSetVolume.
// The page keeps seeing the volume it set itself.
(() => {
  if (window.__mixerEdgeSetVolume) return;

  let factor = 1;

  // ------------------------------------------------------------ <audio> / <video>
  const volDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
  const own = new WeakMap();      // element -> volume the page asked for
  const media = new Set();        // elements seen playing or having their volume set

  function apply(el) {
    if (!own.has(el)) own.set(el, volDesc.get.call(el));
    try { volDesc.set.call(el, own.get(el) * factor); } catch { /* element gone */ }
  }
  function track(el) {
    if (!media.has(el)) media.add(el);
    apply(el);
  }

  Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
    configurable: true,
    enumerable: volDesc.enumerable,
    get() {
      const v = own.get(this);
      return v === undefined ? volDesc.get.call(this) : v;
    },
    set(v) {
      const n = Number(v);
      if (!(n >= 0 && n <= 1)) { volDesc.set.call(this, v); return; } // native error for bad values
      own.set(this, n);
      track(this);
    },
  });

  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    track(this);
    return play.apply(this, arguments);
  };
  document.addEventListener('play', (ev) => { if (ev.target instanceof HTMLMediaElement) track(ev.target); }, true);
  document.querySelectorAll('audio, video').forEach(track);

  // ------------------------------------------------------------ Web Audio
  // context.destination returns a gain node wired to the real destination.
  const contexts = [];            // WeakRef<AudioContext>
  const gains = new WeakMap();    // context -> GainNode
  const Base = window.BaseAudioContext || window.AudioContext;
  const destDesc = Base && Object.getOwnPropertyDescriptor(Base.prototype, 'destination');
  if (destDesc && destDesc.get) {
    const connect = AudioNode.prototype.connect;
    Object.defineProperty(Base.prototype, 'destination', {
      configurable: true,
      enumerable: destDesc.enumerable,
      get() {
        const real = destDesc.get.call(this);
        if (window.OfflineAudioContext && this instanceof OfflineAudioContext) return real;
        let g = gains.get(this);
        if (!g) {
          g = this.createGain();
          g.gain.value = factor;
          connect.call(g, real);
          // libraries read these from the destination node
          Object.defineProperty(g, 'maxChannelCount', { get: () => real.maxChannelCount });
          gains.set(this, g);
          contexts.push(new WeakRef(this));
        }
        return g;
      },
    });
  }

  // ------------------------------------------------------------ control
  window.__mixerEdgeSetVolume = (f) => {
    const n = Number(f);
    if (!(n >= 0 && n <= 1)) return;
    factor = n;
    for (const el of media) {
      if (!el.isConnected && el.paused) { media.delete(el); continue; }
      apply(el);
    }
    for (let i = contexts.length - 1; i >= 0; i--) {
      const ctx = contexts[i].deref();
      if (!ctx || ctx.state === 'closed') { contexts.splice(i, 1); continue; }
      const g = gains.get(ctx);
      if (g) g.gain.setTargetAtTime(factor, ctx.currentTime, 0.02);
    }
  };
})();
