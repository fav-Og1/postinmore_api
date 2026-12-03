import { describe, expect, it } from "vitest";
import { getOAuthRedirectUri } from "../src/config/oauth-redirect.js";

describe("OAuth callback URL defaults", () => {
  it("uses the API origin and the provider callback path", () => {
    expect(getOAuthRedirectUri("https://api.example.com", "google"))
      .toBe("https://api.example.com/v1/auth/oauth/google/callback");
  });

  it("replaces API base paths and removes query strings", () => {
    expect(getOAuthRedirectUri("https://api.example.com/proxy?key=value", "facebook"))
      .toBe("https://api.example.com/v1/auth/oauth/facebook/callback");
  });
});
