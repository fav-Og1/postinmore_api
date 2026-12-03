import "dotenv/config";
import { z } from "zod";
import { getOAuthRedirectUri } from "./oauth-redirect.js";

const DEFAULT_API_BASE_URL = "https://footer-task-relight.ngrok-free.dev";
const configuredApiBaseUrl = z.string().url().safeParse(process.env.API_BASE_URL || DEFAULT_API_BASE_URL);
const oauthCallbackBaseUrl = configuredApiBaseUrl.success
  ? configuredApiBaseUrl.data
  : DEFAULT_API_BASE_URL;
const paystackBaseUrl = configuredApiBaseUrl.success
  ? configuredApiBaseUrl.data.replace(/\/$/, "")
  : DEFAULT_API_BASE_URL;

const nodeEnv = process.env.NODE_ENV === "production"
  ? "production"
  : process.env.NODE_ENV === "test"
    ? "test"
    : "development";

const developmentSecret = (name: string, fallback: string) =>
  nodeEnv === "production" ? process.env[name] || "" : process.env[name] || fallback;

const normalizedEnv = {
  ...process.env,
  API_BASE_URL: process.env.API_BASE_URL || DEFAULT_API_BASE_URL,
  REDIS_URL:
    process.env.REDIS_URL ||
    process.env.REDIS_URI ||
    (nodeEnv === "production" ? "" : "redis://127.0.0.1:6379"),
  JWT_ACCESS_SECRET:
    process.env.JWT_ACCESS_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.JWT_PRIVATE_KEY ||
    developmentSecret("JWT_ACCESS_SECRET", "development-access-secret-change-me-32"),
  JWT_REFRESH_SECRET:
    process.env.JWT_REFRESH_SECRET ||
    process.env.JWT_REFRESH_PRIVATE_KEY ||
    developmentSecret("JWT_REFRESH_SECRET", "development-refresh-secret-change-me-32"),
  OTP_HASHING_SECRET:
    process.env.OTP_HASHING_SECRET ||
    process.env.AUTH_OTP_SECRET ||
    developmentSecret("OTP_HASHING_SECRET", "development-otp-secret-change-me-32"),
  GOOGLE_OAUTH_REDIRECT_URI:
    process.env.GOOGLE_OAUTH_REDIRECT_URI ||
    getOAuthRedirectUri(oauthCallbackBaseUrl, "google"),
  FACEBOOK_OAUTH_REDIRECT_URI:
    process.env.FACEBOOK_OAUTH_REDIRECT_URI ||
    getOAuthRedirectUri(oauthCallbackBaseUrl, "facebook"),
  TIKTOK_OAUTH_REDIRECT_URI:
    process.env.TIKTOK_OAUTH_REDIRECT_URI ||
    getOAuthRedirectUri(oauthCallbackBaseUrl, "tiktok"),
  PAYSTACK_CALLBACK_URL:
    process.env.PAYSTACK_CALLBACK_URL ||
    `${paystackBaseUrl}/v1/billing/checkout/callback`,
  PAYSTACK_WEBHOOK_URL:
    process.env.PAYSTACK_WEBHOOK_URL ||
    `${paystackBaseUrl}/v1/webhooks/paystack`,
};

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().min(1).default("postinmore-api"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_BASE_URL: z.string().url().default(DEFAULT_API_BASE_URL),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  OTP_HASHING_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().regex(/^\d+[smhd]$/).default("15m"),
  JWT_REFRESH_TTL: z.string().regex(/^\d+[smhd]$/).default("30d"),
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  EMAIL_OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  EMAIL_OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(60),
  EMAIL_OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  RESEND_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default("Postinmore <onboarding@example.com>"),
  PAYSTACK_SECRET_KEY: z.string().default(""),
  PAYSTACK_PUBLIC_KEY: z.string().default(""),
  PAYSTACK_BASE_URL: z.string().url().default("https://api.paystack.co"),
  PAYSTACK_CALLBACK_URL: z.string().url(),
  PAYSTACK_WEBHOOK_URL: z.string().url(),
  PAYMENT_AUTHORIZATION_ENCRYPTION_KEY: z.string().default(""),
  PLATFORM_CREDENTIAL_ENCRYPTION_KEY: z.string().default(""),
  BILLING_DEFAULT_CURRENCY: z.enum(["USD", "NGN"]).default("NGN"),
  BILLING_GRACE_PERIOD_DAYS: z.coerce.number().int().min(0).max(365).default(7),
  COOKIE_SECRET: z.string().min(32).default("development-cookie-secret-change-me-32"),
  COOKIE_DOMAIN: z.string().optional().default(""),
  COOKIE_SECURE: z.string().optional().default(""),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).optional().default("lax"),
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().url(),
  FACEBOOK_APP_ID: z.string().default(""),
  FACEBOOK_APP_SECRET: z.string().default(""),
  FACEBOOK_OAUTH_REDIRECT_URI: z.string().url(),
  TIKTOK_CLIENT_KEY: z.string().default(""),
  TIKTOK_CLIENT_SECRET: z.string().default(""),
  TIKTOK_OAUTH_REDIRECT_URI: z.string().url(),
});

const parsed = envSchema.safeParse(normalizedEnv);

if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid environment configuration. Check: ${keys}`);
}

export const env = Object.freeze({
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
  redisUrl: parsed.data.REDIS_URL,
  authSecret: parsed.data.JWT_ACCESS_SECRET,
  jwtPrivateKey: parsed.data.JWT_ACCESS_SECRET,
  otpHashingSecret: parsed.data.OTP_HASHING_SECRET,
});

export type AppEnvironment = typeof env;
