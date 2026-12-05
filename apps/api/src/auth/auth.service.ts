import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import type { UserRole } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

/** Which participant list a user works with: the shared admin list, or the trainer's own. */
export const scopeOf = (user: SessionUser) =>
  user.role === "TRAINER" ? user.id : "admin";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(emailRaw: string, password: string) {
    const email = emailRaw.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    // Same error for unknown email and wrong password.
    const ok =
      user &&
      user.isActive &&
      (await bcrypt.compare(password, user.passwordHash));
    if (!ok) throw new UnauthorizedException("Invalid email or password");

    await this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: "auth.login",
        targetType: "user",
        targetId: user.id,
      },
    });
    const sessionUser: SessionUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
    const token = await this.jwt.signAsync({ sub: user.id });
    return { token, user: sessionUser };
  }

  async userFromToken(token: string): Promise<SessionUser | null> {
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; aud?: string }>(
        token,
      );
      if (payload.aud) return null; // participant (attendee) tokens are not host sessions
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });
      if (!user || !user.isActive) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      };
    } catch {
      return null;
    }
  }
}
