/**
 * Where View goes for one of a person's own files, in the new tab. The file's signed link lasts
 * five minutes, so this asks for the case again and opens the file with the fresh link that comes
 * with it, in this tab. The exhibit's card is for a browser that saves the file instead of showing
 * it, as some phones do with a PDF. A tab with no sign-in, as when View is opened from its menu,
 * goes to Sign in first and comes back (App.tsx).
 */
import { useEffect } from "react";
import { useParams } from "react-router";
import { MESSAGES } from "../api/client";
import { useCase } from "../api/useCase";
import { Button } from "../components/Button";
import { ExhibitItem, ExhibitList, ViewExhibit, exhibitLook } from "../components/casebits";
import { AppBar, Masthead } from "../components/frame";
import { usePageTitle } from "../components/newPage";
import { Loading, Notice } from "../components/notices";
import { mediumDay } from "../lib/dates";
import { openHere } from "../lib/nav";
import { NotFound } from "./NotFound";

export function OpenExhibit() {
  const { id = "", number = "" } = useParams();
  const { state, reload } = useCase(id);
  const exhibit = state.status === "ready" ? state.data.exhibits.find((x) => String(x.number) === number) : undefined;
  const link = exhibit?.fileUrl;
  useEffect(() => {
    if (link) openHere(link);
  }, [link]);

  // View opened this tab with a copy of the sign-in, and closing the tab is how people sign out on
  // a shared computer (auth/authClient.ts). So the copy goes as the file takes this page's place.
  useEffect(() => {
    if (!window.opener) return;
    const forget = () => sessionStorage.clear();
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  if (state.status === "ready" && !exhibit) return <NotFound />;
  const problem = state.status === "error" ? state.message : exhibit && !link ? MESSAGES.server : null;
  return (
    <div className="open-exhibit">
      <OpenExhibitTitle number={number} />
      <Masthead bar={<AppBar back={{ label: "Back to your case", to: `/cases/${id}/evidence` }} />}>
        <h1 className="sb-masthead__title">{`Exhibit ${number}`}</h1>
      </Masthead>
      <div className="page">
        {problem ? (
          <Notice
            kind="error"
            actions={
              <Button variant="secondary" onClick={reload}>
                Try again
              </Button>
            }
          >
            <p>{problem}</p>
          </Notice>
        ) : exhibit ? (
          <ExhibitList label={`Exhibit ${number}`}>
            <ExhibitItem
              number={exhibit.number}
              {...exhibitLook(exhibit)}
              title={exhibit.title}
              meta={exhibit.date ? mediumDay(exhibit.date) : undefined}
              status={{ tone: "done", text: "Read" }}
              view={<ViewExhibit caseId={id} exhibit={exhibit} />}
            />
          </ExhibitList>
        ) : (
          <Loading>Loading your case</Loading>
        )}
      </div>
    </div>
  );
}

/** The tab says which exhibit, never the file's own name. Apart from the page, so the not-found page names itself. */
function OpenExhibitTitle(props: { number: string }) {
  usePageTitle(`Exhibit ${props.number}`);
  return null;
}
