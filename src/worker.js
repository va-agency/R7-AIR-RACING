import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const room = code => env.ROOM.get(env.ROOM.idFromName(code));
    if (url.pathname === "/api/config") return Response.json({ clientId: env.GOOGLE_CLIENT_ID });
    if (url.pathname === "/api/create" && req.method === "POST") {
      const { token, duration } = await req.json();
      const g = await (await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token))).json();
      if (g.aud !== env.GOOGLE_CLIENT_ID || g.email_verified !== "true" || ![10,20,30,40,50].includes(duration))
        return new Response("Từ chối", { status: 403 });
      const code = crypto.randomUUID().slice(0, 6).toUpperCase(), key = crypto.randomUUID();
      await room(code).init(key, duration);
      if (env.SHEET_URL) ctx.waitUntil(fetch(env.SHEET_URL, { method: "POST", body: JSON.stringify({ email: g.email, room: code }) }));
      return Response.json({ code, key });
    }
    if (url.pathname === "/ws" && req.headers.get("Upgrade") === "websocket")
      return room(url.searchParams.get("room") || "").fetch(req);
    return new Response("Không tìm thấy", { status: 404 });
  }
};

export class Room extends DurableObject {
  players = {};
  sockets = new Map(); // socket -> { id, host }
  dirty = false;

  async init(key, duration) {
    await this.ctx.storage.put("room", { key, duration, state: "lobby", startAt: 0 });
  }
  send(ws, o) { try { ws.send(JSON.stringify(o)); } catch {} }
  sendRoom(ws, c) {
    const { duration, state, startAt } = this.room;
    this.send(ws, { type: "room", now: Date.now(), r: { duration, state, startAt }, me: this.players[c.id] });
  }
  async fetch(req) {
    this.room ??= await this.ctx.storage.get("room");
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    if (!this.room) { ws.close(4004, "no room"); }
    else {
      const p = new URL(req.url).searchParams;
      const c = { id: p.get("id"), host: p.get("key") === this.room.key };
      this.sockets.set(ws, c);
      ws.addEventListener("message", e => this.onMessage(ws, c, e.data));
      ws.addEventListener("close", () => this.sockets.delete(ws));
      this.sendRoom(ws, c);
      this.dirty = true;
      this.timer ??= setInterval(() => this.tick(), 500);
    }
    return new Response(null, { status: 101, webSocket: client });
  }
  tick() {
    // gửi danh sách cho màn hình chủ phòng
    if (this.dirty) {
      this.dirty = false;
      for (const [ws, c] of this.sockets) if (c.host) this.send(ws, { type: "players", p: this.players });
    }
    // giữ kết nối khi chờ lâu (tin gửi đi không tính phí)
    if ((this.n = (this.n || 0) + 1) % 60 === 0)
      for (const ws of this.sockets.keys()) this.send(ws, { type: "ping" });
    if (!this.sockets.size) { clearInterval(this.timer); this.timer = undefined; }
  }
  async onMessage(ws, c, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const r = this.room, t = Date.now();
    if (m.type === "start" && c.host && r.state === "lobby") {
      r.state = "run"; r.startAt = t + 3500;
      await this.ctx.storage.put("room", r);
      for (const [w, x] of this.sockets) this.sendRoom(w, x);
    }
    if (m.type === "join" && c.id && r.state === "lobby" && typeof m.n === "string" && m.n.length <= 60) {
      this.players[c.id] = { n: m.n, s: 0, b: 0, t: 0 };
      this.sendRoom(ws, c);
      this.dirty = true;
    }
    const me = this.players[c.id];
    if (m.type === "tap" && me && r.state === "run" && t > r.startAt && t < r.startAt + r.duration * 1000 + 2000) {
      if (Number.isInteger(m.s) && m.s > me.s && m.s <= 400) {
        me.s = m.s; me.b = Number(m.b) || 0;
        me.t = me.s >= r.duration * 7 ? Number(m.t) || 0 : 0;
        this.dirty = true;
      }
    }
  }
}
