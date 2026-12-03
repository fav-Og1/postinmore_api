export interface OAuthEmail {
  email: string | null;
  verified: boolean;
}

export function normalizeOAuthEmail(email: string | undefined, providerVerified: boolean): OAuthEmail {
  const normalizedEmail = email?.trim().toLowerCase() || null;
  return {
    email: normalizedEmail,
    verified: normalizedEmail !== null && providerVerified,
  };
}
