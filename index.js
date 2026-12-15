require("dotenv").config();
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const roomsData = require("./rooms.json");

const app = express();
const port = process.env.PORT || 5000;
const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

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

// ---------- Middlewares ----------
app.use(
  cors({
    origin: [clientUrl],
    credentials: true,
  })
);
app.use(express.json());

// ---------- Home route ----------
app.get("/", (req, res) => {
  res.send("StudyNook server is running");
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

    await seedRooms();
  } catch (error) {
    console.log("MongoDB connection error:", error.message);
  }
}
run();

app.listen(port, () => {
  console.log(`StudyNook server is running on port ${port}`);
});
