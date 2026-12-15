const express = require("express");

const app = express();
const port = 5000;

app.get("/", (req, res) => {
  res.send("StudyNook server is running");
});

app.listen(port, () => {
  console.log(`StudyNook server is running on port ${port}`);
});
