// Nova 2 Lite on Amazon Bedrock: the Converse request goes to Bedrock as it is.
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { NOVA_REGION } from "./config.ts";
import type { ConverseFn } from "./model.ts";

/**
 * The real Converse call, through the Bedrock client in the US profile's Region. The SDK
 * doesn't retry: callModelJson retries once itself, and a hidden SDK retry on a throttle
 * only adds seconds before the fallback.
 */
export function bedrockConverse(client = new BedrockRuntimeClient({ region: NOVA_REGION, maxAttempts: 1 })): ConverseFn {
  return (input, signal) => client.send(new ConverseCommand(input), signal ? { abortSignal: signal } : undefined);
}
