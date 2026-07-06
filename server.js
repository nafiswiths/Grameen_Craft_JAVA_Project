import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs/promises";
import pg from "pg";
import { createServer as createViteServer } from "vite";
import axios from "axios";

const { Pool } = pg;

const app = express();
const PORT = 3000;

// Enable JSON request body parsing
app.use(express.json());

// In-Memory Database Fallback Store
const inMemoryDb = {
  users: [
    { email: "sajid@dhaka.com", name: "Sajid Ahmed", phone: "+8801712345678", address: "House 45, Road 12, Dhanmondi", district: "Dhaka", role: "buyer", password: "password123" },
    { email: "rahima@jamalpur.org", name: "Rahima Begum", phone: "+8801987654321", address: "Katha Palli, Melandaha", district: "Jamalpur", role: "seller", password: "password123" },
    { email: "admin@grameencraft.org", name: "GrameenCraft Admin", phone: "+8801700000000", address: "GrameenCraft Headquarters, Mirpur", district: "Dhaka", role: "admin", password: "adminpassword" }
  ],
  artisans: [],
  products: [],
  orders: [
    { id: "ORD-9281", date: "June 12, 2026", itemsCount: 1, total: 4500.00, status: "Shipped", productName: "Traditional Jamalpur Nakshi Katha", userEmail: "sajid@dhaka.com" }
  ]
};

// Database Connection Settings
let pool = null;
let usePostgres = false;
let dbError = null;

const dbUrl = process.env.DATABASE_URL;

if (dbUrl && dbUrl.trim() !== "") {
  try {
    let cleanDbUrl = dbUrl;
    // Strip user brackets if they exist from standard cloud SQL mappings
    if (cleanDbUrl.includes(":[") && cleanDbUrl.includes("]@")) {
      cleanDbUrl = cleanDbUrl.replace(":[", ":").replace("]@", "@");
    }

    pool = new Pool({
      connectionString: cleanDbUrl,
      ssl: cleanDbUrl.includes("sslmode=no") ? false : { rejectUnauthorized: false }
    });

    usePostgres = true;
    console.log("Database URL configured, PostgreSQL pool initialized.");
  } catch (err) {
    dbError = err.message;
    console.error("Failed to initialize PG pool:", err.message);
  }
} else {
  console.log("DATABASE_URL is not set. Operating in fallback offline-friendly mode.");
}

// Database and fallbacks initialization
async function initDb() {
  // Load local JSON seed files as a backup/source
  try {
    const artisansPath = path.join(process.cwd(), "backend/src/main/resources/artisans.json");
    const artisansData = await fs.readFile(artisansPath, "utf8");
    inMemoryDb.artisans = JSON.parse(artisansData);
    console.log(`Loaded ${inMemoryDb.artisans.length} artisans into fallback store.`);
  } catch (err) {
    console.error("Failed to load in-memory artisans:", err.message);
  }

  try {
    const productsPath = path.join(process.cwd(), "backend/src/main/resources/products.json");
    const productsData = await fs.readFile(productsPath, "utf8");
    inMemoryDb.products = JSON.parse(productsData);
    console.log(`Loaded ${inMemoryDb.products.length} products into fallback store.`);
  } catch (err) {
    console.error("Failed to load in-memory products:", err.message);
  }

  if (!usePostgres || !pool) {
    return;
  }

  try {
    const client = await pool.connect();
    console.log("Successfully connected to PostgreSQL database.");

    // Create grameen_users table
    await client.query(`
      CREATE TABLE IF NOT EXISTS grameen_users (
        email VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        phone VARCHAR(255),
        address TEXT,
        district VARCHAR(255),
        role VARCHAR(255) NOT NULL,
        password VARCHAR(255)
      )
    `);

    // Create grameen_artisans table
    await client.query(`
      CREATE TABLE IF NOT EXISTS grameen_artisans (
        id VARCHAR(255) PRIMARY KEY,
        "nameEn" VARCHAR(255) NOT NULL,
        "nameBn" VARCHAR(255) NOT NULL,
        "districtEn" VARCHAR(255),
        "districtBn" VARCHAR(255),
        "experienceYears" INTEGER,
        avatar TEXT,
        "bioEn" TEXT,
        "bioBn" TEXT,
        rating DECIMAL,
        "specialtyEn" VARCHAR(255),
        "specialtyBn" VARCHAR(255)
      )
    `);

    // Create grameen_products table
    await client.query(`
      CREATE TABLE IF NOT EXISTS grameen_products (
        id VARCHAR(255) PRIMARY KEY,
        "nameEn" VARCHAR(255) NOT NULL,
        "nameBn" VARCHAR(255) NOT NULL,
        price DECIMAL NOT NULL,
        rating DECIMAL,
        "reviewsCount" INTEGER,
        category VARCHAR(255),
        image TEXT,
        gallery TEXT[],
        "artisanId" VARCHAR(255),
        "materialsEn" TEXT[],
        "materialsBn" TEXT[],
        "deliveryDays" INTEGER,
        "descEn" TEXT,
        "descBn" TEXT,
        "inStock" BOOLEAN DEFAULT true,
        featured BOOLEAN DEFAULT false,
        trending BOOLEAN DEFAULT false
      )
    `);

    // Create grameen_orders table
    await client.query(`
      CREATE TABLE IF NOT EXISTS grameen_orders (
        id VARCHAR(255) PRIMARY KEY,
        date VARCHAR(255) NOT NULL,
        "itemsCount" INTEGER NOT NULL,
        total DECIMAL NOT NULL,
        status VARCHAR(255) NOT NULL,
        "productName" VARCHAR(255),
        "userEmail" VARCHAR(255)
      )
    `);

    // Seed grameen_users if empty
    const usersCountRes = await client.query("SELECT COUNT(*) FROM grameen_users");
    if (parseInt(usersCountRes.rows[0].count, 10) === 0) {
      console.log("Seeding users table in PostgreSQL...");
      for (const u of inMemoryDb.users) {
        await client.query(
          "INSERT INTO grameen_users (email, name, phone, address, district, role, password) VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [u.email, u.name, u.phone, u.address, u.district, u.role, u.password]
        );
      }
    }

    // Seed grameen_artisans if empty
    const artisansCountRes = await client.query("SELECT COUNT(*) FROM grameen_artisans");
    if (parseInt(artisansCountRes.rows[0].count, 10) === 0) {
      console.log("Seeding artisans table in PostgreSQL...");
      for (const a of inMemoryDb.artisans) {
        await client.query(
          `INSERT INTO grameen_artisans (id, "nameEn", "nameBn", "districtEn", "districtBn", "experienceYears", avatar, "bioEn", "bioBn", rating, "specialtyEn", "specialtyBn") 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [a.id, a.nameEn, a.nameBn, a.districtEn, a.districtBn, a.experienceYears, a.avatar, a.bioEn, a.bioBn, a.rating, a.specialtyEn, a.specialtyBn]
        );
      }
    }

    // Seed grameen_products if empty
    const productsCountRes = await client.query("SELECT COUNT(*) FROM grameen_products");
    if (parseInt(productsCountRes.rows[0].count, 10) === 0) {
      console.log("Seeding products table in PostgreSQL...");
      for (const p of inMemoryDb.products) {
        await client.query(
          `INSERT INTO grameen_products (id, "nameEn", "nameBn", price, rating, "reviewsCount", category, image, gallery, "artisanId", "materialsEn", "materialsBn", "deliveryDays", "descEn", "descBn", "inStock", featured, trending) 
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          [p.id, p.nameEn, p.nameBn, p.price, p.rating, p.reviewsCount, p.category, p.image, p.gallery, p.artisanId, p.materialsEn, p.materialsBn, p.deliveryDays, p.descEn, p.descBn, p.inStock, p.featured, p.trending]
        );
      }
    }

    // Seed grameen_orders if empty
    const ordersCountRes = await client.query("SELECT COUNT(*) FROM grameen_orders");
    if (parseInt(ordersCountRes.rows[0].count, 10) === 0) {
      console.log("Seeding orders table in PostgreSQL...");
      for (const o of inMemoryDb.orders) {
        await client.query(
          `INSERT INTO grameen_orders (id, date, "itemsCount", total, status, "productName", "userEmail") 
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [o.id, o.date, o.itemsCount, o.total, o.status, o.productName, o.userEmail]
        );
      }
    }

    client.release();
    console.log("PostgreSQL seeding completed successfully.");
  } catch (err) {
    dbError = err.message;
    usePostgres = false;
    console.error("PostgreSQL connection/seeding failed, operating in fallback in-memory mode:", err.message);
  }
}

// REST API Handlers & Routing

// 1. Database Status
app.get("/api/db-status", async (req, res) => {
  const status = {
    connected: false,
    configured: !!dbUrl,
    error: dbError,
    source: "h2-fallback",
    databaseProduct: "H2 Database (In-Memory Fallback)"
  };

  if (usePostgres && pool) {
    try {
      const client = await pool.connect();
      status.connected = true;
      status.source = "postgresql";
      status.databaseProduct = "PostgreSQL";
      client.release();
    } catch (err) {
      status.error = err.message;
    }
  } else {
    // Treat active in-memory store as always "connected" for fallback usability
    status.connected = true;
  }

  res.json(status);
});

// 2. Global Synchronizer
app.get("/api/sync", async (req, res) => {
  try {
    const data = {
      source: usePostgres ? "postgresql" : "h2-fallback",
      users: [],
      artisans: [],
      products: [],
      orders: []
    };

    if (usePostgres && pool) {
      const usersRes = await pool.query("SELECT * FROM grameen_users");
      const artisansRes = await pool.query("SELECT * FROM grameen_artisans");
      const productsRes = await pool.query("SELECT * FROM grameen_products");
      const ordersRes = await pool.query("SELECT * FROM grameen_orders");

      data.users = usersRes.rows;
      data.artisans = artisansRes.rows;
      data.products = productsRes.rows;
      data.orders = ordersRes.rows;
    } else {
      data.users = inMemoryDb.users;
      data.artisans = inMemoryDb.artisans;
      data.products = inMemoryDb.products;
      data.orders = inMemoryDb.orders;
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Authentication Routing
app.post("/api/auth/signup", async (req, res) => {
  const user = req.body;
  if (!user.email || !user.email.trim()) {
    return res.status(400).json({ error: "Email is required" });
  }

  try {
    if (usePostgres && pool) {
      await pool.query(
        "INSERT INTO grameen_users (email, name, phone, address, district, role, password) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (email) DO UPDATE SET name=$2, phone=$3, address=$4, district=$5, role=$6, password=$7",
        [user.email, user.name, user.phone, user.address, user.district, user.role || "buyer", user.password]
      );
    } else {
      const idx = inMemoryDb.users.findIndex(u => u.email === user.email);
      const newUser = { ...user, role: user.role || "buyer" };
      if (idx !== -1) {
        inMemoryDb.users[idx] = newUser;
      } else {
        inMemoryDb.users.push(newUser);
      }
    }
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and Password are required" });
  }

  try {
    let user = null;
    if (usePostgres && pool) {
      const usersRes = await pool.query("SELECT * FROM grameen_users WHERE email = $1", [email]);
      user = usersRes.rows[0];
    } else {
      user = inMemoryDb.users.find(u => u.email === email);
    }

    if (!user || user.password !== password) {
      return res.status(401).json({ error: "Incorrect email or password" });
    }

    const mockToken = "Bearer mock-jwt-token-for-" + Buffer.from(email).toString("base64");
    res.json({
      success: true,
      token: mockToken,
      user
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/verify", (req, res) => {
  res.json({ success: true, message: "OTP verified successfully" });
});

// 4. Products Routing
app.get("/api/products", async (req, res) => {
  try {
    let products = [];
    if (usePostgres && pool) {
      const resProducts = await pool.query("SELECT * FROM grameen_products");
      products = resProducts.rows;
    } else {
      products = inMemoryDb.products;
    }
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/products/:id", async (req, res) => {
  const { id } = req.params;
  try {
    let product = null;
    if (usePostgres && pool) {
      const resProd = await pool.query("SELECT * FROM grameen_products WHERE id = $1", [id]);
      product = resProd.rows[0];
    } else {
      product = inMemoryDb.products.find(p => p.id === id);
    }

    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/products", async (req, res) => {
  const p = req.body;
  if (!p.id || !p.nameEn || p.price === undefined) {
    return res.status(400).json({ error: "Product ID, English Name, and Price are required." });
  }

  try {
    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO grameen_products (id, "nameEn", "nameBn", price, rating, "reviewsCount", category, image, gallery, "artisanId", "materialsEn", "materialsBn", "deliveryDays", "descEn", "descBn", "inStock", featured, trending) 
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         ON CONFLICT (id) DO UPDATE SET "nameEn"=$2, "nameBn"=$3, price=$4, rating=$5, "reviewsCount"=$6, category=$7, image=$8, gallery=$9, "artisanId"=$10, "materialsEn"=$11, "materialsBn"=$12, "deliveryDays"=$13, "descEn"=$14, "descBn"=$15, "inStock"=$16, featured=$17, trending=$18`,
        [p.id, p.nameEn, p.nameBn, p.price, p.rating, p.reviewsCount, p.category, p.image, p.gallery, p.artisanId, p.materialsEn, p.materialsBn, p.deliveryDays, p.descEn, p.descBn, p.inStock, p.featured, p.trending]
      );
    } else {
      const idx = inMemoryDb.products.findIndex(prod => prod.id === p.id);
      if (idx !== -1) {
        inMemoryDb.products[idx] = p;
      } else {
        inMemoryDb.products.push(p);
      }
    }
    res.json({ success: true, product: p });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Artisans Routing
app.post("/api/artisans", async (req, res) => {
  const a = req.body;
  if (!a.id || !a.nameEn) {
    return res.status(400).json({ error: "Artisan ID and English Name are required." });
  }

  try {
    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO grameen_artisans (id, "nameEn", "nameBn", "districtEn", "districtBn", "experienceYears", avatar, "bioEn", "bioBn", rating, "specialtyEn", "specialtyBn") 
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id) DO UPDATE SET "nameEn"=$2, "nameBn"=$3, "districtEn"=$4, "districtBn"=$5, "experienceYears"=$6, avatar=$7, "bioEn"=$8, "bioBn"=$9, rating=$10, "specialtyEn"=$11, "specialtyBn"=$12`,
        [a.id, a.nameEn, a.nameBn, a.districtEn, a.districtBn, a.experienceYears, a.avatar, a.bioEn, a.bioBn, a.rating, a.specialtyEn, a.specialtyBn]
      );
    } else {
      const idx = inMemoryDb.artisans.findIndex(art => art.id === a.id);
      if (idx !== -1) {
        inMemoryDb.artisans[idx] = a;
      } else {
        inMemoryDb.artisans.push(a);
      }
    }
    res.json({ success: true, artisan: a });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Orders Routing
app.post("/api/orders", async (req, res) => {
  const o = req.body;
  if (!o.id || o.total === undefined) {
    return res.status(400).json({ error: "Order ID and Total are required." });
  }

  try {
    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO grameen_orders (id, date, "itemsCount", total, status, "productName", "userEmail") 
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET date=$2, "itemsCount"=$3, total=$4, status=$5, "productName"=$6, "userEmail"=$7`,
        [o.id, o.date, o.itemsCount, o.total, o.status, o.productName, o.userEmail]
      );
    } else {
      const idx = inMemoryDb.orders.findIndex(ord => ord.id === o.id);
      if (idx !== -1) {
        inMemoryDb.orders[idx] = o;
      } else {
        inMemoryDb.orders.push(o);
      }
    }
    res.json({ success: true, order: o });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/orders/user/:email", async (req, res) => {
  const { email } = req.params;
  try {
    let orders = [];
    if (usePostgres && pool) {
      const resOrders = await pool.query('SELECT * FROM grameen_orders WHERE "userEmail" = $1', [email]);
      orders = resOrders.rows;
    } else {
      orders = inMemoryDb.orders.filter(ord => ord.userEmail === email);
    }
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7. Heritage Story Generation (Gemini Server-Side)
function getFallbackStory(productName, category, artisanDistrict) {
  const defaultStories = {
    "nakshi-katha": "This exquisite quilt is a canvas of dreams woven together by Rahima Begum from Jamalpur. Passed down through maternal lineages, each tiny running stitch represents an evening of laughter, rain, and quiet resilience, telling stories of monsoon nights and golden harvests.",
    "jute-crafts": "Crafted from golden jute fibers by Jahanara Bibi in Mymensingh, this bag carries the essence of the Shitalakshya riverbanks. Hand-spun, organic, and dyed with plant extracts, it represents the heart of eco-friendly, timeless Bengali craftsmanship.",
    "clay-pottery": "Molded on the potter's wheel by Subal Paul from Sonargaon, these clay pots capture the ancient soul of Lalmai hills clay. Baked in traditional earthen kilns, every curve is a testament to five generations of pottery heritage.",
    "bamboo-crafts": "Hand-plaited from wild green bamboo by Abdul Majid in Sylhet, this basket is a marvel of rural engineering. Light, durable, and organic, it carries the whispers of tea garden winds and rural simple living."
  };

  let story = defaultStories[category] || defaultStories[productName];
  if (!story) {
    const district = artisanDistrict || "rural Bangladesh";
    story = `This exquisite creation was hand-crafted with traditional methods passed down through generations of artisans in ${district}. Each piece is completely unique, carrying the authentic heritage, spirit, and warmth of village craftsmanship.`;
  }
  return story;
}

app.post("/api/heritage-story", async (req, res) => {
  const { productName, artisanName, artisanDistrict, category } = req.body;
  if (!productName || !artisanName) {
    return res.status(400).json({ error: "Product name and artisan name are required." });
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || !apiKey.trim()) {
    const fallback = getFallbackStory(productName, category, artisanDistrict);
    return res.json({
      story: fallback,
      isFallback: true,
      errorMsg: "GEMINI_API_KEY environment variable is not configured."
    });
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
    const prompt = `Write a beautiful, poetic, and heartwarming storytelling description for a traditional handmade craft called "${productName}" (Category: ${category}) crafted by artisan "${artisanName}" from the ${artisanDistrict || "rural"} district of Bangladesh. Include elements of cultural heritage (like the historic origin, raw materials like jute, bamboo, cotton, or clay, and traditional stitching/weaving/molding methods). Ensure the tone is warm, elegant, and authentic, emphasizing how this product supports rural artisans and preserves Bangladesh's heritage. Keep it engaging and under 150 words.`;

    const payload = {
      contents: [{
        parts: [{ text: prompt }]
      }],
      generationConfig: {
        temperature: 0.7
      }
    };

    const apiResponse = await axios.post(url, payload);
    const storyText = apiResponse.data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!storyText || !storyText.trim()) {
      throw new Error("Received empty response from Gemini API");
    }

    res.json({
      story: storyText.trim(),
      isFallback: false
    });
  } catch (err) {
    console.error("Gemini API Error in Node.js Proxy:", err.message);
    const fallback = getFallbackStory(productName, category, artisanDistrict);
    res.json({
      story: fallback,
      isFallback: true,
      errorMsg: err.message
    });
  }
});

// 8. Admin Controls
app.get("/api/admin/users", async (req, res) => {
  try {
    const users = await getAllUsers();
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/users/role", async (req, res) => {
  const { email, role } = req.body;
  if (!email || !role) {
    return res.status(400).json({ error: "Email and Role are required." });
  }

  try {
    const success = await changeUserRole(email, role);
    if (!success) {
      return res.status(404).json({ error: "User not found." });
    }
    res.json({ success: true, message: `User role updated successfully to ${role}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/admin/users/:email", async (req, res) => {
  const { email } = req.params;
  try {
    const success = await deleteUser(email);
    if (!success) {
      return res.status(404).json({ error: "User not found." });
    }
    res.json({ success: true, message: "User deleted successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/orders", async (req, res) => {
  try {
    const orders = await getAllOrders();
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/orders/status", async (req, res) => {
  const { id, status } = req.body;
  if (!id || !status) {
    return res.status(400).json({ error: "Order ID and Status are required." });
  }

  try {
    const success = await changeOrderStatus(id, status);
    if (!success) {
      return res.status(404).json({ error: "Order not found." });
    }
    res.json({ success: true, message: `Order status updated successfully to ${status}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/admin/products/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const success = await deleteProduct(id);
    if (!success) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true, message: "Product deleted successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/products/toggle-stock", async (req, res) => {
  const { id, inStock } = req.body;
  if (!id || inStock === undefined) {
    return res.status(400).json({ error: "Product ID and Stock Status are required." });
  }

  try {
    const success = await toggleProductStock(id, inStock);
    if (!success) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true, message: "Product stock toggled successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper getter & setter abstractions for API Routes

async function getAllUsers() {
  if (usePostgres && pool) {
    const res = await pool.query("SELECT * FROM grameen_users");
    return res.rows;
  }
  return inMemoryDb.users;
}

async function changeUserRole(email, role) {
  if (usePostgres && pool) {
    const res = await pool.query("UPDATE grameen_users SET role = $1 WHERE email = $2", [role, email]);
    return res.rowCount > 0;
  }
  const user = inMemoryDb.users.find(u => u.email === email);
  if (user) {
    user.role = role;
    return true;
  }
  return false;
}

async function deleteUser(email) {
  if (usePostgres && pool) {
    const res = await pool.query("DELETE FROM grameen_users WHERE email = $1", [email]);
    return res.rowCount > 0;
  }
  const idx = inMemoryDb.users.findIndex(u => u.email === email);
  if (idx !== -1) {
    inMemoryDb.users.splice(idx, 1);
    return true;
  }
  return false;
}

async function getAllOrders() {
  if (usePostgres && pool) {
    const res = await pool.query("SELECT * FROM grameen_orders");
    return res.rows;
  }
  return inMemoryDb.orders;
}

async function changeOrderStatus(id, status) {
  if (usePostgres && pool) {
    const res = await pool.query('UPDATE grameen_orders SET status = $1 WHERE id = $2', [status, id]);
    return res.rowCount > 0;
  }
  const o = inMemoryDb.orders.find(ord => ord.id === id);
  if (o) {
    o.status = status;
    return true;
  }
  return false;
}

async function deleteProduct(id) {
  if (usePostgres && pool) {
    const res = await pool.query("DELETE FROM grameen_products WHERE id = $1", [id]);
    return res.rowCount > 0;
  }
  const idx = inMemoryDb.products.findIndex(p => p.id === id);
  if (idx !== -1) {
    inMemoryDb.products.splice(idx, 1);
    return true;
  }
  return false;
}

async function toggleProductStock(id, inStock) {
  if (usePostgres && pool) {
    const res = await pool.query('UPDATE grameen_products SET "inStock" = $1 WHERE id = $2', [inStock, id]);
    return res.rowCount > 0;
  }
  const p = inMemoryDb.products.find(prod => prod.id === id);
  if (p) {
    p.inStock = inStock;
    return true;
  }
  return false;
}

// Setup Vite middleware or static serving
async function startApp() {
  await initDb();

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`GrameenCraft Full-Stack Node Server running on port ${PORT}`);
  });
}

startApp();

export default app;
