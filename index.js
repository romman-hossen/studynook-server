require("dotenv").config();
const express = require("express");
const cors = require("cors");

const app = express();
const port = process.env.PORT || 5000;
const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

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

app.listen(port, () => {
  console.log(`StudyNook server is running on port ${port}`);
});
