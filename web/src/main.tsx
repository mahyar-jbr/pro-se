/** Starts the app: loads the fonts and styles, picks the real API or the mock, and renders it under the data router. */
// Self-hosted, so no font service sees who visits. Licenses: public/licenses/.
import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/atkinson-hyperlegible-mono";
import "@fontsource-variable/source-serif-4/opsz.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/marks.css";
import "./styles/layout.css";
import "./styles/case.css";
import "./styles/rehearsal.css";
import "./styles/info.css";
import "./styles/clarity.css";
import "./styles/pack.css";
import "./styles/large-text.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router";
import { configureApi } from "./api/client";
import { App } from "./App";
import { AuthProvider } from "./auth/AuthContext";
import { createAuthClient, type AuthClient } from "./auth/authClient";
import { startTheme } from "./lib/theme";

async function start() {
  startTheme(); // Day or night: nothing changes unless the build allows Night (SB-73)
  const env = import.meta.env;
  const useMock = env.VITE_MOCK_API === "1" || (env.DEV && !env.VITE_API_BASE_URL);
  let auth: AuthClient | null = null;

  if (useMock) {
    const { createMockFetch } = await import("./api/mock");
    const mock = createMockFetch();
    configureApi({ baseUrl: "/api", fetch: mock, upload: mock.upload });
    // Dev only: lets us check what a photo looks like after the browser prepares it.
    Object.assign(window, { __mockUploads: mock.uploads });
    const { createMockAuth } = await import("./auth/mockAuth");
    auth = createMockAuth();
  } else if (env.VITE_API_BASE_URL) {
    configureApi({ baseUrl: env.VITE_API_BASE_URL.replace(/\/+$/, "") });
    // Dev only: against the local scripted API, sign in on this device and send its fixture user token.
    if (env.DEV && env.VITE_FIXTURE_USER_TOKEN) {
      const { createMockAuth } = await import("./auth/mockAuth");
      auth = createMockAuth(env.VITE_FIXTURE_USER_TOKEN);
    }
  } else {
    console.error("VITE_API_BASE_URL isn't set, so the app can't reach the API.");
  }
  // Sign-in through Gen 3's own client, with the backend's address and publishable key from the build (vite.config.ts).
  auth ??= createAuthClient(env.AMPLIFY_BACKEND_URL, env.AMPLIFY_BACKEND_PUBLISHABLE_KEY);

  // A data router, so a round can ask before the browser's back leaves it. The screens' own routes live in App.
  const router = createBrowserRouter([{ path: "*", element: <App /> }]);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AuthProvider client={auth}>
        <RouterProvider router={router} />
      </AuthProvider>
    </StrictMode>,
  );
}

void start();
