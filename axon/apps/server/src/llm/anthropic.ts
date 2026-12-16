// Optional language-model client for the Orchestrator. Used only when AXON_LLM=on and a credential is
// present. Its answer is schema-validated by core's LlmGuard and can never place or approve an order.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { EnvHttpProxyAgent, fetch as ufetch } from 'undici';
import type { LlmClient } from '@axon/core';
import type { ZodType } from 'zod';

export const llmCredentialPresent = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

export class AnthropicLlm implements LlmClient {
    private client: Anthropic;
    constructor(readonly model: string, client?: Anthropic) {
        if (client) { this.client = client; return; }
        const proxied = !!(process.env.HTTPS_PROXY || process.env.https_proxy);
        if (proxied) {
            const dispatcher = new EnvHttpProxyAgent();
            const viaProxy = ((url: unknown, init?: Record<string, unknown>) => ufetch(url as string, { ...init, dispatcher } as Parameters<typeof ufetch>[1])) as unknown as typeof fetch;
            this.client = new Anthropic({ fetch: viaProxy });
        } else this.client = new Anthropic();
    }

    async complete(req: { system: string; user: string; schema: ZodType<unknown>; maxTokens?: number }): Promise<unknown> {
        const msg = await this.client.messages.parse({
            model: this.model, max_tokens: req.maxTokens ?? 4000, system: req.system,
            messages: [{ role: 'user', content: req.user }],
            output_config: { format: zodOutputFormat(req.schema) },
        });
        if (msg.stop_reason === 'refusal') throw new Error('the model declined to answer');
        if (msg.parsed_output === null || msg.parsed_output === undefined) throw new Error('the model returned no structured output');
        return msg.parsed_output;
    }
}
