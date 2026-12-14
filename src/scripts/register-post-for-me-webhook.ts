import { env } from "../config/env.js";
import { PostForMeClient } from "../modules/platforms/post-for-me.client.js";

if (!env.POST_FOR_ME_API_KEY) throw new Error("POST_FOR_ME_API_KEY is required");
const client = new PostForMeClient();
const webhook = await client.createAccountCreatedWebhook(env.POST_FOR_ME_WEBHOOK_URL);
console.info("Created Post for Me social.account.created webhook.");
if (webhook.id) console.info(`Webhook ID: ${webhook.id}`);
console.info("Set this value as POST_FOR_ME_WEBHOOK_SECRET in the API environment, then restart the API:");
console.info(webhook.secret);
