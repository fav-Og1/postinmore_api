import { beforeEach, describe, expect, it, vi } from "vitest";

const { createPost, getPost } = vi.hoisted(() => ({ createPost: vi.fn(), getPost: vi.fn() }));
vi.mock("../src/modules/platforms/outstand.client.js", () => ({ outstandClient: { createPost, getPost } }));

import { OutstandMetaAdapter } from "../src/modules/platforms/outstand.adapter.js";
import type { ProviderPublishInput } from "../src/modules/platforms/provider.contract.js";

const input: ProviderPublishInput = {
  platform: "FACEBOOK",
  provider: "OUTSTAND",
  platformAccountId: "postinmore-account-id",
  externalAccountId: "outstand-account-id",
  accessToken: "",
  text: "Hello from Postinmore",
  media: [{ id: "media-id", filename: "image.jpg", mimeType: "image/jpeg", fileSize: 128, storageBucket: "bucket", storageKey: "key", accessUrl: "https://media.example.com/image.jpg?signature=private" }],
};

describe("Outstand Meta adapter", () => {
  beforeEach(() => vi.clearAllMocks());

  it("submits the stored Outstand account ID and leaves accepted posts awaiting destination results", async () => {
    createPost.mockResolvedValue({ success: true, post: { id: "outstand-post", socialAccounts: [{ id: "outstand-account-id", network: "facebook" }] } });
    const result = await new OutstandMetaAdapter("FACEBOOK").publish(input);

    expect(createPost).toHaveBeenCalledWith({
      accounts: ["outstand-account-id"],
      containers: [{ content: "Hello from Postinmore", media: [{ url: input.media[0]!.accessUrl, filename: "image.jpg" }] }],
    });
    expect(result).toMatchObject({ status: "AWAITING_CONFIRMATION", providerPostId: "outstand-post", linkStatus: "PENDING" });
  });

  it("does not treat an Outstand response that silently omits the requested account as success", async () => {
    createPost.mockResolvedValue({ success: true, post: { id: "outstand-post", socialAccounts: [] } });
    await expect(new OutstandMetaAdapter("FACEBOOK").publish(input)).rejects.toMatchObject({
      code: "OUTSTAND_TARGET_ACCOUNT_DROPPED",
      uncertain: true,
    });
  });

  it("reconciles a destination by its account result and preserves the native post URL", async () => {
    getPost.mockResolvedValue({ success: true, post: { socialAccounts: [{ id: "outstand-account-id", network: "facebook", status: "published", platformPostId: "native-post", platformPostUrl: "https://facebook.com/post/native-post" }] } });
    const result = await new OutstandMetaAdapter("FACEBOOK").reconcile({ ...input, providerPostId: "outstand-post" });

    expect(result).toMatchObject({ status: "PUBLISHED", providerPostId: "outstand-post", externalPostId: "native-post", externalPostUrl: "https://facebook.com/post/native-post", linkStatus: "AVAILABLE" });
  });

  it("rejects a post result from another network", async () => {
    getPost.mockResolvedValue({ success: true, post: { socialAccounts: [{ id: "outstand-account-id", network: "instagram", status: "published" }] } });
    await expect(new OutstandMetaAdapter("FACEBOOK").reconcile({ ...input, providerPostId: "outstand-post" })).rejects.toMatchObject({ code: "OUTSTAND_POST_RESULT_INVALID" });
  });
});
