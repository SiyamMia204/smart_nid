// datastore.js
const fs = require("fs");
const path = require("path");

const DB_FILE = path.join(__dirname, "db.json");

const initialData = {
  users: [
    {
      id: "admin",
      password: "admin",
      role: "admin",
      createdAt: new Date().toISOString()
    }
  ],
  citizens: [],
  updateRequests: [],
  updateHistory: []
};

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2));
    return JSON.parse(JSON.stringify(initialData));
  }
  const txt = fs.readFileSync(DB_FILE, "utf8");
  try {
    return JSON.parse(txt);
  } catch {
    return JSON.parse(JSON.stringify(initialData));
  }
}

let db = loadDb();

function saveDb() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

module.exports = {
  getUsers: () => db.users,
  getCitizens: () => db.citizens,
  getUpdateRequests: () => db.updateRequests,
  getUpdateHistory: () => db.updateHistory,
  save: saveDb
};
