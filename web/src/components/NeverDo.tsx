/** The three rules, as "What Pro Se will never do", each on a card with its drawing (How it works). */
import { Link } from "react-router";

/** The list; the caller's section heading names it. */
export function NeverDo() {
  return (
    <ul className="rules guide-never">
      <li>
        <img src="/art/spots/help.svg" alt="" width={64} height={54} loading="lazy" decoding="async" />
        <p>
          <strong>Give legal advice.</strong> It won't tell you what evidence to use, what to argue, or whether you will win. If you ask, it
          points you to <Link to="/free-legal-help">free legal help</Link>.
        </p>
      </li>
      <li>
        <img src="/art/spots/ruler.svg" alt="" width={64} height={54} loading="lazy" decoding="async" />
        <p>
          <strong>Judge your case.</strong> It looks at how clearly you spoke, not how strong your case is.
        </p>
      </li>
      <li>
        <img src="/art/spots/private.svg" alt="" width={64} height={54} loading="lazy" decoding="async" />
        <p>
          <strong>Share your files.</strong> Your files are private to you and deleted after 30 days. See <Link to="/privacy">Privacy</Link>.
        </p>
      </li>
    </ul>
  );
}
