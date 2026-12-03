import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../../enums/role.enum.js';
import { SessionRevocationService } from '../session-revocation.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

describe('JWT session authorization', () => {
  it('invalidates the logged-out session while leaving another session active', async () => {
    const secret = 'isolated-test-secret';
    const jwt = new JwtService({ secret, signOptions: { expiresIn: '1h' } });
    const revoked = new Set<string>();
    const sessions = new SessionRevocationService(jwt, {
      exists: ({ session }: { session: string }) => ({
        exec: async () => revoked.has(session),
      }),
      updateOne: ({ session }: { session: string }) => ({
        exec: async () => revoked.add(session),
      }),
    } as unknown as ConstructorParameters<typeof SessionRevocationService>[1]);
    const active = vi.fn().mockResolvedValue({ _id: 'account' });
    const guard = new JwtAuthGuard(
      jwt,
      new Reflector(),
      new ConfigService({ JWT_SECRET: secret }),
      { exists: () => ({ exec: active }) } as unknown as ConstructorParameters<typeof JwtAuthGuard>[3],
      sessions,
    );
    const claims = { sub: 'account', role: Role.ADMIN };
    const first = await jwt.signAsync({ ...claims, jti: 'first' });
    const second = await jwt.signAsync({ ...claims, jti: 'second' });
    const headers = (token: string) => ({ authorization: 'Bearer ' + token });
    const context = (token: string) => ({
      getHandler: () => guard.canActivate,
      getClass: () => JwtAuthGuard,
      switchToHttp: () => ({ getRequest: () => ({ headers: headers(token) }) }),
    }) as unknown as ExecutionContext;

    await expect(guard.canActivate(context(first))).resolves.toBe(true);
    await sessions.revoke(headers(first), 'eduflow_token');
    await expect(guard.canActivate(context(first))).rejects.toMatchObject({ status: 401 });
    await expect(guard.canActivate(context(second))).resolves.toBe(true);

    active.mockResolvedValue(null);
    await expect(guard.canActivate(context(second))).rejects.toMatchObject({ status: 401 });
  });
});
