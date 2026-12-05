import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { UserRole } from "@prisma/client";
import { AuthService, SessionUser } from "./auth.service";

export const AUTH_COOKIE = "nikmeet_session";

const USER_ROLES_KEY = "nikmeet:user-roles";
/** Opens a route (or controller) to these account roles. Without it: admins only. */
export const UserRoles = (...roles: UserRole[]) =>
  SetMetadata(USER_ROLES_KEY, roles);

/**
 * Protects routes that need a logged-in account. Admin-only unless the route
 * says otherwise with @UserRoles, so a trainer can never reach admin pages by
 * accident.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const token: string | undefined = req.cookies?.[AUTH_COOKIE];
    if (!token) throw new UnauthorizedException();
    const user = await this.auth.userFromToken(token);
    if (!user) throw new UnauthorizedException();
    const allowed = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      USER_ROLES_KEY,
      [ctx.getHandler(), ctx.getClass()],
    ) ?? ["ADMIN"];
    if (!allowed.includes(user.role))
      throw new ForbiddenException("Your account cannot open this page.");
    req.user = user;
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): SessionUser =>
    ctx.switchToHttp().getRequest().user,
);
