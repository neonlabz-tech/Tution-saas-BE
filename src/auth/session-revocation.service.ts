import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { Role } from '../enums/role.enum.js';
import { extractCookieToken } from './auth-cookie.js';

@Schema()
export class RevokedSession {
  @Prop({ type: String, required: true, unique: true })
  session: string;

  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;
}

export const RevokedSessionSchema = SchemaFactory.createForClass(RevokedSession);

export interface SessionClaims {
  sub: string;
  role: Role;
  iat?: number;
  exp?: number;
  jti?: string;
}

@Injectable()
export class SessionRevocationService {
  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @InjectModel(RevokedSession.name) private readonly revokedSessions: Model<RevokedSession>,
  ) {}

  async isRevoked(payload: SessionClaims): Promise<boolean> {
    return Boolean(await this.revokedSessions.exists({ session: this.sessionKey(payload) }).exec());
  }

  async revoke(headers: { authorization?: string; cookie?: string }, cookieName: string, role?: Role): Promise<void> {
    const tokens = new Set([
      headers.authorization?.startsWith('Bearer ') ? headers.authorization.slice(7).trim() : null,
      extractCookieToken(headers.cookie, cookieName),
    ]);
    for (const token of tokens) {
      if (!token) continue;
      let payload: SessionClaims;
      try {
        payload = await this.jwt.verifyAsync<SessionClaims>(token);
      } catch {
        continue;
      }
      if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || (role && payload.role !== role)) {
        continue;
      }

      const session = this.sessionKey(payload);
      try {
        await this.revokedSessions.updateOne(
          { session },
          { $setOnInsert: { session, expiresAt: new Date(payload.exp * 1000) } },
          { upsert: true },
        ).exec();
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }
  }

  private sessionKey(payload: SessionClaims): string {
    return JSON.stringify([payload.sub, payload.role, payload.jti ?? payload.iat]);
  }
}
