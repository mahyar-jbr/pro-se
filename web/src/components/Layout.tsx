/** The frame around every screen: skip link, the app bar, the screen, and the footer. */
import { Link, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { PRODUCT_NAME } from "../copy";
import { Button, ButtonLink } from "./Button";
import { AppBar, Footer } from "./frame";

/** Sign in, or My cases and Sign out: the account links at the right of an app bar. */
export function AccountLinks() {
  const auth = useAuth();
  const navigate = useNavigate();
  const onSignIn = useLocation().pathname === "/sign-in";
  if (auth.status === "signed-in") {
    return (
      <nav className="shell__account" aria-label="Your account">
        <ButtonLink variant="quiet" to="/cases">
          My cases
        </ButtonLink>
        <Button
          variant="quiet"
          onClick={() => {
            // Leave first, so a page that needs sign-in doesn't redirect to the sign-in form.
            navigate("/", { replace: true });
            void auth.signOut();
          }}
        >
          Sign out
        </Button>
      </nav>
    );
  }
  if (auth.status === "signed-out" && !onSignIn) {
    return (
      <nav className="shell__account" aria-label="Your account">
        <ButtonLink variant="quiet" to="/sign-in">
          Sign in
        </ButtonLink>
      </nav>
    );
  }
  return null;
}

/** The brand at the left of an app bar, linking home. */
export function Brand() {
  return (
    <Link className="sb-appbar__brand" to="/">
      {PRODUCT_NAME}
    </Link>
  );
}

/**
 * The frame around every screen. With `cover`, the screen draws its own top (a cover
 * with its app bar, or a form's app bar) and the page runs edge to edge. A round has no
 * footer, so its answer dock rests at the foot of the screen.
 */
export function Layout(props: { cover?: boolean }) {
  // The footer belongs to the binder's pages, not the hearing: a round runs to the foot of the screen
  const inRound = useMatch("/cases/:id/rehearse") !== null;
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      {!props.cover && <AppBar brand={<Brand />} actions={<AccountLinks />} />}
      <main className={props.cover ? "shell__main shell__main--flush" : "shell__main"} id="main" tabIndex={-1}>
        <Outlet />
      </main>
      {!inRound && <Footer />}
    </div>
  );
}
