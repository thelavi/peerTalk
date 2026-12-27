<div align="center">

# peerTalk

**Browser-to-browser video, voice & chat — built end-to-end on free tier.**

[![Live demo](https://img.shields.io/badge/live%20demo-peer--talk--six.vercel.app-4f8cff?style=for-the-badge)](https://peer-talk-six.vercel.app)
[![Tests](https://img.shields.io/badge/tests-126%20passing-22c55e?style=for-the-badge)](#testing)
[![Coverage](https://img.shields.io/badge/coverage-93%25-22c55e?style=for-the-badge)](#testing)
[![Stack](https://img.shields.io/badge/stack-React%2019%20·%20TS%20·%20Vite%20·%20Supabase%20·%20WebRTC-1f2937?style=for-the-badge)](#tech-stack)

A production-leaning WebRTC playground that proves out NAT traversal, signaling design, RLS-secured Postgres, and a $0 deploy stack — written to be read.

</div>

---

## TL;DR for recruiters

I built this to demonstrate **WebRTC depth** (mesh topology, Perfect Negotiation, DataChannel chat), **product-grade auth + DB modelling** (Supabase Postgres with Row-Level Security policies on every table), and **serverless deploy discipline** (Vercel for the static client, Supabase for everything backend, optional Metered.ca TURN — total hosting cost: $0).

It is **not** a wrapper around a third-party SDK. The negotiation logic, signaling state machine, channel cleanup, and DataChannel framing are written from scratch. The DB schema is hand-modelled with RLS policies and triggers. ~93% test coverage with Vitest + Testing Library.

🔗 **Try it:** [peer-talk-six.vercel.app](https://peer-talk-six.vercel.app) — open in two browser windows, sign up, create a room, click **Invite**, and open the link in a private window to join as a guest.

---

## What it does

| Feature | How it's built |
|---|---|
| **Multi-peer video + voice** | Mesh topology, `Map<peerId, RTCPeerConnection>`, SRTP encryption (browser-default), supports up to ~4 peers before O(n²) bandwidth bites. |
| **Real-time text chat** | Hybrid: peer-to-peer `RTCDataChannel` for live messages, Postgres + CDC replication as durable fallback for offline / late-joining peers. |
| **Email/password auth** | Supabase Auth with JWT auto-refresh. A Postgres trigger auto-creates the `profiles` row on signup. |
| **Persistent rooms** | Named rooms with unique slugs, private/public flag, owner role (added by DB trigger). Members can rename a room, and everyone in the call sees it live. |
| **Invite links + guests** | 24-hour invite token, name-only join through Supabase anonymous sign-in. Restrictive RLS stops guests creating, renaming or inviting. |
| **Pre-join screen** | Camera preview, device picker, mute before entering. Falls back to audio only, with plain-language permission errors. |
| **Lobby + moderation** | Guests wait until a member admits them; members can remove guests and revoke invite links. All checked in the database. |
| **Recovery** | "Connecting" and "Reconnecting" states per tile, with ICE restart before a peer is dropped. |
| **Call layout** | Side-by-side for two, spotlight for more, pin any tile, active-speaker highlight measured locally with `AnalyserNode`. |
| **Screen sharing** | `getDisplayMedia` + `RTCRtpSender.replaceTrack` — no renegotiation needed. |
| **Mute / cam toggle** | Drives `MediaStreamTrack.enabled`; instant, no signaling. |
| **Call history** | Each join writes `call_sessions` + `call_participants` with duration tracking; recent-calls view on the lobby. |
| **Connection robustness** | Defensive channel-cache sweep on join, idempotent peer cleanup, ICE-candidate end marker skipped, DataChannel size cap (8 KB) against malicious peers. |

---

## Architecture

```
┌────────────────┐                ┌──────────────────────────────┐
│  React (Vite)  │  signaling /   │  Supabase (managed)          │
│  on Vercel     │ ──────────────▶│   - Postgres (with RLS)      │
│                │   chat persist │   - Auth (JWT)               │
│                │ ◀──────────────│   - Realtime channels        │
└──────┬─────────┘                │     (broadcast + presence)   │
       │                          └──────────────────────────────┘
       │
       │ ICE / SDP relayed via Realtime broadcast
       │
       │            STUN / TURN
       │       ┌────────────────────┐
       └─────▶ │  Google STUN       │
              │  + optional TURN   │
              └────────────────────┘
                       ▲
                       │
              media (SRTP) peer-to-peer
                       │
                       ▼
                ┌──────────────┐
                │   Browser B  │
                └──────────────┘
```

### Two-peer call sequence

```
A                        Supabase                       B
│   POST /auth/login ───▶ │                            │
│ ◀── access JWT ─────────│                            │
│                                                      │
│  channel('room:demo').subscribe()                    │
│  channel.track({ online_at })       (presence join)  │
│                         │ ─── presence sync ───▶ B   │
│ ◀── presence sync ──────│                            │
│                                                      │
│  createOffer + setLocalDescription                   │
│  broadcast('signal', {description})                  │
│                         │ ──────────▶ B              │
│                                                      │ setRemoteDescription
│                                                      │ createAnswer + setLocalDescription
│ ◀───── broadcast('signal', {description}) ─────────  │
│  setRemoteDescription                                │
│                                                      │
│  broadcast('signal', {candidate}) ×N ──────────────▶ │
│ ◀──────────────── broadcast('signal', {candidate}) ── │
│                                                      │
│ ═════════════════ SRTP media + DataChannel ═════════════════
│
│  also: supabase.from('messages').insert(...)   ──▶  DB
│        → postgres_changes event delivers to B
```

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Client | **React 19 + Vite + TypeScript** | Vite is faster than CRA, smaller bundles, modern. Strict TS catches the boring bugs. |
| Realtime signaling | **Supabase Realtime** (Phoenix channels) | Removes the need to host a Socket.IO server. Free tier covers the demo. |
| DB + Auth | **Supabase Postgres + Auth** | RLS policies live next to the data; client talks DB directly via JWT, no API layer. |
| ICE | **Google STUN + optional TURN** (e.g. Metered.ca) | STUN solves ~70% of NATs; TURN relays the rest. Both have free tiers. |
| Hosting | **Vercel** (static SPA) | Push to `main` → live in ~60s. |
| Tests | **Vitest + Testing Library + jsdom** | Same Vite pipeline; in-memory WebRTC fakes for deterministic peer simulation. |

---

## Why this project is worth reviewing

| Topic | Where to look | What's interesting |
|---|---|---|
| **Perfect Negotiation** | [`client/src/hooks/useWebRTC.ts`](client/src/hooks/useWebRTC.ts) (`handleDescription`) | Resolves SDP "glare" (simultaneous offers) without bespoke flags — polite peer rolls back, impolite ignores, both converge. Implementation follows [MDN's reference](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Perfect_negotiation). |
| **Hybrid chat** | `useWebRTC.ts` (`sendChat`, `attachDataChannel`) | DataChannel for live, Postgres + CDC for offline durability. One UI path, two transports, dedup by message id. |
| **RLS as the security layer** | [`supabase/migrations/`](supabase/migrations) | Row-level security on every table; signaling runs on private Realtime channels only room members can join; `is_room_member()` is a `SECURITY DEFINER` helper that breaks RLS recursion. |
| **Channel lifecycle** | `useWebRTC.ts` (`joinRoom`, `leaveRoom`) | Supabase JS caches channels by topic — naive `unsubscribe()` leaves stale instances. Defensive sweep + `removeChannel()` fix the `cannot add presence callbacks after subscribe()` bug. |
| **Auth + leak cleanup** | [`client/src/App.tsx`](client/src/App.tsx) (`handleSignOut`) | Sign-out mid-call closes peer connections + stops local tracks first, so the browser releases the camera. |
| **Mock-first tests** | [`client/src/test/setup.ts`](client/src/test/setup.ts) + [`mockSupabase.ts`](client/src/test/mockSupabase.ts) | Hand-built fakes for `RTCPeerConnection`, `MediaStream`, and Supabase channel + auth + query builder. Tests drive glare, ICE candidates, presence sync, postgres_changes — without a network. |

---

## Repo map

```
peerTalk/
├── client/                          # React + Vite + TS app
│   ├── src/
│   │   ├── App.tsx                  # Shell: lobby + call view + chat panel
│   │   ├── hooks/
│   │   │   ├── useAuth.ts           # Supabase Auth wrapper
│   │   │   ├── useRooms.ts          # rooms CRUD + membership
│   │   │   ├── useProfiles.ts       # user ids to display names
│   │   │   ├── useSpeaking.ts       # active-speaker detection
│   │   │   └── useWebRTC.ts         # ⭐ the WebRTC core (~600 lines)
│   │   ├── components/
│   │   │   ├── AuthGate.tsx         # gates the app behind login
│   │   │   ├── LoginForm.tsx
│   │   │   ├── SignupForm.tsx       # friendly error mapping (email/username taken)
│   │   │   ├── GuestJoin.tsx        # name-only join from an invite link
│   │   │   ├── VideoTile.tsx        # one participant tile
│   │   │   └── CallHistory.tsx      # recent-calls list with duration
│   │   ├── lib/supabase.ts          # singleton client + env guard
│   │   ├── lib/invite.ts            # invite link helpers
│   │   ├── types/database.ts        # hand-rolled Supabase row types
│   │   └── test/                    # fakes for WebRTC + Supabase
│   ├── vite.config.ts
│   ├── vitest.config.ts             # coverage thresholds enforced by `npm run coverage`
│   └── vercel.json                  # SPA rewrites that don't break /assets
├── supabase/
│   └── migrations/                  # schema, RLS, triggers, security hardening
└── README.md
```

---

## Run locally

```bash
git clone https://github.com/thelavi/peerTalk.git
cd peerTalk/client
cp .env.example .env.local           # paste VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm install
npm run dev                          # http://localhost:3000
```

For the backend: create a Supabase project (free tier), open SQL editor, run `supabase/migrations/0001_init.sql` then `0002_security_hardening.sql`, `0003_room_rename.sql`, `0004_guest_invites.sql` and `0005_lobby_and_revoke.sql`. Finally, turn off **Allow public access** under Realtime → Settings, so that only room members can join a room's signaling channel.

Guest invite links need **Allow anonymous sign-ins** turned on under Authentication. A guest who wants to keep using the app signs up for a new account; guest history does not carry over. **Confirm email** is left off for this demo.

Captcha is optional. Create a free Cloudflare Turnstile widget, put its site key in `VITE_TURNSTILE_SITE_KEY`, deploy, and only then enable captcha under Authentication → Attack Protection with the secret key.

For TURN (optional, only needed if peers sit behind symmetric NAT / corporate firewalls): sign up free at [metered.ca](https://www.metered.ca/tools/openrelay/) and paste the credentials into `.env.local`.

---

## <a name="testing"></a> Testing

```bash
npm test               # one-shot
npm run test:watch     # watch mode
npm run coverage       # generates coverage/ HTML report
```

**126 tests across 12 files** · ~93% statements, ~95% lines, ~84% branches.

Notable test patterns:

- **Hand-built WebRTC fakes** (`src/test/setup.ts`) — `FakeRTCPeerConnection` exposes `fireIce`, `fireTrack`, `fireDataChannel`, `fireConnectionState` so tests can drive any path through the negotiation state machine deterministically.
- **Glare simulation** — tests force `signalingState = "have-local-offer"` then deliver a remote offer to assert the polite peer accepts and the impolite peer drops it.
- **Postgres CDC simulation** — fake Supabase channel exposes `firePostgresInsert` to validate the de-dup + own-sender filter in `useWebRTC`.

Thresholds are enforced in `vitest.config.ts` — coverage regressions fail the test command.

---

## Known limits / future work

- **Mesh ceiling ≈ 4 peers** — bandwidth scales O(n²). Next milestone: SFU via mediasoup or LiveKit.
- **Captcha is off by default** — set `VITE_TURNSTILE_SITE_KEY` and enable it in Supabase to turn it on.
- **Call history** records one session per join, not one per call.
- **SQL policy tests** — RLS rules have no automated tests yet.
- **Friends / contacts** on the roadmap.
- **Call recording** — `MediaRecorder` → Supabase Storage on the roadmap.
- **Web push** for incoming-call alerts.
- **GitHub Actions CI** — Vitest on PR, currently runs locally only.

---

## Interview talking points (for me, in case it helps)

- Why TURN exists at all (symmetric NAT / strict corp firewalls block direct UDP).
- ICE trickling vs full-gather (latency vs cleanliness).
- DTLS-SRTP — WebRTC media encryption is non-optional.
- Glare and how Perfect Negotiation's rollback solves it.
- RLS vs backend authz: pros (no API layer, JWT auto-applied) and cons (debug policies is harder, nested checks can be slow).
- Supabase Realtime presence: built on Phoenix Channels, uses CRDTs to converge membership state.
- Why I picked mesh over SFU for this size (no media server to host, simpler signaling logic, fine ≤4 peers).

---

## About

I'm Lavi — frontend engineer. peerTalk is one of my self-directed projects to keep WebRTC, signaling, and Postgres modelling fresh.

- GitHub: [@thelavi](https://github.com/thelavi)
- LinkedIn: [`sharmalavi`](https://www.linkedin.com/in/sharmalavi/)

If you want to chat about the code or a role, please reach out.

---

## License

MIT — see [LICENSE](./LICENSE).
