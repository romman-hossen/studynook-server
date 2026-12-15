# StudyNook Server

REST API for **StudyNook – Library Study Room Booking**. Built with Express 5 and MongoDB.

- **Live API:** https://studynook-server-coral.vercel.app
- **Live site:** https://studynook-client-smoky.vercel.app
- **Client repo:** https://github.com/romman-hossen/studynook-client

## Features

- JWT (signed with **jose**) stored in an **HTTP-only cookie**; `authMiddleware` verifies it on every private route and returns 401 when it is missing, invalid or expired
- Passwords hashed with **bcrypt**, **Better Auth** (Google and email sign-in, stored in MongoDB) that hands over the JWT cookie
- Room CRUD with **owner-only** edit and delete
- Search and filter with MongoDB `$regex`, `$in`, `$gte` / `$lte`
- Latest 6 rooms with `sort()` + `limit()`
- Booking **time-conflict check** (overlapping slots are rejected with 409)
- `$push` / `$pull` booking ids on the user, `$inc` room booking count
- My bookings joined with room data using `$lookup`
- Seeds 12 study rooms and a demo owner on first start

## Getting started

```bash
npm install
cp .env.example .env   # then fill in your values
npm run dev            # or: npm start
```

Demo login: `demo@studynook.com` / `Password1`

## Database (`Studynook`)

| Collection | Holds |
|---|---|
| `users` | name, email, photoURL, bcrypt password, bookings[] |
| `rooms` | name, description, image, floor, capacity {min,max}, hourlyRate, amenities[], bookingCount, owner |
| `bookings` | roomId, userId, date, startTime, endTime, totalCost, note, status |

## API

🔒 = needs the `token` cookie

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/register` | Create an account |
| POST | `/api/auth/login` | Login, sets the cookie |
| POST | `/api/auth/google` | Finish Google login, sets the cookie |
| GET | `/api/auth/me` | Current user (or `null` when logged out) |
| POST | `/api/auth/logout` | Clears the cookie |
| GET | `/api/stats` | Room, booking and user counts |
| GET | `/api/rooms/latest` | Newest 6 rooms |
| GET | `/api/rooms?search=&amenities=&minRate=&maxRate=` | All rooms with filters |
| GET | `/api/rooms/:id` | One room |
| GET 🔒 | `/api/my-rooms` | My listings |
| POST 🔒 | `/api/rooms` | Add a room |
| PUT 🔒 | `/api/rooms/:id` | Update (owner only) |
| DELETE 🔒 | `/api/rooms/:id` | Delete (owner only) |
| POST 🔒 | `/api/bookings` | Book a room (conflict check) |
| GET 🔒 | `/api/my-bookings` | My bookings with room data |
| PATCH 🔒 | `/api/bookings/:id/cancel` | Cancel my booking |

## Deploy (Vercel)

1. Import this repo in Vercel (no build settings needed – `index.js` exports the Express app).
2. Add every key from `.env.example` in **Settings → Environment Variables** (`NODE_ENV=production`, `CLIENT_URL` = the client's Vercel URL).
3. In MongoDB Atlas → Network Access, allow `0.0.0.0/0` so Vercel can connect.
