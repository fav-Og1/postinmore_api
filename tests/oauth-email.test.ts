import { describe, expect, it } from "vitest";
import { normalizeOAuthEmail } from "../src/modules/identity/oauth-email.js";

describe("OAuth email handling", () => {
  it("normalizes and trusts a Google email only when the provider verifies it", () => {
    expect(normalizeOAuthEmail(" Person@Example.com ", true)).toEqual({
      email: "person@example.com",
      verified: true,
    });
    expect(normalizeOAuthEmail("person@example.com", false)).toEqual({
      email: "person@example.com",
      verified: false,
    });
  });

  it("keeps an OAuth account email-less when the provider supplies no email", () => {
    expect(normalizeOAuthEmail(undefined, false)).toEqual({ email: null, verified: false });
  });
});
