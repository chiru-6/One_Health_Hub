const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');
const reminderService = require('./services/reminderService');

// Load environment variables
dotenv.config({ path: path.join(__dirname, '.env') }); // server/.env
dotenv.config(); // fallback: .env in the current folder

// Check Cloudinary configuration
const cloudinaryConfig = {
  cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  apiKey: process.env.CLOUDINARY_API_KEY,
  apiSecret: process.env.CLOUDINARY_API_SECRET
};

console.log('Cloudinary Configuration Status:', {
  cloudName: cloudinaryConfig.cloudName !== 'your_cloud_name' ? 'Set' : 'Not set (using default)',
  apiKey: cloudinaryConfig.apiKey !== 'your_api_key' ? 'Set' : 'Not set (using default)',
  apiSecret: cloudinaryConfig.apiSecret !== 'your_api_secret' ? 'Set' : 'Not set (using default)'
});

// Routes
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const medicalRoutes = require('./routes/medical');
const healthcareRoutes = require('./routes/healthcare');
const medicationRoutes = require('./routes/medication');

const app = express();
const httpServer = require('http').createServer(app);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Configure CORS
// Frontend URLs allowed to call the API. Add your live site via CLIENT_URL (comma-separated).
const allowedOrigins = [
  'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5175',
  ...(process.env.CLIENT_URL || '').split(',').map(s => s.trim()).filter(Boolean),
];
if (process.env.RENDER_EXTERNAL_URL) allowedOrigins.push(process.env.RENDER_EXTERNAL_URL);
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  exposedHeaders: ['Content-Length', 'Content-Type']
}));

// Logging middleware
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({ message: 'Internal server error' });
});

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Serve static files from the uploads directory
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
})
.then(() => {
  console.log('Connected to MongoDB');

  // Drop leftover unique indexes on fields the User schema no longer has (e.g. an old `phone_1`).
  // A stale unique index on a missing field makes every new sign-up fail with a duplicate-key error.
  const User = require('./models/User');
  User.collection.indexes()
    .then(async (indexes) => {
      for (const idx of indexes) {
        const fields = Object.keys(idx.key || {});
        if (idx.name !== '_id_' && idx.unique && fields.some((f) => !User.schema.path(f))) {
          await User.collection.dropIndex(idx.name);
          console.log('Dropped stale users index:', idx.name);
        }
      }
    })
    .catch((e) => console.error('Index cleanup skipped:', e.message));
  // Start server only after MongoDB connection is established
  const PORT = process.env.PORT || 5000;
  httpServer.listen(PORT, () => console.log(`Server running on port ${PORT}`));

  // Start the reminder service
  reminderService.start();
})
.catch(err => {
  console.error('MongoDB connection error:', err);
  process.exit(1); // Exit process with failure
});

// Proxy /ai/* to the Python AI service (streams responses through unchanged).
// Lets the browser use one origin for everything; set AI_SERVICE_URL in production.
app.use('/ai', async (req, res) => {
  const target = (process.env.AI_SERVICE_URL || 'http://localhost:5010').replace(/\/$/, '');
  try {
    const upstream = await fetch(target + req.url, {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body || {}),
    });
    res.status(upstream.status);
    for (const h of ['content-type', 'x-sources', 'cache-control']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    if (upstream.body) {
      for await (const chunk of upstream.body) res.write(chunk);
    }
    res.end();
  } catch (err) {
    console.error('AI proxy error:', err.message);
    if (!res.headersSent) {
      res.status(502).json({ answer: 'AI service is unavailable (it may be waking up). Try again shortly.', sources: [] });
    } else {
      res.end();
    }
  }
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/medical', medicalRoutes);
app.use('/api/healthcare', healthcareRoutes);
app.use('/api/medication', medicationRoutes);

// Serve the built React app (client/dist) in production, so one service hosts the whole site.
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api\/|uploads\/).*/, (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// 404 handler
app.use((req, res) => {
  console.log('404 - Route not found:', req.method, req.url);
  res.status(404).json({ message: 'Route not found' });
});
