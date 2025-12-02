// server.js
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const CryptoJS = require("crypto-js");
const { v4: uuidv4 } = require("uuid");

const {
  AES_KEY,
  JWT_SECRET
} = require("./config");

const {
  storeEncryptedJson,
  getEncryptedJson
} = require("./ipfsClient");

const {
  getUsers,
  getCitizens,
  getUpdateRequests,
  getUpdateHistory,
  save
} = require("./datastore");

const app = express();
app.use(cors());
app.use(express.json());

// ---------- Helper ----------
function generateCitizenId(citizens) {
  const n = citizens.length + 1;
  return "C-" + String(n).padStart(4, "0");
}

function generateRequestId(updateRequests) {
  const n = updateRequests.length + 1;
  return "U-" + String(n).padStart(4, "0");
}

function generateHistoryId(history) {
  const n = history.length + 1;
  return "H-" + String(n).padStart(4, "0");
}

function fieldCategory(field) {
  if (field === "mobile" || field === "address") return "SIMPLE";
  return "COMPLEX";
}

// ---------- Auth Middleware ----------
function auth(requiredRoles = []) {
  return (req, res, next) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.replace("Bearer ", "");
    if (!token) {
      return res.status(401).json({ error: "No token" });
    }
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
      if (requiredRoles.length && !requiredRoles.includes(decoded.role)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      next();
    } catch (e) {
      return res.status(401).json({ error: "Invalid token" });
    }
  };
}

// ---------- 1. AUTH ----------
app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body;
  const users = getUsers();
  const user = users.find(u => u.id === username && u.password === password);
  if (!user) {
    return res.status(401).json({ error: "Invalid username or password" });
  }
  const token = jwt.sign(
    { id: user.id, role: user.role },
    JWT_SECRET,
    { expiresIn: "2h" }
  );
  return res.json({ token, role: user.role, username: user.id });
});

// ---------- 2. ADMIN: CREATE SUBSTATION ----------
app.post("/api/admin/substations", auth(["admin"]), (req, res) => {
  const { username, password } = req.body;
  const users = getUsers();
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password required" });
  }
  if (users.find(u => u.id === username)) {
    return res.status(400).json({ error: "Username already exists" });
  }
  users.push({
    id: username,
    password,
    role: "substation",
    createdAt: new Date().toISOString()
  });
  save();
  res.json({ message: "Substation created" });
});

app.get("/api/admin/substations", auth(["admin"]), (req, res) => {
  const users = getUsers().filter(u => u.role === "substation");
  res.json(users);
});

// ---------- 3. SUBSTATION: NEW CITIZEN ----------
app.post("/api/substation/citizens", auth(["substation"]), async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      dob,
      father,
      mother,
      mobile,
      address
    } = req.body;

    if (!firstName || !lastName || !dob || !father || !mother || !mobile || !address) {
      return res.status(400).json({ error: "All fields required" });
    }

    if (!/^01\d{9}$/.test(mobile)) {
      return res.status(400).json({ error: "Invalid mobile format" });
    }

    const citizens = getCitizens();

    // plain JSON
    const plain = {
      firstName,
      lastName,
      dob,
      father,
      mother,
      mobile,
      address
    };

    // AES encrypt
    const encrypted = CryptoJS.AES.encrypt(
      JSON.stringify(plain),
      AES_KEY
    ).toString();

    // store on IPFS as {encrypted: "..."}
    const cid = await storeEncryptedJson({ encrypted });

    const citizenId = generateCitizenId(citizens);

    citizens.push({
      id: citizenId,
      ipfsCid: cid,
      status: "PENDING",
      createdBy: req.user.id,
      username: null,
      createdAt: new Date().toISOString()
    });

    save();

    res.json({
      message: "Citizen submitted & stored on IPFS",
      citizenId,
      ipfsCid: cid
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- 4. ADMIN: PENDING CITIZENS ----------
app.get("/api/admin/citizens/pending", auth(["admin"]), async (req, res) => {
  const citizens = getCitizens().filter(c => c.status !== "APPROVED");
  res.json(citizens);
});

// helper: decrypt citizen from IPFS
async function decryptCitizenFromIpfs(citizen) {
  const data = await getEncryptedJson(citizen.ipfsCid);
  const cipherText = data.encrypted;
  const bytes = CryptoJS.AES.decrypt(cipherText, AES_KEY);
  const plain = bytes.toString(CryptoJS.enc.Utf8);
  if (!plain) return null;
  return JSON.parse(plain);
}

// ---------- 5. ADMIN: VIEW CITIZEN DETAILS (WITH HISTORY) ----------
app.get("/api/admin/citizens/:id", auth(["admin"]), async (req, res) => {
  try {
    const citizens = getCitizens();
    const history = getUpdateHistory();
    const citizen = citizens.find(c => c.id === req.params.id);
    if (!citizen) return res.status(404).json({ error: "Not found" });

    const data = await decryptCitizenFromIpfs(citizen);
    const relatedHist = history.filter(h => h.citizenId === citizen.id);

    res.json({
      citizen,
      data,
      history: relatedHist
    });
  } catch (e) {
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- 6. ADMIN: APPROVE CITIZEN ----------
app.post("/api/admin/citizens/:id/approve", auth(["admin"]), async (req, res) => {
  try {
    const citizens = getCitizens();
    const users = getUsers();
    const citizen = citizens.find(c => c.id === req.params.id);
    if (!citizen) return res.status(404).json({ error: "Not found" });

    const data = await decryptCitizenFromIpfs(citizen);
    if (!data) return res.status(500).json({ error: "Cannot decrypt" });

    const username = data.mobile;
    const password = data.mobile;

    if (!users.find(u => u.id === username)) {
      users.push({
        id: username,
        password,
        role: "citizen",
        createdAt: new Date().toISOString()
      });
    }

    citizen.status = "APPROVED";
    citizen.username = username;
    citizen.approvedAt = new Date().toISOString();
    save();

    res.json({
      message: "Citizen approved & user account created",
      loginId: username,
      initialPassword: password,
      ipfsCid: citizen.ipfsCid
    });
  } catch (e) {
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- 7. CITIZEN: CREATE UPDATE REQUEST ----------
app.post("/api/citizen/updates", auth(["citizen"]), async (req, res) => {
  try {
    const updateRequests = getUpdateRequests();
    const citizens = getCitizens();
    const user = req.user;

    const citizen = citizens.find(
      c => c.username === user.id && c.status === "APPROVED"
    );
    if (!citizen) {
      return res.status(400).json({ error: "Citizen record not found" });
    }

    const currentData = await decryptCitizenFromIpfs(citizen);
    if (!currentData) return res.status(500).json({ error: "Decrypt error" });

    const requested = req.body; // { firstName?, lastName?, ... }
    const fields = [];

    ["firstName","lastName","dob","father","mother","mobile","address"].forEach(f => {
      if (Object.prototype.hasOwnProperty.call(requested, f)) {
        const oldVal = currentData[f] || "";
        const newVal = (requested[f] || "").trim();
        if (!newVal || newVal === oldVal) return;
        const cat = fieldCategory(f);
        fields.push({
          field: f,
          oldValue: oldVal,
          newValue: newVal,
          category: cat
        });
      }
    });

    if (!fields.length) {
      return res.status(400).json({ error: "No valid fields to update" });
    }

    const overallCategory = fields.some(f => f.category === "COMPLEX")
      ? "COMPLEX"
      : "SIMPLE";

    const status =
      overallCategory === "SIMPLE"
        ? "ADMIN_PENDING_SIMPLE"
        : "ADMIN_PENDING_COMPLEX";

    const reqId = generateRequestId(updateRequests);

    updateRequests.push({
      id: reqId,
      citizenId: citizen.id,
      citizenUsername: user.id,
      fields,
      overallCategory,
      status,
      substationId: null,
      createdAt: new Date().toISOString(),
      updatedAt: null
    });
    save();

    res.json({
      message: "Update request created",
      requestId: reqId,
      category: overallCategory,
      status
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- 8. ADMIN: VIEW RUNNING UPDATE REQUESTS ----------
app.get("/api/admin/updates/running", auth(["admin"]), (req, res) => {
  const updates = getUpdateRequests().filter(
    r => !["ADMIN_FINAL_APPROVED","ADMIN_FINAL_REJECTED","SUB_REJECTED"].includes(r.status)
  );
  res.json(updates);
});

// ---------- 9. ADMIN: SEND COMPLEX TO SUBSTATION ----------
app.post("/api/admin/updates/:id/send-to-substation", auth(["admin"]), (req, res) => {
  const { substationId } = req.body;
  const updates = getUpdateRequests();
  const users = getUsers();

  const r = updates.find(u => u.id === req.params.id);
  if (!r) return res.status(404).json({ error: "Request not found" });
  if (r.overallCategory !== "COMPLEX") {
    return res.status(400).json({ error: "Only complex requests allowed" });
  }

  const sub = users.find(u => u.id === substationId && u.role === "substation");
  if (!sub) return res.status(400).json({ error: "Substation not found" });

  r.substationId = substationId;
  r.status = "SENT_TO_SUBSTATION";
  r.updatedAt = new Date().toISOString();
  save();

  res.json({ message: "Sent to substation", requestId: r.id });
});

// ---------- 10. SUBSTATION: LIST ASSIGNED UPDATES ----------
app.get("/api/substation/updates/assigned", auth(["substation"]), (req, res) => {
  const updates = getUpdateRequests().filter(
    r => r.substationId === req.user.id && r.status === "SENT_TO_SUBSTATION"
  );
  res.json(updates);
});

// ---------- 11. SUBSTATION: APPROVE/REJECT ----------
app.post("/api/substation/updates/:id/verify", auth(["substation"]), (req, res) => {
  const { decision } = req.body; // "approve" or "reject"
  const updates = getUpdateRequests();
  const r = updates.find(u => u.id === req.params.id);
  if (!r) return res.status(404).json({ error: "Request not found" });
  if (r.substationId !== req.user.id) {
    return res.status(403).json({ error: "Not your request" });
  }
  if (r.status !== "SENT_TO_SUBSTATION") {
    return res.status(400).json({ error: "Invalid status" });
  }

  if (decision === "approve") {
    r.status = "SUB_APPROVED";
  } else {
    r.status = "SUB_REJECTED";
  }
  r.updatedAt = new Date().toISOString();
  save();

  res.json({ message: "Verification done", status: r.status });
});

// ---------- 12. ADMIN: FINAL APPROVE / REJECT UPDATE ----------
app.post("/api/admin/updates/:id/final", auth(["admin"]), async (req, res) => {
  try {
    const { decision } = req.body; // "approve" or "reject"
    const updates = getUpdateRequests();
    const citizens = getCitizens();
    const history = getUpdateHistory();

    const r = updates.find(u => u.id === req.params.id);
    if (!r) return res.status(404).json({ error: "Request not found" });

    if (decision === "reject") {
      r.status = "ADMIN_FINAL_REJECTED";
      r.updatedAt = new Date().toISOString();
      save();
      return res.json({ message: "Update rejected" });
    }

    // approve path
    const citizen = citizens.find(c => c.id === r.citizenId);
    if (!citizen) {
      return res.status(404).json({ error: "Citizen not found" });
    }

    // get current encrypted blob from IPFS
    const oldEncryptedObj = await getEncryptedJson(citizen.ipfsCid);
    const bytes = CryptoJS.AES.decrypt(oldEncryptedObj.encrypted, AES_KEY);
    const oldPlainStr = bytes.toString(CryptoJS.enc.Utf8);
    if (!oldPlainStr) return res.status(500).json({ error: "Decrypt error" });
    const oldPlain = JSON.parse(oldPlainStr);

    // apply changes
    r.fields.forEach(f => {
      oldPlain[f.field] = f.newValue;
    });

    const newEncryptedStr = CryptoJS.AES.encrypt(
      JSON.stringify(oldPlain),
      AES_KEY
    ).toString();

    const newIpfsCid = await storeEncryptedJson({ encrypted: newEncryptedStr });

    // write history per field
    r.fields.forEach(f => {
      const histId = generateHistoryId(history);
      history.push({
        id: histId,
        updateRequestId: r.id,
        citizenId: r.citizenId,
        citizenUsername: r.citizenUsername,
        field: f.field,
        oldValue: f.oldValue,
        newValue: f.newValue,
        category: f.category,
        oldEncryptedCid: citizen.ipfsCid,
        newEncryptedCid: newIpfsCid,
        adminId: req.user.id,
        substationId: r.substationId,
        updatedAt: new Date().toISOString()
      });
    });

    citizen.ipfsCid = newIpfsCid;
    citizen.updatedAt = new Date().toISOString();

    r.status = "ADMIN_FINAL_APPROVED";
    r.updatedAt = new Date().toISOString();

    save();

    res.json({
      message: "Update approved and stored on IPFS",
      requestId: r.id,
      newIpfsCid
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- 13. PYTHON REPORT PROXY (optional) ----------
app.post("/api/reports/summary", auth(["admin"]), async (req, res) => {
  // এখানে চাইলে Python সার্ভিসে HTTP call করে summary আনতে পারো
  // এখন demo হিসেবে শুধু local summary ফেরত দিচ্ছি
  const updates = getUpdateRequests();
  const summary = {
    totalRequests: updates.length,
    simpleRequests: updates.filter(u => u.overallCategory === "SIMPLE").length,
    complexRequests: updates.filter(u => u.overallCategory === "COMPLEX").length,
    approved: updates.filter(u => u.status === "ADMIN_FINAL_APPROVED").length,
    rejected:
      updates.filter(u =>
        ["ADMIN_FINAL_REJECTED", "SUB_REJECTED"].includes(u.status)
      ).length
  };
  res.json(summary);
});

// ---------- START SERVER ----------
const PORT = 4000;
app.listen(PORT, () => {
  console.log("Smart NID backend running on port", PORT);
});
