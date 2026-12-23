/** Tests for the voice module, with fake speech engines. */
import { FakeRecognition, fakeRecognitionCtor, fakeSynth } from "./fakes";
import { Listener, configureVoice, listenProblem, onDeviceStatus, pickVoices, speak, stopSpeaking } from "./voice";

const voice = (name: string, lang: string, localService = true) => ({ name, lang, localService }) as SpeechSynthesisVoice;

let now = 0;
beforeEach(() => {
  FakeRecognition.reset();
  now = 1000;
  configureVoice({ Recognition: fakeRecognitionCtor, now: () => now });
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
