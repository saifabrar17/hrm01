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
      console.warn(
        "[email] Password reset requested in production without a configured email provider.",
      );
      return;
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

export const emailSender: EmailSender = new ConsoleEmailSender();
