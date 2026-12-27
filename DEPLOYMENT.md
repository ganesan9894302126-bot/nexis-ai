# Deploy Nexis AI Online

Nexis AI needs a Node.js backend to keep AI API keys private. Gemini 3.1 Flash-Lite is the default free model. To use it without localhost, deploy the fullstack project to a cloud host.

## Recommended host: Render

### 1. Create a GitHub account
Upload the Nexis AI project files to a new GitHub repository. Do not upload your `.env` file.

### 2. Create a Render account
Open https://render.com and sign up with GitHub.

### 3. Create a Blueprint
In Render, choose **New → Blueprint** and connect your GitHub repository. Render will detect `render.yaml`.

### 4. Add environment variables
When Render asks for the secret values, add:

- `OWNER_PRO_KEY`
- `OWNER_EMAIL`
- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `XAI_API_KEY`
- `UPI_ID`
- `UPI_PAYEE_NAME`

`PRO_PRICE` and `PRO_DAYS` are already set in `render.yaml`.

### 5. Deploy
Click **Apply** or **Deploy**. Render will install and start the server.

### 6. Open your public website
Render will give you a public URL like:

```text
https://nexis-ai.onrender.com
```

Open that URL on your phone or laptop. No localhost is needed.

## Important notes

- Free hosting may sleep after inactivity and take a few seconds to wake.
- The included `data/` folder is temporary on some hosts. For many Pro users, replace the JSON files with a database.
- Never upload `.env` to GitHub or share your API keys publicly.
- API usage is billed separately by OpenAI, Anthropic, and xAI.
- Video Studio uses Gemini Omni Flash and requires Gemini API billing. Daily limits: Free 1, Pro 30, Owner unlimited.

## Alternative hosts

You can also deploy to:

- Railway
- Fly.io
- Any VPS with Node.js 18+

Use `npm install` as the build command and `npm start` as the start command.
