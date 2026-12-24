/**
 * The page's own line to the microphone, for long answers (SB-159). It lends the sound to the browser's
 * recognizer and finds the pauses from how loud it is. All it keeps is the last ten seconds of loudness,
 * as numbers: no sound.
 */

/** How often the loudness is read, in milliseconds. */
const READ_EVERY = 40;
const TEN_SECONDS = 10_000 / READ_EVERY;
/** A voice is at least this much louder than the room around it, in decibels. With less, there's no telling them apart. */
const VOICE_ABOVE_ROOM = 10;
/** Even a quiet room is louder than this. Below it, the microphone gives nothing at all. */
const NOTHING = -100;

/**
 * Follows the loudness, in decibels, reading by reading. Answers how long the speaker has been quiet, in
 * milliseconds, or null while the microphone gives nothing.
 */
export function pauseFinder(): (at: number, loudness: number) => number | null {
  const recent: number[] = [];
  let quietSince: number | null = null;
  return (at, loudness) => {
    recent.push(loudness);
    if (recent.length > TEN_SECONDS) recent.shift();
    const sorted = [...recent].sort((a, b) => a - b);
    const room = sorted[Math.floor(sorted.length * 0.1)]!;
    const voice = sorted[Math.floor(sorted.length * 0.8)]!;
    if (voice < NOTHING) return null;
    const quiet = voice - room >= VOICE_ABOVE_ROOM && loudness < room + (voice - room) * 0.3;
    quietSince = quiet ? (quietSince ?? at) : null;
    return quietSince === null ? 0 : at - quietSince;
  };
}

/** How loud a stretch of sound is, in decibels: 0 is the loudest there is. */
function loudnessOf(wave: Float32Array): number {
  let sum = 0;
  for (const x of wave) sum += x * x;
  return 10 * Math.log10(sum / wave.length + 1e-12);
}

export type Mic = { track: MediaStreamTrack; close: () => void };

/**
 * Opens the microphone for the page, and says from then on how long the speaker has been quiet. Null when
 * it can't, or when the browser would have to ask: never a question in the middle of an answer.
 */
export async function openMic(onQuiet: (ms: number | null) => void): Promise<Mic | null> {
  let stream: MediaStream;
  try {
    const { state } = await navigator.permissions.query({ name: "microphone" });
    if (state !== "granted") return null;
    // The sound as it is, the way the recognizer gets it when it opens the microphone itself
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    return null;
  }
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const wave = new Float32Array(analyser.fftSize);
  const quietFor = pauseFinder();
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(wave);
    onQuiet(quietFor(performance.now(), loudnessOf(wave)));
  }, READ_EVERY);
  const track = stream.getAudioTracks()[0]!;
  return {
    track,
    close() {
      clearInterval(timer);
      track.stop();
      void context.close();
    },
  };
}
