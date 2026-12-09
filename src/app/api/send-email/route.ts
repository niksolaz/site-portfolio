/**
 * POST /api/send-email
 *
 * Salva i messaggi del form di contatto in un database Notion
 * (`email-personal-site`). I messaggi classificati come "spam" non
 * vengono mai inviati a questo endpoint.
 *
 * Campi salvati: sender_name, sender_email, message, category.
 * Data minimization (GDPR): al server arrivano name, email, message, category.
 * Questi dati sono gia' stati forniti volontariamente dall'utente nel form.
 */

import type { NextRequest } from "next/server";

export const runtime = "nodejs";

// ---------------------------------------------------------------------------
// Validazione input lato server (defense-in-depth).
// ---------------------------------------------------------------------------
const MAX_FIELD_LENGTH = 2000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_CATEGORIES = ["info", "lead", "other"] as const;
type Category = (typeof VALID_CATEGORIES)[number];

interface EmailPayload {
  name: string;
  email: string;
  message: string;
  category: Category;
}

function validatePayload(body: unknown): EmailPayload | null {
  if (!body || typeof body !== "object") return null;
  const { name, email, message, category } = body as Record<string, unknown>;

  if (typeof name !== "string" || name.trim().length === 0 || name.length > 200)
    return null;
  if (typeof email !== "string" || !EMAIL_REGEX.test(email)) return null;
  if (
    typeof message !== "string" ||
    message.trim().length === 0 ||
    message.length > MAX_FIELD_LENGTH
  )
    return null;
  if (
    typeof category !== "string" ||
    !VALID_CATEGORIES.includes(category as Category)
  )
    return null;

  return {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    message: message.trim(),
    category: category as Category,
  };
}

export async function POST(req: NextRequest) {
  // Verifica che le variabili d'ambiente siano configurate.
  const notionKey = process.env.NOTION_API_KEY;
  const databaseId = process.env.NOTION_DATABASE_ID;

  if (!notionKey || !databaseId) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        context: "POST /api/send-email",
        detail: "Notion env vars missing",
      }),
    );
    return Response.json(
      { error: "Configurazione database non disponibile." },
      { status: 500 },
    );
  }

  // --- Input validation ---
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  const payload = validatePayload(body);
  if (!payload) {
    return Response.json(
      { error: "Dati del form non validi." },
      { status: 400 },
    );
  }

  // --- Salvataggio su Notion ---
  try {
    const response = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${notionKey}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({
        parent: { database_id: databaseId },
        properties: {
          sender_name: {
            title: [{ text: { content: payload.name } }],
          },
          sender_email: {
            email: payload.email,
          },
          message: {
            rich_text: [{ text: { content: payload.message } }],
          },
          category: {
            select: { name: payload.category },
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          context: "POST /api/send-email",
          detail: `Notion returned ${response.status}`,
          body: text.slice(0, 500),
        }),
      );
      return Response.json(
        { error: "Errore nel salvataggio del messaggio." },
        { status: 502 },
      );
    }

    return Response.json({ ok: true });
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        context: "POST /api/send-email",
        detail: error instanceof Error ? error.constructor.name : "unknown",
      }),
    );
    return Response.json(
      { error: "Errore nel salvataggio del messaggio." },
      { status: 502 },
    );
  }
}
