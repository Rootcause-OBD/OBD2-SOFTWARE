# OpenAI and Anthropic text chat

1. In **Model API**, find **Optional text models**. Enter a text model ID available to your own API project and a scoped key. Keep keys out of chat and code.
2. **Check model access & save** uses the provider's read-only model catalog and saves the key encrypted in this workspace. A successful catalog check is not an inference, billing or access-to-all-models test.
3. In chat, choose the provider for a single message, remove any selected skill, connector, code mode or attachments, and confirm **Send**. The next message returns to the default model. There is no fallback to a different provider and no automatic attempt if the provider fails.
4. Only the current message and a generic text-chat instruction are sent. Do not include credentials or any data you should not share with that provider. API use can consume the project's billable quota. OpenAI requests set `store:false`; this is not a guarantee about provider-side retention or policies.
5. Remove the saved key in Model API when no longer needed and revoke it at the provider separately. This does not touch the default model or another workspace.

These models do not receive repo files or prior chat, do not use tools, do not execute coding or background workflows, and do not perform business actions. Business connector checks are read-only and a generic approval records a decision, not a provider write.

References: [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create), [OpenAI model retrieval](https://developers.openai.com/api/reference/resources/models/methods/retrieve), [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create), [Anthropic model retrieval](https://platform.claude.com/docs/en/api/models/retrieve).
