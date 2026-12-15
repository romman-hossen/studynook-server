require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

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

async function run() {
  try {
    await client.connect();
    await client.db("admin").command({ ping: 1 });
    console.log("Connected to MongoDB (Studynook database)");
  } catch (error) {
    console.log("MongoDB connection error:", error.message);
  }
}
run();

app.listen(port, () => {
  console.log(`StudyNook server is running on port ${port}`);
});
