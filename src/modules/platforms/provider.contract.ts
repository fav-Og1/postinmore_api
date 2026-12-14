import type { ExternalPlatform, PublishingJobStatus, SocialConnectionProvider } from "../../generated/prisma/client.js";
import type { StoredMediaForPublish } from "../publishing/publishing.types.js";

export interface ProviderPublishInput {
  platform: ExternalPlatform;
  provider: SocialConnectionProvider;
  platformAccountId: string;
  publishingJobId?: string;
  externalAccountId: string;
  accessToken: string;
  providerPostId?: string;
  text: string;
  media: StoredMediaForPublish[];
  externalMediaId?: string;
  persistExternalMediaId?: (externalMediaId: string) => Promise<void>;
  beforeBillableOperation?: () => Promise<void>;
}

export interface ProviderPublishResult {
  status: Extract<PublishingJobStatus, "PUBLISHED" | "AWAITING_CONFIRMATION" | "REQUIRES_MANUAL_ACTION">;
  externalPostId?: string;
  providerPostId?: string;
  externalMediaId?: string;
  externalPostUrl?: string;
  linkStatus: "PENDING" | "AVAILABLE" | "UNAVAILABLE";
  platformResponse?: Record<string, unknown>;
  nextStatusCheckAt?: Date;
}

export interface PlatformAdapter {
  readonly platform: ExternalPlatform;
  publish(input: ProviderPublishInput): Promise<ProviderPublishResult>;
  reconcile?(input: ProviderPublishInput): Promise<ProviderPublishResult>;
}

export class ProviderOperationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly uncertain = false,
    public readonly safeResponse?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ProviderOperationError";
  }
}
