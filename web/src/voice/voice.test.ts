/** Tests for the voice module, with fake speech engines. */
import { FakeRecognition, fakeMic, fakeRecognitionCtor, fakeSynth } from "./fakes";
import { Listener, configureVoice, listenProblem, onDeviceStatus, pickVoices, speak, stopSpeaking } from "./voice";

const voice = (name: string, lang: string, localService = true) => ({ name, lang, localService }) as SpeechSynthesisVoice;

let now = 0;
beforeEach(() => {
  FakeRecognition.reset();
  now = 1000;
  configureVoice({ Recognition: fakeRecognitionCtor, now: () => now, openMic: null });
});

describe("pickVoices", () => {
  it("gives the two speakers different voices, preferring on-device Canadian English", () => {
    const v = pickVoices([voice("Remote US", "en-US", false), voice("Thomas", "fr-FR"), voice("Clara", "en-CA"), voice("Sam", "en-US")])!;
    expect(v.adjudicator.voice.name).toBe("Clara");
    expect(v.other_side.voice.name).toBe("Sam");
  });

  it("never picks a voice that isn't on the device, even a Canadian one", () => {
    const v = pickVoices([voice("Google Canadian English", "en-CA", false), voice("Google US English", "en-US", false), voice("Sam", "en-US")])!;
    expect(v.adjudicator.voice.name).toBe("Sam");
    expect(v.other_side.voice.name).toBe("Sam");
  });

  it("changes pitch and rate when there's only one voice on the device", () => {
    const v = pickVoices([voice("Only", "en-US"), voice("Remote", "en-GB", false)])!;
    expect(v.adjudicator.voice).toBe(v.other_side.voice);
    expect(v.other_side.pitch).not.toBe(v.adjudicator.pitch);
    expect(v.other_side.rate).not.toBe(v.adjudicator.rate);
  });

  it("gives nothing when no English voice is on the device, so nothing is read aloud", () => {
    expect(pickVoices([voice("Google US English", "en-US", false), voice("Thomas", "fr-FR")])).toBeNull();
    expect(pickVoices([])).toBeNull();
  });
});

describe("speak, on a voice that never says it has finished", () => {
  const clara = { voice: voice("Clara", "en-CA"), pitch: 1, rate: 1 };
  const question = "When did you first tell the landlord about the heat, and how did you tell them?"; // about 5 seconds
  let engine: ReturnType<typeof fakeSynth>;
  let over: string[];
  const read = (name: string, text = question) => void speak(text, clara).then((spoken) => over.push(`${name}: ${spoken}`));
  beforeEach(() => {
    vi.useFakeTimers();
    engine = fakeSynth([], true);
    configureVoice({ synth: engine.synth, makeUtterance: engine.makeUtterance });
    over = [];
  });
  afterEach(() => vi.useRealTimers());

  it("gives the line up and lets go of the voice, but never cuts one that's only slow", async () => {
    read("the question");
    await vi.advanceTimersByTimeAsync(18_000); // less than a third of the usual pace
    expect(over).toEqual([]);
    expect(engine.isSpeaking()).toBe(true);
    await vi.advanceTimersByTimeAsync(4000);
    expect(over).toEqual(["the question: false"]);
    expect(engine.isSpeaking()).toBe(false); // it isn't heard later, over an answer
  });

  it("gives a long line longer", async () => {
    read("three questions", [question, question, question].join(" "));
    await vi.advanceTimersByTimeAsync(48_000);
    expect(over).toEqual([]);
  });

  it("never cuts the next line with the time limit of one that ended or was skipped", async () => {
    read("ended");
    engine.finish();
    engine.synth.cancel = () => {}; // a browser that drops the line and says nothing
    read("skipped");
    stopSpeaking();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(over).toEqual(["ended: true", "skipped: true"]);
    const cut = vi.spyOn(engine.synth, "cancel");
    read("next");
    await vi.advanceTimersByTimeAsync(18_000); // past the time of the two before it
    expect(cut).not.toHaveBeenCalled();
    expect(over).toHaveLength(2);
  });
});

describe("Listener", () => {
  it("keeps every word across the browser's own restarts and times the open mic", async () => {
    const heard: string[] = [];
    const listener = new Listener({ onDevice: true, onText: (s, g) => heard.push(`${s}|${g}`), onProblem: () => {} });
    listener.start();
    const first = FakeRecognition.latest;
    expect(first).toMatchObject({ lang: "en-CA", continuous: true, interimResults: true, processLocally: true });

    first.hear("The heat stopped on November 3.", "I texted");
    first.sound("audioend");
    expect(FakeRecognition.instances).toHaveLength(1); // two at once can't have the browser's mic
    first.endByItself(); // Safari stops after about a minute, here before it settled the last words
    expect(FakeRecognition.instances).toHaveLength(2);
    FakeRecognition.latest.hear("the manager that day."); // the new session only hears what comes next
    expect(heard.at(-1)).toBe("The heat stopped on November 3. I texted the manager that day.|");

    now += 42_000;
    const result = await listener.stop();
    expect(result).toEqual({ text: "The heat stopped on November 3. I texted the manager that day.", openMs: 42_000 });
  });

  it("goes on from the words an answer already has, and adds up the time", async () => {
    const heard: string[] = [];
    const before = { text: "The heat stopped on November 3.", openMs: 4_000 };
    const listener = new Listener({ onDevice: false, before, onText: (s, g) => heard.push(`${s}|${g}`), onProblem: () => {} });
    listener.start();
    now += 1_000;
    expect(listener.heard).toBeNull(); // nothing new yet
    FakeRecognition.latest.hear("I texted", "the man");
    expect(heard.at(-1)).toBe("The heat stopped on November 3. I texted|the man");
    expect(listener.heard).toEqual({ text: "The heat stopped on November 3. I texted the man", openMs: 5_000 });
    FakeRecognition.latest.hear("the manager.");
    now += 1_000;
    const stopped = listener.stop();
    now += 700; // the browser takes a moment to settle: the time is up to the tap
    expect(await stopped).toEqual({ text: "The heat stopped on November 3. I texted the manager.", openMs: 6_000 });
  });

  it("says when the browser really listens, and times the mic from there", async () => {
    vi.useFakeTimers();
    try {
      FakeRecognition.ready = false; // Firefox asks, or starts up, first
      const onOpen = vi.fn();
      const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {}, onOpen });
      listener.start();
      now += 2_000;
      expect(onOpen).not.toHaveBeenCalled();
      expect(listener.openMs).toBe(0);
      const rec = FakeRecognition.latest;
      rec.sound("audiostart");
      expect(onOpen).toHaveBeenCalledTimes(1);
      now += 3_000;
      rec.hear("I'm Sam Rivera.");
      rec.endByItself(); // the next session is the same answer
      FakeRecognition.latest.sound("audiostart");
      expect(onOpen).toHaveBeenCalledTimes(1);
      now += 1_000;
      const stopped = listener.stop();
      await vi.advanceTimersByTimeAsync(0);
      expect(await stopped).toEqual({ text: "I'm Sam Rivera.", openMs: 4_000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("listens a second after a browser says only that it started, unless the person stopped", () => {
    vi.useFakeTimers();
    try {
      FakeRecognition.ready = false;
      const opened = [vi.fn(), vi.fn()];
      const [first, second] = opened.map((onOpen) => new Listener({ onDevice: false, onText: () => {}, onProblem: () => {}, onOpen }));
      first!.start();
      FakeRecognition.latest.onstart?.();
      vi.advanceTimersByTime(900);
      expect(opened[0]).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(opened[0]).toHaveBeenCalledTimes(1);
      second!.start();
      FakeRecognition.latest.onstart?.();
      second!.abort();
      vi.advanceTimersByTime(5_000);
      expect(opened[1]).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes words as a sign too, and then counts from the tap", () => {
    FakeRecognition.ready = false;
    const onOpen = vi.fn();
    const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {}, onOpen });
    listener.start();
    now += 1_500;
    FakeRecognition.latest.hear("", "I'm");
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(listener.openMs).toBe(1_500);
  });

  it("writes an exhibit's number as a number, in the record as it's heard and in the answer that's sent", async () => {
    const heard: string[] = [];
    const listener = new Listener({ onDevice: false, onText: (s, g) => heard.push(`${s}|${g}`), onProblem: () => {} });
    listener.start();
    const rec = FakeRecognition.latest;
    expect(rec.maxAlternatives).toBe(10);
    rec.hear(null, "that's exhibit one");
    expect(heard.at(-1)).toBe("|that's Exhibit 1");
    rec.hear("I emailed them that's exhibit for", "", ["I emailed them that's Exhibit 4"]);
    expect(heard.at(-1)).toBe("I emailed them that's Exhibit 4|");
    expect((await listener.stop())?.text).toBe("I emailed them that's Exhibit 4");
  });

  it("gives back nothing when it heard nothing new", async () => {
    const quiet = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
    quiet.start();
    expect(await quiet.stop()).toBeNull();
    const before = { text: "I'm Sam Rivera,", openMs: 0, typed: true };
    const again = new Listener({ onDevice: false, before, onText: () => {}, onProblem: () => {} });
    again.start();
    expect(await again.stop()).toBeNull();
  });

  it("sends the words still being guessed when the browser never settles them, then lets the mic go for good", async () => {
    vi.useFakeTimers();
    try {
      const heard: string[] = [];
      const listener = new Listener({ onDevice: false, onText: (s, g) => heard.push(`${s}|${g}`), onProblem: () => {} });
      listener.start();
      const rec = FakeRecognition.latest;
      rec.stop = () => {}; // some browsers never say they've ended
      const abort = vi.spyOn(rec, "abort");
      rec.hear("The heat stopped on November 3.", "I texted");
      const stopped = listener.stop();
      rec.hear(null, "I texted the manager"); // words said before Stop can still come
      await vi.advanceTimersByTimeAsync(3999);
      expect(abort).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect((await stopped)?.text).toBe("The heat stopped on November 3. I texted the manager");
      expect(abort).toHaveBeenCalledTimes(1);
      rec.hear("Is it still on?");
      expect(heard.at(-1)).toBe("The heat stopped on November 3.|I texted the manager");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for the last words of a slow speech service", async () => {
    vi.useFakeTimers();
    try {
      const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
      listener.start();
      const rec = FakeRecognition.latest;
      rec.stop = () => {
        setTimeout(() => rec.hear(null, "a while ago sometime in the"), 1200);
        setTimeout(() => rec.hear("a while ago sometime in the fall"), 1775); // as measured in Chrome
        setTimeout(() => rec.endByItself(), 1775);
      };
      rec.hear(null, "a while ago");
      const stopped = listener.stop();
      await vi.advanceTimersByTimeAsync(1775);
      expect((await stopped)?.text).toBe("a while ago sometime in the fall");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits less in a browser that never says it has ended, until it does", async () => {
    vi.useFakeTimers();
    /** How long the wait is after Stop, in a browser that says it has ended after this long, or never. */
    const waits = async (endsAfter?: number) => {
      const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
      listener.start();
      const rec = FakeRecognition.latest;
      rec.stop = () => endsAfter !== undefined && setTimeout(() => rec.endByItself(), endsAfter);
      const from = Date.now();
      const stopped = listener.stop().then(() => Date.now() - from);
      await vi.advanceTimersByTimeAsync(10_000);
      return stopped;
    };
    try {
      expect(await waits()).toBe(4000);
      expect(await waits()).toBe(1500);
      expect(await waits(100)).toBe(100);
      expect(await waits()).toBe(4000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps waiting while words still come after Stop, for ten seconds at most", async () => {
    vi.useFakeTimers();
    try {
      const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
      listener.start();
      const rec = FakeRecognition.latest;
      const words = "the heat came back on December 14 after six weeks".split(" ");
      rec.stop = () => words.forEach((_, i) => setTimeout(() => rec.hear(null, words.slice(0, i + 1).join(" ")), (i + 1) * 1200)); // a word every 1.2 seconds, and never done
      const from = Date.now();
      const stopped = listener.stop().then((answer) => [answer?.text, Date.now() - from]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await stopped).toEqual(["the heat came back on December 14 after", 10_000]);
      // Slow isn't silent: when some words came, the next answer gets as long
      for (const late of ["thank you", ""]) {
        const next = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
        next.start();
        const slow = FakeRecognition.latest;
        slow.stop = () => late && setTimeout(() => slow.hear(null, late), 1000);
        let over = false;
        void next.stop().then(() => (over = true));
        await vi.advanceTimersByTimeAsync(3900);
        expect(over).toBe(false);
        await vi.advanceTimersByTimeAsync(1200);
        expect(over).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the mic go only once, so an old time limit can't touch the next answer", async () => {
    vi.useFakeTimers();
    try {
      const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} });
      listener.start();
      const abort = vi.spyOn(FakeRecognition.latest, "abort");
      await listener.stop(); // the browser says it has ended
      await vi.advanceTimersByTimeAsync(4000);
      expect(abort).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps quiet about a problem that comes after Stop: the answer still goes", async () => {
    const problems: string[] = [];
    const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: (c) => problems.push(c) });
    listener.start();
    const rec = FakeRecognition.latest;
    rec.hear("The heat stopped on November 3.");
    const stopped = listener.stop();
    rec.fail("network");
    expect((await stopped)?.text).toBe("The heat stopped on November 3.");
    expect(problems).toEqual([]);
  });

  it("leaves processLocally alone when the device can't do it", () => {
    new Listener({ onDevice: false, onText: () => {}, onProblem: () => {} }).start();
    expect(FakeRecognition.latest.processLocally).toBeUndefined();
  });

  it("reports a refused mic, and ignores silence", () => {
    const problems: string[] = [];
    const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: (c) => problems.push(c) });
    listener.start();
    FakeRecognition.latest.fail("no-speech");
    FakeRecognition.latest.fail("not-allowed");
    expect(problems).toEqual(["not-allowed"]);
  });
});

describe("Listener, on a long answer in Chrome on a computer", () => {
  let mic: ReturnType<typeof fakeMic>;
  let heard: string[];
  const listen = (onDevice = false) => {
    const listener = new Listener({ onDevice, onText: (s, g) => heard.push(`${s}|${g}`), onProblem: () => {} });
    listener.start();
    return listener;
  };
  /** A browser that lets the mic go at once, and says it's done when the test does. */
  const slowToSettle = (rec: FakeRecognition) => {
    const stop = vi.fn(() => queueMicrotask(() => rec.sound("audioend")));
    rec.stop = stop;
    return stop;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    mic = fakeMic();
    heard = [];
    configureVoice({ now: () => Date.now(), openMic: mic.open });
  });
  afterEach(() => vi.useRealTimers());

  it("starts a new session at a pause after five seconds, and keeps every word in its place", async () => {
    const listener = listen();
    const first = FakeRecognition.latest;
    const stop = slowToSettle(first);
    await vi.advanceTimersByTimeAsync(4000);
    mic.quiet(900); // too soon
    await vi.advanceTimersByTimeAsync(1000);
    mic.quiet(280); // too short
    expect(stop).not.toHaveBeenCalled();
    first.hear("The heat stopped on November 3.", "I texted");
    mic.quiet(320);
    mic.quiet(360);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(FakeRecognition.instances).toHaveLength(1); // two sessions can't have the mic at once
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRecognition.instances).toHaveLength(2);
    const second = FakeRecognition.latest;
    expect([first.track, second.track]).toEqual([undefined, mic.track]);
    first.sound("audioend");
    expect(FakeRecognition.instances).toHaveLength(2); // never two at once: that would write words twice

    second.hear("She said wait."); // before the first has settled its last words
    expect(heard.at(-1)).toBe("The heat stopped on November 3.|I texted She said wait.");
    first.hear("I texted the manager.");
    expect(heard.at(-1)).toBe("The heat stopped on November 3. I texted the manager. She said wait.|");

    slowToSettle(second);
    let answer: string | undefined;
    void listener.stop().then((a) => (answer = a?.text));
    second.endByItself();
    await vi.advanceTimersByTimeAsync(0);
    expect(answer).toBeUndefined(); // the first may still have words to come
    first.endByItself();
    await vi.advanceTimersByTimeAsync(0);
    expect(answer).toBe("The heat stopped on November 3. I texted the manager. She said wait.");
    expect(mic).toMatchObject({ opened: 1, closed: 1 });
  });

  it("takes a shorter pause the longer it waits, and none after ten seconds", async () => {
    listen();
    const stops = [slowToSettle(FakeRecognition.latest)];
    await vi.advanceTimersByTimeAsync(7500);
    mic.quiet(140);
    expect(stops[0]).not.toHaveBeenCalled();
    mic.quiet(160);
    expect(stops[0]).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    FakeRecognition.instances[0]!.endByItself();
    expect(FakeRecognition.instances).toHaveLength(2); // the next one is listening already
    stops.push(slowToSettle(FakeRecognition.latest));
    await vi.advanceTimersByTimeAsync(9900);
    mic.quiet(0);
    expect(stops[1]).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    mic.quiet(0);
    expect(stops[1]).toHaveBeenCalled();
  });

  it("stays with one session when the page's mic gives nothing, or can't be opened", async () => {
    listen();
    const stop = slowToSettle(FakeRecognition.latest);
    await vi.advanceTimersByTimeAsync(30_000);
    mic.quiet(null);
    configureVoice({ openMic: async () => null });
    listen();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stop).not.toHaveBeenCalled();
    expect(FakeRecognition.instances).toHaveLength(2);
  });

  it.each([
    ["exhibit", "three my photo", [], "that's Exhibit 3 my photo"],
    ["exhibit", "to they said wait", ["too they said wait", "2 they said wait"], "that's Exhibit 2 they said wait"],
    ["exhibit number", "for the bill", ["4 the bill"], "that's Exhibit 4 the bill"],
    ["exhibit", "for my rent", ["for my friend"], "that's exhibit for my rent"],
  ])("finds an exhibit's number when the pause came just before it: %s ... %s", async (before, likeliest, others, written) => {
    const listener = listen();
    slowToSettle(FakeRecognition.latest);
    await vi.advanceTimersByTimeAsync(7000);
    FakeRecognition.latest.hear(`that's ${before}`);
    mic.quiet(400);
    await vi.advanceTimersByTimeAsync(0);
    FakeRecognition.latest.hear(likeliest, "", others);
    expect(heard.at(-1)).toBe(`${written}|`);
    expect(listener.heard?.text).toBe(written);
  });

  it("listens on when the session before has a problem, or when the browser won't take the page's mic", async () => {
    const problems: string[] = [];
    const listener = new Listener({ onDevice: false, onText: () => {}, onProblem: (code) => problems.push(code) });
    listener.start();
    const first = FakeRecognition.latest;
    slowToSettle(first);
    await vi.advanceTimersByTimeAsync(7000);
    mic.quiet(400);
    await vi.advanceTimersByTimeAsync(0);
    first.fail("network");
    const lent = FakeRecognition.latest;
    lent.fail("audio-capture");
    expect(mic.closed).toBe(1);
    lent.endByItself();
    const own = FakeRecognition.latest;
    expect([lent.track, own.started, own.track]).toEqual([mic.track, true, undefined]);
    expect(problems).toEqual([]);
    own.fail("audio-capture");
    expect(problems).toEqual(["audio-capture"]);
  });

  it("opens the page's mic only for a long answer that isn't heard on the device, never in the mic check", async () => {
    const short = listen();
    await vi.advanceTimersByTimeAsync(1900);
    FakeRecognition.latest.stop = () => {}; // its last words take a while
    void short.stop();
    listen(true);
    new Listener({ onDevice: false, onText: () => {}, onProblem: () => {}, onSound: () => {} }).start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mic.opened).toBe(0);
  });

  it("closes the page's mic at Stop, when it's let go, and when it opens too late", async () => {
    const stopped = listen();
    slowToSettle(FakeRecognition.latest);
    await vi.advanceTimersByTimeAsync(4000);
    void stopped.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(mic.closed).toBe(1); // at once, not after the last words
    const letGo = listen();
    await vi.advanceTimersByTimeAsync(4000);
    letGo.abort();
    expect(mic.closed).toBe(2);
    listen().abort();
    await vi.advanceTimersByTimeAsync(4000);
    expect(mic.opened).toBe(2);

    let open = () => {};
    configureVoice({ openMic: (onQuiet) => new Promise((done) => (open = () => done(mic.open(onQuiet)))) });
    const late = listen();
    await vi.advanceTimersByTimeAsync(4000);
    late.abort();
    open();
    await vi.advanceTimersByTimeAsync(0);
    expect(mic).toMatchObject({ opened: 3, closed: 3 });
  });

  it("goes back to the browser's own mic when the page's is unplugged", async () => {
    listen();
    slowToSettle(FakeRecognition.latest);
    await vi.advanceTimersByTimeAsync(7000);
    Object.assign(mic.track, { readyState: "ended" });
    mic.quiet(500);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.latest).toMatchObject({ started: true, track: undefined });
  });
});

describe("which browsers get the page's own mic", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ["Chrome on a Mac", "macOS", "Google Chrome", true, 1],
    ["Edge, with its own speech service", "Windows", "Microsoft Edge", true, 0],
    ["Chrome on a phone", "Android", "Google Chrome", true, 0],
    ["a Chrome too old to listen to a track", "macOS", "Google Chrome", false, 0],
    ["a browser that doesn't say what it is", undefined, "", true, 0],
  ])("%s", async (_, platform, brand, recent, opened) => {
    vi.useFakeTimers();
    const getUserMedia = vi.fn(async () => Promise.reject(new Error("no mic here")));
    vi.stubGlobal("navigator", {
      ...(platform && { userAgentData: { platform, brands: [{ brand: "Chromium" }, { brand }] } }),
      permissions: { query: async () => ({ state: "granted" }) },
      mediaDevices: { getUserMedia },
    });
    vi.stubGlobal("webkitSpeechRecognition", recent ? FakeRecognition : class extends FakeRecognition { static override available = undefined as never; });
    vi.resetModules();
    const fresh = await import("./voice");
    new fresh.Listener({ onDevice: false, onText: () => {}, onProblem: () => {} }).start();
    await vi.advanceTimersByTimeAsync(4000);
    expect(getUserMedia).toHaveBeenCalledTimes(opened);
  });
});

describe("listenProblem", () => {
  it("explains each problem plainly and says when the mic is off for good", () => {
    expect(listenProblem("not-allowed")).toEqual({
      message: "Your browser didn't allow the microphone. You can type your answer instead.",
      blocksMic: true,
    });
    expect(listenProblem("network")?.blocksMic).toBe(false);
    expect(listenProblem("no-speech")).toBeNull();
  });
});

describe("onDeviceStatus", () => {
  it("asks the browser about the en-CA pack on the device", async () => {
    FakeRecognition.availability = "available";
    expect(await onDeviceStatus()).toBe("available");
  });

  it("says unsupported when the browser has no such check", async () => {
    configureVoice({ Recognition: null });
    expect(await onDeviceStatus()).toBe("unsupported");
  });
});
