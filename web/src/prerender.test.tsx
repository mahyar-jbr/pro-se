/** Tests for the landing page HTML that goes into the built index.html. */
import { configureApi } from "./api/client";
import { renderLanding } from "./prerender";

it("has what a reader without JavaScript needs", () => {
  const html = renderLanding();
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'");
  expect(html).toMatch(/<h1[^>]*>Rehearse your hearing out loud\.<\/h1>/);
  expect(text).toContain("A practice Landlord and Tenant Board hearing or Small Claims Court trial, built from your own evidence.");
  expect(text).toContain("For people in Ontario, Canada, who are going to a hearing without a lawyer.");
  expect(text).toContain("The lines we hold");
  for (const line of ["Practice, never advice", "Clarity, not case strength", "Private by default"]) expect(text).toContain(line);
  expect(html).toContain('href="/sample"');
  expect(html).toContain('href="/how-it-works"');
});

it("fetches nothing and shows no sign-in state while it renders", () => {
  const fetch = vi.fn();
  configureApi({ fetch });
  const html = renderLanding();
  expect(fetch).not.toHaveBeenCalled();
  expect(html).not.toContain("Sign out");
});

it("has only the Day pictures where the build doesn't allow Night, and lets a dark device pick the night ones where it does", () => {
  const nightSource = /<source[^>]*media="\(prefers-color-scheme: dark\)/;
  const nightFile = /\/art\/scenes\/[a-z-]+-night-/;
  const off = renderLanding();
  expect(off).not.toMatch(nightSource);
  expect(off).not.toMatch(nightFile);
  expect(off).toContain("/art/scenes/hero-phone-720.webp");
  vi.stubEnv("VITE_NIGHT_THEME", "1");
  try {
    const on = renderLanding();
    expect(on).toMatch(nightSource);
    expect(on).toContain("/art/scenes/hero-night-phone-720.webp");
    // The Day pictures are still there for a light device
    expect(on).toContain("/art/scenes/hero-phone-720.webp");
  } finally {
    vi.unstubAllEnvs();
  }
});
