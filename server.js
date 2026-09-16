const express = require("express");
const http = require("http");
const cors = require("cors");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { Server } = require("socket.io");

const app = express();
app.use(cors());

// ---------------- File uploads (photos & videos) ----------------
const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${unique}${path.extname(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max per file
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/") || file.mimetype.startsWith("video/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image and video files are allowed"));
    }
  },
});

app.use("/uploads", express.static(uploadDir));

app.post("/upload", (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const fileType = req.file.mimetype.startsWith("video/") ? "video" : "image";
    res.json({
      url: `/uploads/${req.file.filename}`,
      type: fileType,
      name: req.file.originalname,
    });
  });
});

app.get("/", (req, res) => {
  res.send("ChatWave server is running.");
});

const server = http.createServer(app);

// Allow the React dev server (and your deployed frontend) to connect
const io = new Server(server, {
  cors: {
    origin: [
      "http://localhost:5173",
      "http://localhost:5174",
      "https://chatwave-frontend-5lfp.onrender.com",
    ],
    methods: ["GET", "POST"],
  },
  maxHttpBufferSize: 25 * 1024 * 1024,
});

// In-memory storage — resets whenever the server restarts.
// roomName -> { users: { socketId: { username } }, messages: [ {...} ] }
const rooms = {};

function getRoomUsers(roomName) {
  if (!rooms[roomName]) return [];
  return Object.values(rooms[roomName].users).map((u) => u.username);
}

io.on("connection", (socket) => {
  console.log(`Socket connected: ${socket.id}`);

  socket.on("join-room", ({ username, room }) => {
    if (!username || !room) return;

    socket.data.username = username;
    socket.data.room = room;
    socket.join(room);

    if (!rooms[room]) rooms[room] = { users: {}, messages: [] };
    rooms[room].users[socket.id] = { username };

    socket.emit("chat-history", rooms[room].messages);
    io.to(room).emit("presence-update", getRoomUsers(room));
    socket.to(room).emit("system-message", `${username} joined the room`);
  });

  socket.on("send-message", ({ text, fileUrl, fileType, fileName }) => {
    const { username, room } = socket.data;
    if (!username || !room) return;
    if ((!text || !text.trim()) && !fileUrl) return;

    const message = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      username,
      text: text && text.trim() ? text.trim() : null,
      fileUrl: fileUrl || null,
      fileType: fileType || null,
      fileName: fileName || null,
      time: new Date().toISOString(),
      deleted: false,
    };

    if (rooms[room]) {
      rooms[room].messages.push(message);
      if (rooms[room].messages.length > 200) rooms[room].messages.shift();
    }

    io.to(room).emit("new-message", message);
  });

  socket.on("delete-message", ({ messageId, forEveryone }) => {
    const { username, room } = socket.data;
    if (!username || !room || !rooms[room]) return;
    if (!forEveryone) return; // "delete for me" is handled entirely on the client

    const msg = rooms[room].messages.find((m) => m.id === messageId);
    if (!msg || msg.username !== username) return; // only the sender can delete for everyone

    msg.deleted = true;
    msg.text = null;
    msg.fileUrl = null;
    msg.fileType = null;
    msg.fileName = null;

    io.to(room).emit("message-deleted", { messageId });
  });

  socket.on("typing", () => {
    const { username, room } = socket.data;
    if (!username || !room) return;
    socket.to(room).emit("user-typing", username);
  });

  socket.on("stop-typing", () => {
    const { username, room } = socket.data;
    if (!username || !room) return;
    socket.to(room).emit("user-stop-typing", username);
  });

  socket.on("disconnect", () => {
    const { username, room } = socket.data;
    if (room && rooms[room] && rooms[room].users[socket.id]) {
      delete rooms[room].users[socket.id];
      io.to(room).emit("presence-update", getRoomUsers(room));
      if (username) {
        socket.to(room).emit("system-message", `${username} left the room`);
      }
    }
    console.log(`Socket disconnected: ${socket.id}`);
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`ChatWave server running on port ${PORT}`);
});
