/**
 * A new case: the binder open on two pages. The case's few facts on the left; on the right the
 * consent, asked every time before any file, with Create my case under it, so nobody uploads
 * without reading it first.
 */
import { useRef, useState, type SubmitEvent } from "react";
import { useNavigate } from "react-router";
import { ChevronDown, CircleCheck, Clock, Cloud, Cpu, EyeOff, Lock, Shield, Volume2 } from "lucide-react";
import type { CaseDetails, CaseType } from "../../../api/contract";
import { ApiRequestError, MESSAGES, api } from "../api/client";
import { Button } from "../components/Button";
import { FreshBinder } from "../components/casebits";
import { Checkbox, Choice, TextField } from "../components/fields";
import { AppBar, Masthead } from "../components/frame";
import { Notice } from "../components/notices";
import { CONSENT_CHECKBOX, CONSENT_INTRO, CONSENT_POINTS } from "../copy";
import { isDay, todayInToronto } from "../lib/dates";
import { markMove } from "../lib/nav";
import { usePageTitle } from "../components/newPage";
import { useWide } from "../components/useWide";

/** The two kinds of hearing New case offers. */
const KINDS: readonly { value: CaseType; label: string }[] = [
  { value: "LTB_T6", label: "Landlord and Tenant Board: repairs and maintenance (Form T6)" },
  { value: "SMALL_CLAIMS", label: "Small Claims Court: you sued someone (you're the plaintiff)" },
];

/** Each kind's own words, and the details its first lines read out, in the order they come. */
const FORMS: Record<
  CaseType,
  { titleHint: string; dateLabel: string; detailsToggle: string; detailsHint: string; fields: { key: keyof CaseDetails; label: string }[] }
> = {
  LTB_T6: {
    titleHint: 'Just for you, like "No heat in winter".',
    dateLabel: "Hearing date, if you know it",
    detailsToggle: "Details for the roll call (optional)",
    detailsHint: "The practice adjudicator reads these out at the start, like a real hearing.",
    // The roll call: who you are, where, who the landlord is, then the file
    fields: [
      { key: "tenantName", label: "Tenant name" },
      { key: "unitAddress", label: "Rental unit address" },
      { key: "landlordName", label: "Landlord or company name" },
      { key: "fileNumber", label: "LTB file number" },
    ],
  },
  SMALL_CLAIMS: {
    titleHint: 'Just for you, like "Unpaid invoice".',
    dateLabel: "Trial date, if you know it",
    detailsToggle: "Details for when your case is called (optional)",
    detailsHint: "The practice deputy judge reads these out at the start, like a real trial.",
    // As on the claim (docs/small-claims.md): who sued, who was sued, then the claim's number
    fields: [
      { key: "plaintiffName", label: "Your name, as on your claim" },
      { key: "defendantName", label: "Who you sued, as on your claim" },
      { key: "fileNumber", label: "Claim number" },
    ],
  },
};

/**
 * Each promise's own small icon, by what it promises, so points can be added or reordered in
 * CONSENT_POINTS without a layout change. A promise not known here gets a plain check.
 */
export function pointIcon(point: string) {
  if (/\b(Claude|Anthropic)\b/i.test(point)) return Cpu; // where the AI runs, and that it isn't kept
  if (/\bPolly\b/.test(point)) return Volume2; // the voices that read the hearing's lines aloud
  if (/private to your account/i.test(point)) return Lock;
  if (/\bstored\b/i.test(point)) return Cloud;
  if (/\bhidden\b/i.test(point)) return EyeOff;
  if (/\bdeleted\b/i.test(point)) return Clock;
  if (/legal advice|predicts/i.test(point)) return Shield;
  return CircleCheck;
}

export function NewCase() {
  usePageTitle("Start your case");
  const navigate = useNavigate();
  const titleRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<CaseType>("LTB_T6");
  const form = FORMS[kind];
  const [title, setTitle] = useState("");
  const [hearingDate, setHearingDate] = useState("");
  const [details, setDetails] = useState<CaseDetails>({});
  const [showDetails, setShowDetails] = useState(false);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<{ title?: string; hearingDate?: string; consent?: string }>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const wide = useWide();
  // The fresh binder labels itself as you type: the title, and the date once it's a real day
  const binder = (
    <FreshBinder title={title} hearingDate={isDay(hearingDate) ? hearingDate : undefined} today={todayInToronto()} stand={wide} caseType={kind} />
  );

  async function create(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const found: typeof errors = {};
    if (!title.trim()) found.title = "Give your case a short title.";
    if (hearingDate && !isDay(hearingDate)) found.hearingDate = "Pick a real date, or leave it empty.";
    if (!consent) found.consent = 'Tick "I understand" to go on.';
    setErrors(found);
    if (found.title) titleRef.current?.focus();
    else if (found.consent && !found.hearingDate) consentRef.current?.focus();
    if (Object.keys(found).length > 0) return;

    // Only this kind's details go, so a name typed before switching kinds stays behind
    const filled = Object.fromEntries(
      form.fields.map((f) => [f.key, details[f.key]?.trim()]).filter(([, v]) => v),
    ) as CaseDetails;
    setSaving(true);
    setProblem(null);
    try {
      const created = await api("POST /cases", {
        body: {
          type: kind,
          title: title.trim(),
          ...(hearingDate ? { hearingDate } : {}),
          ...(Object.keys(filled).length > 0 ? { details: filled } : {}),
          consent: true,
        },
      });
      markMove("forward");
      navigate(`/cases/${created.id}`, { viewTransition: true });
    } catch (err) {
      setProblem(err instanceof ApiRequestError ? err.message : MESSAGES.server);
      setSaving(false);
    }
  }

  return (
    <div className="new-case binder-screen">
      <Masthead bar={<AppBar back={{ label: "Back to my cases", to: "/cases" }} />}>
        <h1 className="sb-masthead__title">Start your case</h1>
      </Masthead>
      {/* On a phone the binder lies under the cover; on a laptop it stands on the right page */}
      {!wide && <div className="new-case__top">{binder}</div>}

      <form className="page binder-spread" onSubmit={create} noValidate>
        <div className="binder-spread__page binder-spread__page--left">
          {/* In its shaded box, so the question sits inside it rather than on its edge */}
          <div className="new-case__box new-case__kind">
            <Choice legend="What kind of hearing?" options={KINDS} value={kind} onChange={setKind} />
          </div>

          <TextField
            ref={titleRef}
            label="Short title"
            hint={form.titleHint}
            maxLength={80}
            autoComplete="off"
            enterKeyHint="next"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setErrors(({ title: _t, ...rest }) => rest);
            }}
            error={errors.title}
          />

          <TextField
            label={form.dateLabel}
            type="date"
            value={hearingDate}
            onChange={(e) => {
              setHearingDate(e.target.value);
              if (!e.target.value || isDay(e.target.value)) setErrors(({ hearingDate: _d, ...rest }) => rest);
            }}
            error={errors.hearingDate}
          />

          <div className="new-case__box new-case__details">
            <Button
              variant="quiet"
              className="sb-btn--inline new-case__details-toggle"
              iconAfter={<ChevronDown className={showDetails ? "sb-icon new-case__chevron--open" : "sb-icon"} />}
              aria-expanded={showDetails}
              aria-controls="new-case-details"
              onClick={() => setShowDetails((v) => !v)}
            >
              {form.detailsToggle}
            </Button>
            <div id="new-case-details" hidden={!showDetails} className="new-case__details-body">
              <p className="sb-field__hint">{form.detailsHint}</p>
              {form.fields.map((f) => (
                <TextField
                  key={f.key}
                  label={f.label}
                  maxLength={120}
                  value={details[f.key] ?? ""}
                  onChange={(e) => setDetails({ ...details, [f.key]: e.target.value })}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="binder-spread__page binder-spread__page--right">
          {wide && binder}
          <section className="new-case__consent" aria-labelledby="new-case-consent">
            <h2 id="new-case-consent" className="new-case__consent-title">
              {CONSENT_INTRO}
            </h2>
            <ul className="new-case__points">
              {CONSENT_POINTS.map((point) => {
                const Icon = pointIcon(point);
                return (
                  <li key={point}>
                    <Icon className="sb-icon" />
                    <span>{point}</span>
                  </li>
                );
              })}
            </ul>
            <Checkbox
              id="consent"
              ref={consentRef}
              label={CONSENT_CHECKBOX}
              checked={consent}
              onChange={(e) => {
                setConsent(e.target.checked);
                if (e.target.checked) setErrors(({ consent: _c, ...rest }) => rest);
              }}
              error={errors.consent}
            />
            {problem && (
              <Notice kind="error" title="Your case wasn't created">
                <p>{problem}</p>
              </Notice>
            )}
            <Button type="submit" size="lg" full loading={saving}>
              {saving ? "Creating your case…" : "Create my case"}
            </Button>
          </section>
        </div>

        <span className="sb-rings binder-spread__rings" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </form>
    </div>
  );
}
