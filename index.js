require("dotenv").config();
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
// jose is used to sign and verify the JWT (HS256)
const { SignJWT, jwtVerify } = require("jose");
const bcrypt = require("bcryptjs");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const roomsData = require("./rooms.json");

const app = express();
const port = process.env.PORT || 5000;
const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
// Base URL Better Auth uses for redirects and callbacks (the client URL, because
// the client proxies /api/* to this server)
const authUrl = process.env.BETTER_AUTH_URL || clientUrl;

// ---------- MongoDB connection ----------
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.rsp6gjh.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    deprecationErrors: true,
  },
});

const db = client.db("Studynook");
const usersCollection = db.collection("users");
const roomsCollection = db.collection("rooms");
const bookingsCollection = db.collection("bookings");

// ---------- Better Auth (Google login) ----------
// The frontend sends /api/* requests to this server (Next.js rewrites),
// so the Google callback URL is: BETTER_AUTH_URL/api/ba/callback/google
const hasGoogleKeys = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

// Better Auth is only used for the "Continue with Google" button.
// It is an ES module, so we load it with import() (require() fails on Vercel).
let auth = null;
let betterAuthNode = null;

async function getAuth() {
  if (auth) {
    return auth;
  }

  const { betterAuth } = await import("better-auth");
  const { mongodbAdapter } = await import("better-auth/adapters/mongodb");
  betterAuthNode = await import("better-auth/node");

  auth = betterAuth({
    database: mongodbAdapter(db, { client }),
    baseURL: authUrl,
    basePath: "/api/ba",
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [clientUrl, authUrl],
    // Better Auth can also sign users up and in with email and password.
    // Everything is saved in MongoDB (user, account and session collections).
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
    },
    // Google is turned on only when both keys are in the .env file
    socialProviders: hasGoogleKeys
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {},
  });
  return auth;
}

// Better Auth must be added BEFORE express.json()
app.all("/api/ba/*splat", async (req, res) => {
  const myAuth = await getAuth();
  return betterAuthNode.toNodeHandler(myAuth)(req, res);
});

// ---------- Middlewares ----------
app.use(
  cors({
    origin: [clientUrl],
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

// Cookie settings for the JWT token
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
};

// jose needs the secret as bytes
const jwtSecret = new TextEncoder().encode(process.env.JWT_SECRET);

// Read the JWT from the cookie. Returns the userId, or null if the token
// is missing, wrong or expired.
const getUserIdFromToken = async (token) => {
  if (!token) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, jwtSecret, { algorithms: ["HS256"] });
    return payload.userId || null;
  } catch (error) {
    return null;
  }
};

// authMiddleware: used on every private route
// Reads req.cookies.token, verifies the JWT, sets req.user = { id }
// and sends 401 Unauthorized when the token is invalid or expired.
const authMiddleware = async (req, res, next) => {
  const userId = await getUserIdFromToken(req.cookies?.token);

  if (!userId) {
    return res.status(401).send({ message: "Unauthorized access" });
  }

  req.user = { id: userId };
  next();
};

// Create a token with { userId } and save it in the HTTP-only cookie
const sendTokenCookie = async (res, user) => {
  const token = await new SignJWT({ userId: user._id.toString() })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(jwtSecret);

  res.cookie("token", token, {
    ...cookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
};

// Never send the password to the frontend
const getPublicUser = (user) => {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    photoURL: user.photoURL,
  };
};

// ---------- Home route ----------
app.get("/", (req, res) => {
  res.send("StudyNook server is running");
});

// Password rule: 6+ characters, one uppercase, one lowercase
const isStrongPassword = (password) => {
  return password.length >= 6 && /[A-Z]/.test(password) && /[a-z]/.test(password);
};

// Today's date as "YYYY-MM-DD"
const getToday = () => {
  return new Date().toISOString().slice(0, 10);
};

// Simple email check: something@something.something
const isValidEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

// Only these amenities can be saved on a room
const ALLOWED_AMENITIES = [
  "Whiteboard",
  "Projector",
  "Wi-Fi",
  "Power Outlets",
  "Quiet Zone",
  "Air Conditioning",
];

// Room form fields -> room object for the database
const getRoomFromBody = (body) => {
  const amenities = Array.isArray(body.amenities) ? body.amenities : [];

  return {
    name: String(body.name || "").trim(),
    description: String(body.description || "").trim(),
    image: String(body.image || "").trim(),
    floor: String(body.floor || "").trim(),
    capacity: {
      min: Number(body.capacity?.min),
      max: Number(body.capacity?.max),
    },
    hourlyRate: Number(body.hourlyRate),
    amenities: amenities.filter((item) => ALLOWED_AMENITIES.includes(item)),
  };
};

// Returns an error message, or "" when the room is OK
const checkRoom = (room) => {
  if (!room.name || !room.description || !room.image || !room.floor) {
    return "Please fill in all required fields";
  }
  if (room.name.length > 80) {
    return "Room name is too long (max 80 characters)";
  }
  if (room.description.length < 20 || room.description.length > 1000) {
    return "Description must be 20 to 1000 characters";
  }
  if (!room.image.startsWith("http://") && !room.image.startsWith("https://")) {
    return "Image URL must start with http:// or https://";
  }
  if (!(room.capacity.min >= 1) || !(room.capacity.max >= room.capacity.min) || room.capacity.max > 100) {
    return "Capacity must be between 1 and 100, and max must not be less than min";
  }
  if (!(room.hourlyRate >= 1) || room.hourlyRate > 1000) {
    return "Hourly rate must be between $1 and $1000";
  }
  return "";
};

// ===============================
// AUTH ROUTES
// ===============================

// Register with email and password (does not log in)
app.post("/api/auth/register", async (req, res) => {
  const { name, email, photoURL, password } = req.body;

  if (!name || !email || !photoURL || !password) {
    return res.status(400).send({ message: "All fields are required" });
  }

  const userEmail = email.trim().toLowerCase();
  if (!isValidEmail(userEmail)) {
    return res.status(400).send({ message: "Please enter a valid email address" });
  }

  if (!isStrongPassword(password)) {
    return res.status(400).send({
      message: "Password needs 6+ characters, one uppercase and one lowercase letter",
    });
  }

  const existingUser = await usersCollection.findOne({ email: userEmail });
  if (existingUser) {
    return res.status(400).send({ message: "This email is already registered" });
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const newUser = {
    name: name.trim(),
    email: userEmail,
    photoURL: photoURL.trim(),
    password: hashedPassword,
    provider: "email",
    bookings: [],
    createdAt: new Date(),
  };

  await usersCollection.insertOne(newUser);
  res.status(201).send({ message: "Registration successful! Please login." });
});

// Login with email and password
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).send({ message: "Email and password are required" });
  }

  const user = await usersCollection.findOne({ email: email.trim().toLowerCase() });

  // Google users have no password
  if (!user || !user.password) {
    return res.status(401).send({ message: "Invalid email or password" });
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    return res.status(401).send({ message: "Invalid email or password" });
  }

  await sendTokenCookie(res, user);
  res.send({ message: "Login successful", user: getPublicUser(user) });
});

// Get the logged in user (used when the page reloads)
// A visitor who is not logged in gets { user: null } instead of a 401 error,
// so the browser console stays clean on every page load.
app.get("/api/auth/me", async (req, res) => {
  const userId = await getUserIdFromToken(req.cookies?.token);
  if (!userId) {
    // remove a broken or expired cookie
    if (req.cookies?.token) {
      res.clearCookie("token", cookieOptions);
    }
    return res.send({ user: null });
  }

  const user = await usersCollection.findOne({ _id: new ObjectId(userId) });
  res.send({ user: user ? getPublicUser(user) : null });
});

// Better Auth login (Google or email): Better Auth already checked the user,
// now we give our own JWT cookie so every private route uses authMiddleware
app.post("/api/auth/google", async (req, res) => {
  const myAuth = await getAuth();
  const session = await myAuth.api.getSession({
    headers: betterAuthNode.fromNodeHeaders(req.headers),
  });

  if (!session) {
    return res.status(401).send({ message: "Google login failed. Please try again." });
  }

  const googleUser = session.user;
  const userEmail = googleUser.email.toLowerCase();

  let user = await usersCollection.findOne({ email: userEmail });

  // First time with Better Auth -> create the user in our users collection
  if (!user) {
    const newUser = {
      name: googleUser.name,
      email: userEmail,
      photoURL: googleUser.image || "",
      provider: "better-auth",
      bookings: [],
      createdAt: new Date(),
    };
    const result = await usersCollection.insertOne(newUser);
    user = { ...newUser, _id: result.insertedId };
  }

  await sendTokenCookie(res, user);
  res.send({ message: "Login successful", user: getPublicUser(user) });
});

// Logout: remove our token and the Better Auth cookies
app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("token", cookieOptions);
  res.clearCookie("better-auth.session_token");
  res.clearCookie("better-auth.session_data");
  res.clearCookie("__Secure-better-auth.session_token", { secure: true });
  res.clearCookie("__Secure-better-auth.session_data", { secure: true });
  res.send({ message: "Logged out successfully" });
});

// ===============================
// STATS ROUTE (home page numbers)
// ===============================
app.get("/api/stats", async (req, res) => {
  const rooms = await roomsCollection.countDocuments();
  const bookings = await bookingsCollection.countDocuments({ status: "confirmed" });
  const users = await usersCollection.countDocuments();
  res.send({ rooms, bookings, users });
});

// ===============================
// ROOM ROUTES
// ===============================

// Latest 6 rooms for the home page
app.get("/api/rooms/latest", async (req, res) => {
  const rooms = await roomsCollection.find().sort({ createdAt: -1 }).limit(6).toArray();
  res.send(rooms);
});

// All rooms with search and filters
// Example: /api/rooms?search=pod&amenities=Wi-Fi,Projector&minRate=4&maxRate=10
app.get("/api/rooms", async (req, res) => {
  const { search, amenities, minRate, maxRate } = req.query;
  const query = {};

  // Search by room name ($regex)
  if (search) {
    // escape special characters like ( ) . * so the regex does not break
    const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.name = { $regex: safeSearch, $options: "i" };
  }

  // Filter by amenities ($in)
  if (amenities) {
    const amenityList = amenities.split(",");
    query.amenities = { $in: amenityList };
  }

  // Filter by hourly rate ($gte / $lte)
  if (minRate || maxRate) {
    query.hourlyRate = {};
    if (minRate) query.hourlyRate.$gte = Number(minRate);
    if (maxRate) query.hourlyRate.$lte = Number(maxRate);
  }

  const rooms = await roomsCollection.find(query).sort({ createdAt: -1 }).toArray();
  res.send(rooms);
});

// One room by id
app.get("/api/rooms/:id", async (req, res) => {
  const id = req.params.id;

  if (!ObjectId.isValid(id)) {
    return res.status(404).send({ message: "Room not found" });
  }

  const room = await roomsCollection.findOne({ _id: new ObjectId(id) });
  if (!room) {
    return res.status(404).send({ message: "Room not found" });
  }

  res.send(room);
});

// Rooms of the logged in user (My Listings)
app.get("/api/my-rooms", authMiddleware, async (req, res) => {
  const rooms = await roomsCollection
    .find({ ownerId: req.user.id })
    .sort({ createdAt: -1 })
    .toArray();
  res.send(rooms);
});

// Add a new room (the logged in user becomes the owner)
app.post("/api/rooms", authMiddleware, async (req, res) => {
  const room = getRoomFromBody(req.body);

  const errorMessage = checkRoom(room);
  if (errorMessage) {
    return res.status(400).send({ message: errorMessage });
  }

  const owner = await usersCollection.findOne({ _id: new ObjectId(req.user.id) });
  if (!owner) {
    return res.status(401).send({ message: "Unauthorized access" });
  }

  const newRoom = {
    ...room,
    bookingCount: 0,
    ownerId: req.user.id,
    ownerName: owner.name,
    ownerEmail: owner.email,
    createdAt: new Date(),
  };

  const result = await roomsCollection.insertOne(newRoom);
  res.status(201).send({ message: "Room added successfully", insertedId: result.insertedId });
});

// Update a room (owner only)
app.put("/api/rooms/:id", authMiddleware, async (req, res) => {
  const id = req.params.id;

  if (!ObjectId.isValid(id)) {
    return res.status(404).send({ message: "Room not found" });
  }

  const room = await roomsCollection.findOne({ _id: new ObjectId(id) });
  if (!room) {
    return res.status(404).send({ message: "Room not found" });
  }

  // Only the owner can edit
  if (room.ownerId !== req.user.id) {
    return res.status(403).send({ message: "You can only edit your own rooms" });
  }

  const updatedRoom = getRoomFromBody(req.body);

  // If no new image is given, keep the old one
  if (!updatedRoom.image) {
    updatedRoom.image = room.image;
  }

  const errorMessage = checkRoom(updatedRoom);
  if (errorMessage) {
    return res.status(400).send({ message: errorMessage });
  }

  await roomsCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: { ...updatedRoom, updatedAt: new Date() } }
  );

  const savedRoom = await roomsCollection.findOne({ _id: new ObjectId(id) });
  res.send({ message: "Room updated successfully", room: savedRoom });
});

// Delete a room (owner only)
app.delete("/api/rooms/:id", authMiddleware, async (req, res) => {
  const id = req.params.id;

  if (!ObjectId.isValid(id)) {
    return res.status(404).send({ message: "Room not found" });
  }

  const room = await roomsCollection.findOne({ _id: new ObjectId(id) });
  if (!room) {
    return res.status(404).send({ message: "Room not found" });
  }

  // Only the owner can delete
  if (room.ownerId !== req.user.id) {
    return res.status(403).send({ message: "You can only delete your own rooms" });
  }

  // Remove this room's booking ids from every user ($pull)
  const roomBookings = await bookingsCollection.find({ roomId: id }).toArray();
  const bookingIds = roomBookings.map((booking) => booking._id.toString());

  if (bookingIds.length > 0) {
    await usersCollection.updateMany({}, { $pull: { bookings: { $in: bookingIds } } });
    await bookingsCollection.deleteMany({ roomId: id });
  }

  await roomsCollection.deleteOne({ _id: new ObjectId(id) });
  res.send({ message: "Room deleted successfully" });
});

// ===============================
// BOOKING ROUTES
// ===============================

// Book a room
app.post("/api/bookings", authMiddleware, async (req, res) => {
  const { roomId, date, startTime, endTime, note } = req.body;

  if (!roomId || !date || !startTime || !endTime) {
    return res.status(400).send({ message: "Date, start time and end time are required" });
  }

  // date must look like 2026-12-20 and times like 09:00
  const timePattern = /^\d{2}:00$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !timePattern.test(startTime) || !timePattern.test(endTime)) {
    return res.status(400).send({ message: "Invalid date or time format" });
  }

  if (note && String(note).length > 300) {
    return res.status(400).send({ message: "Special note is too long (max 300 characters)" });
  }

  if (!ObjectId.isValid(roomId)) {
    return res.status(404).send({ message: "Room not found" });
  }

  const room = await roomsCollection.findOne({ _id: new ObjectId(roomId) });
  if (!room) {
    return res.status(404).send({ message: "Room not found" });
  }

  // "09:00" -> 9
  const startHour = parseInt(startTime);
  const endHour = parseInt(endTime);

  if (startHour < 8 || endHour > 20 || endHour <= startHour) {
    return res.status(400).send({ message: "Please choose a valid time between 08:00 and 20:00" });
  }

  if (date < getToday()) {
    return res.status(400).send({ message: "Booking date cannot be in the past" });
  }

  // Conflict check: is there a confirmed booking that overlaps this time?
  // Two bookings overlap when: oldStart < newEnd AND oldEnd > newStart
  const conflict = await bookingsCollection.findOne({
    roomId: roomId,
    date: date,
    status: "confirmed",
    startHour: { $lt: endHour },
    endHour: { $gt: startHour },
  });

  if (conflict) {
    return res.status(409).send({
      message: `This room is already booked from ${conflict.startTime} to ${conflict.endTime} on that day`,
    });
  }

  const user = await usersCollection.findOne({ _id: new ObjectId(req.user.id) });

  const newBooking = {
    roomId: roomId,
    roomName: room.name,
    userId: req.user.id,
    userName: user?.name || "",
    userEmail: user?.email || "",
    date: date,
    startTime: startTime,
    endTime: endTime,
    startHour: startHour,
    endHour: endHour,
    totalCost: (endHour - startHour) * room.hourlyRate,
    note: note ? String(note).trim() : "",
    status: "confirmed",
    createdAt: new Date(),
  };

  const result = await bookingsCollection.insertOne(newBooking);
  const bookingId = result.insertedId.toString();

  // Room booking count +1 ($inc)
  await roomsCollection.updateOne({ _id: new ObjectId(roomId) }, { $inc: { bookingCount: 1 } });

  // Save booking id in the user's bookings array ($push)
  await usersCollection.updateOne(
    { _id: new ObjectId(req.user.id) },
    { $push: { bookings: bookingId } }
  );

  res.status(201).send({ message: "Room booked successfully!", insertedId: bookingId });
});

// My bookings with room data (name, image, floor)
app.get("/api/my-bookings", authMiddleware, async (req, res) => {
  const bookings = await bookingsCollection
    .aggregate([
      { $match: { userId: req.user.id } },
      { $addFields: { roomObjectId: { $toObjectId: "$roomId" } } },
      {
        $lookup: {
          from: "rooms",
          localField: "roomObjectId",
          foreignField: "_id",
          as: "room",
        },
      },
      { $unwind: { path: "$room", preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          roomName: { $ifNull: ["$room.name", "$roomName"] },
          roomImage: "$room.image",
          floor: "$room.floor",
        },
      },
      { $project: { room: 0, roomObjectId: 0 } },
      { $sort: { date: -1, startHour: -1 } },
    ])
    .toArray();

  res.send(bookings);
});

// Cancel a booking
app.patch("/api/bookings/:id/cancel", authMiddleware, async (req, res) => {
  const id = req.params.id;

  if (!ObjectId.isValid(id)) {
    return res.status(404).send({ message: "Booking not found" });
  }

  const booking = await bookingsCollection.findOne({ _id: new ObjectId(id) });
  if (!booking) {
    return res.status(404).send({ message: "Booking not found" });
  }

  // Only the person who booked can cancel
  if (booking.userId !== req.user.id) {
    return res.status(403).send({ message: "You can only cancel your own bookings" });
  }

  if (booking.status === "cancelled") {
    return res.status(400).send({ message: "This booking is already cancelled" });
  }

  if (booking.date < getToday()) {
    return res.status(400).send({ message: "Past bookings cannot be cancelled" });
  }

  await bookingsCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: { status: "cancelled", cancelledAt: new Date() } }
  );

  // Remove booking id from the user's bookings array ($pull)
  await usersCollection.updateOne(
    { _id: new ObjectId(req.user.id) },
    { $pull: { bookings: id } }
  );

  // Room booking count -1 ($inc)
  if (ObjectId.isValid(booking.roomId)) {
    await roomsCollection.updateOne(
      { _id: new ObjectId(booking.roomId) },
      { $inc: { bookingCount: -1 } }
    );
  }

  res.send({ message: "Booking cancelled" });
});

// ---------- Unknown routes ----------
app.use((req, res) => {
  res.status(404).send({ message: "Route not found" });
});

// ---------- Error handler ----------
// Express 5 sends any error from an async route here
app.use((error, req, res, next) => {
  // broken JSON in the request body
  if (error.type === "entity.parse.failed") {
    return res.status(400).send({ message: "Invalid JSON data" });
  }
  console.log("Server error:", error.message);
  res.status(500).send({ message: "Something went wrong. Please try again." });
});

// ===============================
// Insert the room cards into the database the first time
// ===============================
async function seedRooms() {
  const roomCount = await roomsCollection.countDocuments();
  if (roomCount > 0) {
    return;
  }

  // Demo owner account (same as the README demo login)
  let demoUser = await usersCollection.findOne({ email: "demo@studynook.com" });
  if (!demoUser) {
    const newDemoUser = {
      name: "StudyNook Operations",
      email: "demo@studynook.com",
      photoURL: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80",
      password: await bcrypt.hash("Password1", 10),
      provider: "email",
      bookings: [],
      createdAt: new Date(),
    };
    const result = await usersCollection.insertOne(newDemoUser);
    demoUser = { ...newDemoUser, _id: result.insertedId };
  }

  // Every seed room starts with 0 bookings and belongs to the demo user
  const roomsToInsert = roomsData.map((room) => {
    return {
      ...room,
      bookingCount: 0,
      ownerId: demoUser._id.toString(),
      ownerName: demoUser.name,
      ownerEmail: demoUser.email,
      createdAt: new Date(room.createdAt),
    };
  });

  await roomsCollection.insertMany(roomsToInsert);
  console.log(`${roomsToInsert.length} rooms inserted into Studynook`);
}

async function run() {
  try {
    await client.connect();
    await client.db("admin").command({ ping: 1 });
    console.log("Connected to MongoDB (Studynook database)");

    // One account per email (also safe if two people sign up at the same time)
    await usersCollection.createIndex({ email: 1 }, { unique: true });

    await seedRooms();
  } catch (error) {
    console.log("MongoDB connection error:", error.message);
  }
}
run();

// On Vercel the app is run for us, so we only listen on a port locally
if (!process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`StudyNook server is running on port ${port}`);
  });
}

// Vercel uses this exported app
module.exports = app;
