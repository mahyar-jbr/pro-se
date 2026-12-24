/** Tests for the page's own line to the microphone: finding pauses, and opening and closing it. */
import { openMic, pauseFinder } from "./pauses";

/**
 * Reads a loudness every 40 ms for each stretch of [milliseconds, decibels], and gives the last answer after
 * each. Between its words a voice drops to the room for a moment, as real ones do.
 */
function follow(room: number, ...stretches: [ms: number, loudness: number][]) {
  const quietFor = pauseFinder();
  let at = 0;
  return stretches.map(([ms, loudness]) => {
    let quiet: number | null = 0;
    for (const end = at + ms; at < end; at += 40) {
      const reading = at / 40;
      quiet = quietFor(at, (reading % 7 === 3 ? room : loudness) + (reading % 5) - 2);
    }
    return quiet;
  });
}

describe("pauseFinder", () => {
  it("says how long the speaker has been quiet, in a quiet room and in a noisy one", () => {
    for (const room of [-65, -42]) {
      const [talking, pause, more, shortPause] = follow(room, [3000, -25], [400, room], [2000, -25], [200, room]);
      expect([talking, more]).toEqual([0, 0]);
      expect(pause).toBeGreaterThanOrEqual(360);
      expect(pause).toBeLessThan(500);
      expect(shortPause).toBeGreaterThanOrEqual(160);
      expect(shortPause).toBeLessThan(300);
    }
  });

  it("follows someone who speaks softly after a loud start", () => {
    const [, softly, pause] = follow(-60, [8000, -15], [12_000, -48], [400, -60]);
    expect(softly).toBe(0);
    expect(pause).toBeGreaterThanOrEqual(360);
  });

  it("takes a soft word for a word, not for a pause", () => {
    expect(follow(-65, [3040, -25], [160, -45])).toEqual([0, 0]);
  });

  it("finds no pause while the sound hardly changes: that's a room, not a voice", () => {
    expect(follow(-34, [12_000, -30], [400, -37])).toEqual([0, 0]);
  });

  it("says when the microphone gives nothing at all", () => {
    expect(follow(-120, [5000, -120])).toEqual([null]);
  });
});

describe("openMic", () => {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => ({ getAudioTracks: () => [track] }));
  let allowed: PermissionState;
  let sound: number;
  let closed: number;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    [allowed, sound, closed] = ["granted", 0.1, 0];
    vi.stubGlobal("navigator", { permissions: { query: async () => ({ state: allowed }) }, mediaDevices: { getUserMedia } });
    vi.stubGlobal(
      "AudioContext",
      class {
        createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: (wave: Float32Array) => wave.fill(sound) });
        createMediaStreamSource = () => ({ connect: () => {} });
        close = async () => closed++;
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lends the sound as it is, and tells how long the speaker has been quiet until it's closed", async () => {
    const quiet: (number | null)[] = [];
    const mic = (await openMic((ms) => quiet.push(ms)))!;
    expect(mic.track).toBe(track);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    await vi.advanceTimersByTimeAsync(3000);
    sound = 0.001;
    await vi.advanceTimersByTimeAsync(1000);
    expect(quiet.at(-1)).toBeGreaterThanOrEqual(320);
    mic.close();
    const readings = quiet.length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(quiet).toHaveLength(readings);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(closed).toBe(1);
  });

  it("never makes the browser ask in the middle of an answer", async () => {
    allowed = "prompt";
    expect(await openMic(() => {})).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("gives nothing when the microphone can't be opened", async () => {
    getUserMedia.mockRejectedValueOnce(new Error("in use"));
    expect(await openMic(() => {})).toBeNull();
  });
});
