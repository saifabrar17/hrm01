import { env } from "@/lib/env";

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
    if (env.NODE_ENV === "production") {
      console.warn(
        "[email] Password reset requested in production without a configured email provider.",
      );
      return;
    }

    console.info(
      `[email:dev] Password reset link for ${payload.to}: ${payload.resetUrl}`,
    );
  }
}

export const emailSender: EmailSender = new ConsoleEmailSender();
