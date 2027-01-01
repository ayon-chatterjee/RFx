# RFx Copilot

Helps a buyer go from "I need this" to a fair supplier choice. It reads quotes in any format, puts them on the same basis and explains the result.

## What it does

1. The buyer describes what they need, and it drafts the line items and supplier questions
2. Suppliers reply by Excel, PDF, Word, photo or email, and it reads each one
3. It converts currency, tax, delivery terms and pack sizes so prices can be compared
4. The buyer asks questions in plain English, then awards the order with a written reason

## The main design choice: AI never does the maths

AI reads documents, works out what a question is asking and explains the answer. Normal code calculates every number. If a price is unreadable, the app says so and never guesses.

[DECISIONS.md](DECISIONS.md) explains this choice, the bugs that real files exposed and what was left out.

## Run it

You need Node.js 20 or newer and an AI key. Groq is the default, and Gemini or OpenRouter also work.

```bash
npm install
cp .env.example .env      # add your AI key here
npm run db:push
npm run demo:seed
npm run dev               # opens on http://localhost:3000
```

Run the 120 tests, which need no key or internet:

```bash
npm run test:gates
```

## Good to know

It is a prototype with sample suppliers. It doesn't send real emails, and there is no hosted version. [AI Procurement Analyst](https://github.com/ayon-chatterjee/ai-procurement-analyst) is the newer, more complete take on this idea.

Built with Next.js, TypeScript, Prisma and SQLite, using Claude Code.
