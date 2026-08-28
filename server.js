const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

const app = express();
app.use(cors());

app.get("/", (req, res) => {
  res.send("ChatWave server is running.");
});

const server = http.createServer(app);

// Allow the React dev server (and later, your deployed frontend) to connect
const io = new Server(server, {
  cors: {
    origin: ["http://localhost:5173", "http://localhost:5174", "https://chatwave-frontend-5lfp.onrender.com"],
    methods: ["GET", "POST"],
  },
});

// In-memory storage — resets whenever the server restarts.
// roomName -> { users: { socketId: { username } }, messages: [ { id, username, text, time } ] }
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

    // Send recent chat history only to the person who just joined
    socket.emit("chat-history", rooms[room].messages);

    // Tell everyone in the room who's online now
    io.to(room).emit("presence-update", getRoomUsers(room));

    // Let others know someone joined (not the joiner themselves)
    socket.to(room).emit("system-message", `${username} joined the room`);
  });

  socket.on("send-message", (text) => {
    const { username, room } = socket.data;
    if (!username || !room || !text || !text.trim()) return;

    const message = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      username,
      text: text.trim(),
      time: new Date().toISOString(),
    };

    if (rooms[room]) {
      rooms[room].messages.push(message);
      // keep only the last 100 messages per room in memory
      if (rooms[room].messages.length > 100) rooms[room].messages.shift();
    }

    io.to(room).emit("new-message", message);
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
