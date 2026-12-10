import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';

/**
 * "Continue with Google" on the join page. The browser shows Google's own
 * account chooser and hands back a signed ID token; we check it here, so the
 * email a participant joins with is one they really own.
 * Off when GOOGLE_CLIENT_ID is not set (then people type their email).
 */
@Injectable()
export class GoogleSignin {
  private readonly log = new Logger(GoogleSignin.name);
  readonly clientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
  private readonly client = this.clientId ? new OAuth2Client(this.clientId) : null;

  get enabled() {
    return !!this.client;
  }

  /** The verified Google account behind an ID token from the account chooser. */
  async verify(credential: string): Promise<{ email: string; name: string }> {
    if (!this.client || !this.clientId) throw new BadRequestException('Google sign-in is not available.');
    try {
      const ticket = await this.client.verifyIdToken({ idToken: credential, audience: this.clientId });
      const p = ticket.getPayload();
      if (!p?.email || !p.email_verified) throw new Error('email not verified');
      return { email: p.email, name: p.name ?? p.given_name ?? p.email.split('@')[0]! };
    } catch (e) {
      this.log.warn(`Google sign-in rejected: ${e instanceof Error ? e.message : e}`);
      throw new BadRequestException('Google sign-in did not work. Choose your account again.');
    }
  }
}
