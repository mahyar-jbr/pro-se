/**
 * The landing page: the hearing room from your seat in morning light, with the one headline and
 * the two ways in; how it works, with a practice round's two turns as its proof (on a laptop the
 * card rises onto the room's foot) and four steps; the lines we hold; a second cover with the
 * founding line and the people it's for; and where to find free legal help.
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { ButtonLink } from "../components/Button";
import { AppBar, Masthead } from "../components/frame";
import { AccountLinks, Brand } from "../components/Layout";
import { Notice } from "../components/notices";
import { Turn as TurnEntry } from "../components/round";
import { usePageTitle } from "../components/newPage";
import { Plate } from "../components/Plate";
import { PRODUCT_NAME, WHO_FOR } from "../copy";
import { nightPlate, useTheme } from "../lib/theme";

/** The free services named on the landing page, at the addresses we've checked. */
const HELP_LINKS = [
  { label: "Tenant Duty Counsel on your hearing day", href: "https://tribunalsontario.ca/en/supports-and-services/getting-legal-help/" },
  { label: "Find your community legal clinic", href: "https://www.legalaid.on.ca/legal-clinics/" },
  { label: "Steps to Justice", href: "https://stepstojustice.ca/legal-topic/housing-law/" },
  { label: "Free legal advice by phone, for Small Claims", href: "https://www.probonoontario.org/" },
];

/** How it works: four steps, each a binder divider with its own drawing. No score number: it would read as a grade. */
const STEPS = [
  {
    art: "notice",
    title: "Pick your hearing",
    text: "An LTB hearing about repairs (Form T6), or a Small Claims Court trial where you're the one who sued.",
  },
  { art: "evidence", title: "Add your evidence", text: "Photos, screenshots of texts, emails and PDFs, up to 10. They're read into a timeline you check and fix." },
  { art: "rehearse", title: "Rehearse out loud", text: "One question at a time, in the real order. Speak, or type if you'd rather. Pause whenever you need to." },
  {
    art: "clarity",
    title: "See how clearly you spoke",
    text: "Your Clarity score checks dates, exhibits, answers and time. Then take your hearing pack into the real thing.",
  },
];

/** The three lines, each with its drawing. */
const LINES = [
  {
    art: "help",
    title: "Practice, never advice",
    text: "Nobody in your practice tells you what to argue or how it will go. Ask, and you get free legal help instead.",
  },
  { art: "ruler", title: "Clarity, not case strength", text: "Your score is about how clearly you spoke. It never judges your case." },
  { art: "private", title: "Private by default", text: "Your files are yours alone, and deleted after 30 days or the moment you tap Delete my case." },
];

/** People practising, and you among them in blue. Decorative. */
const CROWD = ["person-4", "person-1", "person-3", "you", "person-2", "person-5", "person-6"];

const reducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The lit room: wide for a tablet or laptop (1x and 2x), square for a phone, each with its five-second loop. */
const ROOM = {
  wide: { still: "/art/scenes/hero-1280.webp", still2x: "/art/scenes/hero-2560.webp", webm: "/art/scenes/hero-1280.webm", mp4: "/art/scenes/hero-1280.mp4" },
  square: { still: "/art/scenes/hero-phone-720.webp", webm: "/art/scenes/hero-phone-720.webm", mp4: "/art/scenes/hero-phone-720.mp4" },
};

/**
 * The hearing room from your seat, in morning light, behind the cover's words. The still comes
 * first. Once the page has loaded, the room's loop plays while it's on screen and pauses when it
 * leaves; it never loads with reduced motion or Save-Data on. Decorative: the words say it all.
 */
function HeroRoom() {
  const wide = useRef<HTMLVideoElement>(null);
  const square = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState<"wide" | "square" | null>(null);
  // The loops load only after the app starts, so they can follow the theme on show (SB-73)
  const night = useTheme().theme === "dark";
  const scene = (path: string) => (night ? nightPlate(path) : path);

  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData || typeof IntersectionObserver === "undefined" || typeof window.matchMedia !== "function") return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const videos = [wide.current, square.current].filter((v): v is HTMLVideoElement => v !== null);
    let watch: IntersectionObserver | null = null;
    const start = () => {
      if (watch || motion.matches) return;
      watch = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const video = entry.target as HTMLVideoElement;
            if (entry.isIntersecting) video.play().catch(() => {});
            else video.pause();
          }
        },
        { threshold: 0.2 },
      );
      for (const video of videos) watch.observe(video);
    };
    const stop = () => {
      watch?.disconnect();
      watch = null;
      for (const video of videos) video.pause();
      setPlaying(null);
    };
    const onMotion = () => (motion.matches ? stop() : start());
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    motion.addEventListener("change", onMotion);
    return () => {
      window.removeEventListener("load", start);
      motion.removeEventListener("change", onMotion);
      stop();
    };
  }, [night]);

  const loop = (shape: "wide" | "square", ref: typeof wide) => (
    <video
      // At night the lamplit loop: a new video when the theme changes, so it loads the right one.
      // The shape is in the key too, so the wide and square loops never share one.
      key={`${shape}-${night ? "night" : "day"}`}
      ref={ref}
      className={`landing-hero__loop landing-hero__loop--${shape}${playing === shape ? " is-playing" : ""}`}
      muted
      loop
      playsInline
      preload="none"
      disablePictureInPicture
      tabIndex={-1}
      onPlaying={() => setPlaying(shape)}
    >
      <source src={scene(ROOM[shape].webm)} type="video/webm" />
      <source src={scene(ROOM[shape].mp4)} type="video/mp4" />
    </video>
  );

  return (
    <div className="landing-hero__room" aria-hidden="true">
      <Plate
        sources={[{ media: "(min-width: 600px)", srcSet: `${ROOM.wide.still} 1280w, ${ROOM.wide.still2x} 2560w`, sizes: "(min-width: 960px) 62vw, 100vw", width: 1280, height: 720 }]}
        className="landing-hero__still"
        src={ROOM.square.still}
        width={720}
        height={720}
        fetchPriority="high"
      />
      {loop("wide", wide)}
      {loop("square", square)}
    </div>
  );
}

/**
 * The proof of How it works' line: a practice round's two turns, with the date you said
 * highlighted and the exhibit you named on its sticker. The first time the card is seen, the
 * highlight swipes in and the sticker presses on, as in a round. With reduced motion, or before
 * the app starts, they're simply there.
 */
function Proof() {
  const card = useRef<HTMLElement>(null);
  const [stage, setStage] = useState<"still" | "waiting" | "seen">(() =>
    typeof IntersectionObserver !== "undefined" && !reducedMotion() ? "waiting" : "still",
  );

  useEffect(() => {
    const el = card.current;
    if (stage !== "waiting" || !el) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        watch.disconnect();
        setStage("seen");
      },
      { threshold: 0.6 },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [stage]);

  return (
    <figure ref={card} className={`landing-proof landing-proof--${stage}`} aria-label="What a practice round looks like">
      <div className="sb-transcript">
        <TurnEntry speaker="adjudicator" seconds={41} text="When did you first tell the landlord about the problem, and how?" />
        <TurnEntry speaker="user" seconds={47} text="I texted the property manager on November 3. That text is Exhibit 1." />
      </div>
    </figure>
  );
}

/** A drawing from the binder: decorative, since the words beside it say the same. */
function Spot(props: { art: string; className: string }) {
  return <img className={props.className} src={`/art/spots/${props.art}.svg`} alt="" width={240} height={160} loading="lazy" decoding="async" />;
}

export function Landing() {
  usePageTitle(null); // the landing keeps the site's own title
  // The backend sleeps when nobody uses it. Wake it now, so the first real call is quick.
  useEffect(() => {
    const controller = new AbortController();
    api("GET /health", { signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, []);

  return (
    <div className="landing">
      <Masthead className="landing-hero" backdrop={<HeroRoom />} bar={<AppBar brand={<Brand />} actions={<AccountLinks />} />}>
        <div className="hero">
          <h1 className="hero__title">Rehearse your hearing out loud.</h1>
          <p className="hero__lead">
            A practice Landlord and Tenant Board hearing or Small Claims Court trial, built from your own evidence. An AI adjudicator or
            deputy judge asks the questions, the other side answers back, and you speak, in the same order as the real thing.
          </p>
          <p className="hero__who">{WHO_FOR}</p>
          <div className="hero__ctas">
            <ButtonLink size="lg" full to="/sample" viewTransition>
              Try the sample case
            </ButtonLink>
            <ButtonLink variant="secondary" size="lg" full to="/cases" viewTransition>
              Start my own
            </ButtonLink>
          </div>
          <p className="hero__fine">The sample case is made up and needs no account.</p>
        </div>
      </Masthead>

      <div className="page page--under">
        <section className="page-section landing-how" aria-labelledby="how">
          <div className="landing-how__head">
            <h2 id="how">How it works</h2>
            <p className="landing-how__lead">
              Say a date and it gets highlighted. Name an exhibit and it gets a sticker. They are two of the four things your Clarity score
              counts.
            </p>
          </div>
          <Proof />
          <ol className="landing-steps">
            {STEPS.map((step, i) => (
              <li key={step.art} className="landing-step">
                <span className="landing-step__tab" aria-hidden="true">
                  {i + 1}
                </span>
                <Spot art={step.art} className="landing-step__art" />
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="page-section" aria-labelledby="lines">
          <h2 id="lines">The lines we hold</h2>
          <div className="landing-lines">
            {LINES.map((line) => (
              <div key={line.art} className="landing-line">
                <Spot art={line.art} className="landing-line__art" />
                <h3>{line.title}</h3>
                <p>{line.text}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <Masthead>
        <div className="ring">
          {/* Ready by the door: the pack on the kitchen table. Decorative: the words beside it say it */}
          <Plate
            className="ring__pack"
            src="/art/scenes/pack-800.webp"
            srcSet="/art/scenes/pack-800.webp 800w, /art/scenes/pack-1600.webp 1600w"
            sizes="(min-width: 960px) 40vw, 100vw"
            width={1600}
            height={1080}
            loading="lazy"
            decoding="async"
          />
          <div className="ring__words">
            <div className="crowd" aria-hidden="true">
              {CROWD.map((face) => (
                <img
                  key={face}
                  className={face === "you" ? "crowd__face crowd__face--you" : "crowd__face"}
                  src={`/art/people/${face}.svg`}
                  alt=""
                  width={72}
                  height={72}
                  loading="lazy"
                  decoding="async"
                />
              ))}
            </div>
            <p className="ring__line">
              Lawyers practise before a hearing.{" "}
              <span>People who go alone deserve the same.</span>
            </p>
            <ButtonLink size="lg" full to="/sample" viewTransition>
              Try the sample case
            </ButtonLink>
          </div>
        </div>
      </Masthead>

      <div className="page">
        <Notice kind="help" title="Need advice about your case?" links={HELP_LINKS}>
          <p>{PRODUCT_NAME} is practice. For advice, these services are free.</p>
        </Notice>
      </div>
    </div>
  );
}
