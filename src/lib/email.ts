import fs from "node:fs";
import path from "node:path";

export interface PasswordResetEmailPayload {
  to: string;
  resetUrl: string;
}

export interface EmailSender {
  sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void>;
}

/**
 * Development/test email sender.
 * Prints reset links to the server console only outside production.
 */
export class ConsoleEmailSender implements EmailSender {
  async sendPasswordResetEmail(
    payload: PasswordResetEmailPayload,
  ): Promise<void> {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Console email delivery is disabled in production.");
    }

    console.info(
      `[email:dev] Password reset link for ${payload.to}: ${payload.resetUrl}`,
    );

    const markerPath = path.resolve(
      process.cwd(),
      ".next/.e2e-capture-enabled",
    );
    const capturePath =
      process.env.E2E_EMAIL_CAPTURE_PATH ??
      (fs.existsSync(markerPath) ? ".next/e2e-emails.jsonl" : undefined);

    if (capturePath) {
      const resolved = path.resolve(process.cwd(), capturePath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.appendFileSync(
        resolved,
        `${JSON.stringify({ to: payload.to, resetUrl: payload.resetUrl })}\n`,
      );
    }
  }
}

class ResendEmailSender implements EmailSender {
  async sendPasswordResetEmail(
    payload: PasswordResetEmailPayload,
  ): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.HRM_EMAIL_FROM?.trim();
    if (!apiKey || !from) {
      throw new Error("Production password email is not configured.");
    }

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: "Set or reset your HRM password",
        text: `Use this link to set or reset your HRM password: ${payload.resetUrl}\n\nIf you did not request this email, you can ignore it.`,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(
        `Password email provider returned HTTP ${response.status}.`,
      );
    }
  }
}

export const emailSender: EmailSender =
  process.env.NODE_ENV === "production"
    ? new ResendEmailSender()
    : new ConsoleEmailSender();

export async function sendPasswordLink(
  sender: EmailSender,
  to: string,
  token: string,
  requestOrigin: string,
) {
  const configuredOrigin = process.env.APP_ORIGIN?.trim();
  const origin = new URL(
    configuredOrigin ||
      (process.env.NODE_ENV === "production" ? "" : requestOrigin),
  );
  if (process.env.NODE_ENV === "production" && origin.protocol !== "https:") {
    throw new Error("Production APP_ORIGIN must use HTTPS.");
  }
  const url = new URL("/reset-password", origin.origin);
  url.searchParams.set("token", token);
  await sender.sendPasswordResetEmail({ to, resetUrl: url.toString() });
}

export async function trySendPasswordLink(
  ...args: Parameters<typeof sendPasswordLink>
): Promise<void> {
  try {
    await sendPasswordLink(...args);
  } catch {
    console.error("[email] Password link delivery failed.");
  }
}
