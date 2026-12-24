/** The app's routes: which screen shows at which address, and which ones need sign-in. */
import { Route, Routes } from "react-router";
import { useAwakeBackend } from "./api/useAwakeBackend";
import { RequireAuth } from "./auth/AuthContext";
import { RESET_PATH } from "./auth/authClient";
import { Layout } from "./components/Layout";
import { useNewPage } from "./components/newPage";
import { BeforeStart } from "./screens/BeforeStart";
import { CaseScreen } from "./screens/CaseScreen";
import { ForgotPassword } from "./screens/ForgotPassword";
import { Landing } from "./screens/Landing";
import { MicCheckScreen } from "./screens/MicCheckScreen";
import { MyCases } from "./screens/MyCases";
import { NewCase } from "./screens/NewCase";
import { NotFound } from "./screens/NotFound";
import { OpenExhibit } from "./screens/OpenExhibit";
import { OpenSample } from "./screens/OpenSample";
import { Pack } from "./screens/Pack";
import { Rehearsal } from "./screens/Rehearsal";
import { ResetPassword } from "./screens/ResetPassword";
import { ScoreScreen } from "./screens/ScoreScreen";
import { SignIn } from "./screens/SignIn";
import { FreeLegalHelp } from "./screens/info/FreeLegalHelp";
import { HowItWorks } from "./screens/info/HowItWorks";
import { Privacy } from "./screens/info/Privacy";

export function App() {
  useNewPage();
  useAwakeBackend();
  return (
    <Routes>
      <Route element={<Layout cover />}>
        <Route index element={<Landing />} />
        <Route
          path="cases"
          element={
            <RequireAuth>
              <MyCases />
            </RequireAuth>
          }
        />
        <Route
          path="cases/new"
          element={
            <RequireAuth>
              <NewCase />
            </RequireAuth>
          }
        />
        <Route path="cases/:id" element={<CaseScreen />} />
        <Route path="cases/:id/evidence" element={<CaseScreen tab="evidence" />} />
        <Route path="cases/:id/timeline" element={<CaseScreen tab="timeline" />} />
        <Route path="cases/:id/practice" element={<CaseScreen tab="practice" />} />
        <Route
          path="cases/:id/exhibits/:number"
          element={
            <RequireAuth>
              <OpenExhibit />
            </RequireAuth>
          }
        />
        <Route path="cases/:id/before" element={<BeforeStart />} />
        <Route path="cases/:id/mic" element={<MicCheckScreen />} />
        <Route path="cases/:id/rehearse" element={<Rehearsal />} />
        <Route path="cases/:id/rounds/:roundId" element={<ScoreScreen />} />
        <Route path="cases/:id/pack" element={<Pack />} />
        <Route path="sign-in" element={<SignIn />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path={RESET_PATH.slice(1)} element={<ResetPassword />} />
        <Route path="how-it-works" element={<HowItWorks />} />
        <Route path="free-legal-help" element={<FreeLegalHelp />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route element={<Layout />}>
        <Route path="sample" element={<OpenSample />} />
      </Route>
    </Routes>
  );
}
