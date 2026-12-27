# Nexis AI API

Nexis AI provides an OpenAI-compatible chat API.

## Base URL

```text
https://your-domain.com/v1
```

For local development:

```text
http://localhost:3000/v1
```

## Authentication

Create an API key from your Nexis AI account:

**Account → Manage API**

Send the key as a Bearer token:

```http
Authorization: Bearer nxa_your_api_key
```

API keys are shown only once. Store them securely and never expose them in frontend code.

## Plans

| Plan | API access |
|---|---|
| Free | 1 API chat request per account |
| Pro | 1,000 API chat requests per day |
| Owner | Unlimited API chat requests |

A 120-request-per-minute safety limit applies to every plan.

## List models

```bash
curl https://your-domain.com/v1/models \
  -H "Authorization: Bearer nxa_your_api_key"
```

## Chat completion

```bash
curl https://your-domain.com/v1/chat/completions \
  -H "Authorization: Bearer nxa_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-3.1-flash-lite",
    "messages": [
      { "role": "user", "content": "Explain quantum computing in simple words." }
    ],
    "stream": false
  }'
```

### Response

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "created": 1790000000,
  "model": "gemini-3.1-flash-lite",
  "choices": [
    {
      "index": 0,
      "message": { "role": "assistant", "content": "..." },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 12,
    "completion_tokens": 45,
    "total_tokens": 57
  }
}
```

Token counts are estimates.

## Available models

- `nexis-ai` — combines all configured providers
- `gemini-3.1-flash-lite`
- `gpt-6.3-astra`
- `claude-fable-5-2`
- `grok-4.7`
- `uncensored-ai`

Each model requires its provider API key and billing on the Nexis AI server.

## Attachments

The chat endpoint also accepts an `attachments` array. Each attachment uses:

```json
{
  "name": "document.pdf",
  "type": "application/pdf",
  "size": 12345,
  "data": "base64_encoded_file_data"
}
```

Supported types: TXT, Markdown, CSV, JSON, PDF, PNG, JPG, WebP.

Limits: 5 files, 5 MB per file, 10 MB total.

## Errors

- `401` — invalid or revoked API key
- `402` — free API trial used; Pro billing required
- `429` — rate limit or daily Pro limit reached
- `400` — invalid request

## Security

- Never publish your Nexis AI API key in a website or mobile app.
- Use it only from a secure backend.
- Revoke keys immediately if they are exposed.
- Provider API keys remain private on the Nexis AI server.
