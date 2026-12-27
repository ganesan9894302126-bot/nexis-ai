# Nexis AI — Multi-Model AI Website

Nexis AI is a full-stack AI chat website connected to four providers:

- **Google Gemini 3.1 Flash-Lite** — `gemini-3.1-flash-lite` — free tier available
- **OpenAI GPT-6.3 Astra** — `gpt-6.3-astra`
- **Anthropic Claude Fable 5.2** — `claude-fable-5-2`
- **xAI Grok 4.7** — `grok-4.7`
- **Uncensored AI** — `uncensored-ai` — OpenAI-compatible uncensored chat
- **Nexis AI Combined** — `nexis-ai` — merges answers from all configured providers

Gemini is the default free model. Nexis AI Combined, GPT-6.3 Astra, Claude, Grok, and Uncensored AI are available on the Pro plan. Video Studio allows 1 video/day on Free, 30/day on Pro, and unlimited daily videos for Owner.

The frontend is a responsive chat workspace. The backend keeps API keys private and routes each conversation to the selected provider.

## Important: subscriptions vs API access

ChatGPT, Claude Max, and Grok subscriptions do not automatically include API access. You need separate API keys and API billing from each provider.

Google Gemini offers a free API tier with limits. You can create a Gemini API key in Google AI Studio:

**https://aistudio.google.com**

Provider API usage and free-tier limits can change. Check each provider’s official documentation.

## Project files

- `index.html` — frontend, with inline CSS and JavaScript
- `server.js` — secure Node.js backend and static server
- `activate-pro.js` — manual Pro activation tool
- `setup-owner.js` — creates your private lifetime Owner Pro key
- `package.json` — start scripts
- `.env.example` — environment variable template
- `.gitignore` — protects local secrets and customer data
- `README.md` — setup and usage guide
- `DEPLOYMENT.md` — cloud deployment guide
- `API.md` — Nexis AI API documentation
- `render.yaml` — Render deployment blueprint
- `OWNERSHIP.txt` — project ownership notice

## Requirements

- Node.js 18 or newer
- A Gemini API key for the free model
- Optional OpenAI, Anthropic, xAI, and Uncensored AI API keys for Pro models

No npm packages are required.

## Local setup

1. Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

2. Open `.env` and add your API keys:

```env
GEMINI_API_KEY=your_gemini_key
OPENAI_API_KEY=your_openai_key
ANTHROPIC_API_KEY=your_anthropic_key
XAI_API_KEY=your_xai_key
```

You only need `GEMINI_API_KEY` to start using the free model.

3. Start the server:

```bash
npm start
```

4. Open:

```text
http://localhost:3000
```

The top-right badge will show **Live AI** when at least one provider key is configured.

## Accounts

Nexis AI includes email/password account sign-up and sign-in.

- Click the profile area in the bottom-left corner.
- Choose **Sign in** or **Create account**.
- Accounts use secure password hashing and HTTP-only session cookies.
- Signed-in users keep their profile and plan on that browser.

To make your own email account automatically receive Owner Pro, add this to `.env` before signing up:

```env
OWNER_EMAIL=your-email@example.com
```

If the account already exists, sign in once after setting `OWNER_EMAIL` and it will be upgraded to Owner.

Accounts and sessions are stored in `data/accounts.json` and `data/sessions.json`. For a large public deployment, move these to a database and add email verification/password reset.

## Get a Gemini API key

1. Open **https://aistudio.google.com**
2. Sign in with your Google account
3. Click **Get API key** or **Create API key**
4. Create a key for a Google Cloud project
5. Copy the key
6. Add it to `.env`:

```env
GEMINI_API_KEY=your_gemini_key
```

Do not share your API key publicly.

## Nexis AI API

Every signed-in account can create a Nexis AI API key from **Account → Manage API**.

- Free accounts: 1 API chat request total
- Pro accounts: 1,000 API requests per day
- Owner: unlimited API requests
- 120 requests per minute safety limit
- OpenAI-compatible `/v1/chat/completions` endpoint
- API keys are stored as secure hashes and can be revoked

See `API.md` or open `/API.md` on your deployed site for examples.

## File attachments

Nexis AI supports file attachments in chat with Gemini, GPT, Claude, and Grok.

- Up to 5 files per message
- 5 MB maximum per file
- 10 MB maximum total
- Supported: TXT, Markdown, CSV, JSON, PDF, PNG, JPG, WebP
- Attachments are sent only to the selected AI provider
- Text files are read directly; images use provider vision; PDFs use native document support

Click **Attach** in the composer, choose your files, and send them with an optional message.

## Video Studio

Nexis AI includes a Video Studio powered by **Gemini Omni 1.2 Flash** (`gemini-omni-1.2-flash`).

- Text-to-video generation
- 5–15 second clips
- 16:9 landscape or 9:16 portrait
- 720p or 1080p output
- Native audio
- MP4 preview and download

Video Studio uses the same `GEMINI_API_KEY` as chat. Daily limits are:

- **Free:** 1 video per day
- **Pro:** 30 videos per day
- **Owner:** unlimited videos per day

A 5-video-per-minute safety limit applies to every plan. Gemini video generation requires API billing.

Open **Video Studio** from the left sidebar, enter a prompt, choose the settings, and click **Generate video**. Generation can take up to four minutes.

## Manual UPI Pro plan

Nexis AI includes a manual UPI Pro system. Customers pay through GPay, Paytm, or any UPI app, submit their UTR, and receive a Pro key after you verify the payment.

Add these values to `.env`:

```env
UPI_ID=your-upi-id@bank
UPI_PAYEE_NAME=Your Name
PRO_PRICE=100
PRO_DAYS=30
```

Free plan: 50 messages/day, Gemini 3.1 Flash-Lite, and 1 Video Studio video/day.  
Pro plan: 1,000 messages/day, Nexis AI Combined, Gemini, GPT, Claude, Grok, Uncensored AI, and 30 Video Studio videos/day.

When `PRO_PRICE=0`, the website hides the UPI payment form. Issue Pro keys manually with `activate-pro.js`.

### Activate a customer

After verifying the payment in your UPI app, run:

```bash
node activate-pro.js customer@example.com 30
```

The command prints a Pro key. Send that key to the customer. They enter it in the **Activate Pro** section of the website.

Payment requests are saved in `data/pro-requests.json`, and activated Pro users are saved in `data/pro-users.json`.

For a public deployment, use persistent storage or replace the JSON files with a database.

## Lifetime Owner Pro

To give yourself permanent Pro access without sharing it with customers:

1. Run:

```bash
node setup-owner.js
```

2. The script creates a private `OWNER_PRO_KEY` and saves it to `.env`.
3. Copy the printed owner key.
4. Restart the server:

```bash
npm start
```

5. Open Nexis AI → **Explore Pro** → paste the key into **Activate Pro**.

Your browser will show **Owner · Lifetime Pro**. The key never expires.

Keep this key private. Anyone who has it receives lifetime Owner Pro access.

## Security

- API keys are read only by `server.js`.
- Keys are never sent to the browser.
- Requests are rate-limited to 20 per minute per IP.
- Request bodies are limited to 32 KB.
- Provider errors are logged server-side without exposing secrets.
- `.env` and `data/` are excluded by `.gitignore`.

Do not commit `.env` or paste API keys into frontend code.

## Deployment

Deploy the full project to a Node-compatible host such as Render, Railway, Fly.io, or a VPS.

Set these environment variables in the hosting dashboard:

- `OWNER_PRO_KEY`
- `OWNER_EMAIL`
- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `XAI_API_KEY`
- `UPI_ID`
- `UPI_PAYEE_NAME`
- `PORT` (usually provided by the host)

Then deploy with `npm start`.

A static-only host such as GitHub Pages cannot run `server.js`; the live AI backend needs a Node server or serverless functions.

See `DEPLOYMENT.md` for Render instructions.

## Models

| Website option | Provider | API model ID | Plan |
|---|---|---|---|
| Nexis AI | Nexis orchestrator | `nexis-ai` | Pro |
| Gemini 3.1 Flash-Lite | Google | `gemini-3.1-flash-lite` | Free / Pro |
| GPT-6.3 Astra | OpenAI | `gpt-6.3-astra` | Pro |
| Claude Fable 5.2 | Anthropic | `claude-fable-5-2` | Pro |
| Grok 4.7 | xAI | `grok-4.7` | Pro |
| Uncensored AI | Uncensored AI | `uncensored-ai` | Pro |
| Video Studio | Google | `gemini-omni-1.2-flash` | Free 1/day · Pro 30/day · Owner unlimited |

Model availability, pricing, and free-tier limits can change. Check each provider’s official documentation before deploying.

## Customization

Edit `index.html` to change the Nexis AI branding, colors, prompts, or layout. Theme colors are defined in the `:root` variables near the top of the file.
