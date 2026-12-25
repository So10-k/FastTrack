import { ApiError, hash, now, random } from './core.js';

// Short-lived credentials for opening the console. Restarting drops all sessions.
export class Sessions {
  private codes = new Map<string, number>();
  private sessions = new Map<string, number>();
  private create(map: Map<string, number>, prefix: string, lifetime: number) {
    for (const [k, expiry] of map) if (expiry <= now()) map.delete(k);
    if (map.size >= 256) throw new ApiError(429, 'Too many outstanding console sessions');
    const token = prefix + random();
    map.set(hash(token), now() + lifetime);
    return token;
  }
  launch() {
    return this.create(this.codes, 'ft_once_', 60);
  }
  login() {
    return this.create(this.sessions, 'ft_session_', 28800);
  }
  consume(token: string) {
    const digest = hash(token);
    const valid = (this.codes.get(digest) ?? 0) > now();
    this.codes.delete(digest);
    return valid;
  }
  valid(token: string) {
    return (this.sessions.get(hash(token)) ?? 0) > now();
  }
  logout(token: string) {
    this.sessions.delete(hash(token));
  }
}
