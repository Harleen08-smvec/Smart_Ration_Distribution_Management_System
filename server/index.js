const express = require('express');
const path = require('path');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();
const { body, validationResult } = require('express-validator');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

// Middleware
app.use(cors());
app.use(express.json());

// Serve frontend build if available
const clientBuildPath = path.join(__dirname, '..', 'client', 'build');
app.use(express.static(clientBuildPath));

// Database setup
const db = new sqlite3.Database('./ration.db');

// Initialize database tables
db.serialize(() => {
  // Users table
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'distributor', 'beneficiary')),
    full_name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Ration items table
  db.run(`CREATE TABLE IF NOT EXISTS ration_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    price_per_unit REAL NOT NULL,
    stock_quantity REAL NOT NULL,
    min_threshold REAL NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Distribution records table
  db.run(`CREATE TABLE IF NOT EXISTS distributions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    beneficiary_id INTEGER NOT NULL,
    distributor_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    unit_price REAL NOT NULL,
    total_amount REAL NOT NULL,
    distribution_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'completed',
    notes TEXT,
    FOREIGN KEY (beneficiary_id) REFERENCES users (id),
    FOREIGN KEY (distributor_id) REFERENCES users (id),
    FOREIGN KEY (item_id) REFERENCES ration_items (id)
  )`);

  // Create default admin user
  const adminPassword = bcrypt.hashSync('admin123', 10);
  db.run(`INSERT OR IGNORE INTO users (username, email, password, role, full_name) 
          VALUES ('admin', 'admin@ration.com', ?, 'admin', 'System Administrator')`, [adminPassword]);
});

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ message: 'Invalid token' });
    }
    req.user = user;
    next();
  });
};

// Auth routes
app.post('/api/auth/login', [
  body('username').notEmpty().withMessage('Username is required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { username, password } = req.body;

  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }

    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        full_name: user.full_name
      }
    });
  });
});

app.post('/api/auth/register', [
  body('username').isLength({ min: 3 }).withMessage('Username must be at least 3 characters'),
  body('email').isEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('full_name').notEmpty().withMessage('Full name is required'),
  body('role').isIn(['distributor', 'beneficiary']).withMessage('Invalid role')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { username, email, password, full_name, role, phone, address } = req.body;

  // Check if user already exists
  db.get('SELECT * FROM users WHERE username = ? OR email = ?', [username, email], (err, existingUser) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }

    if (existingUser) {
      return res.status(400).json({ message: 'Username or email already exists' });
    }

    // Hash password and create user
    const hashedPassword = bcrypt.hashSync(password, 10);
    
    db.run(`INSERT INTO users (username, email, password, role, full_name, phone, address) 
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [username, email, hashedPassword, role, full_name, phone, address],
      function(err) {
        if (err) {
          return res.status(500).json({ message: 'Failed to create user' });
        }

        res.status(201).json({ message: 'User created successfully', userId: this.lastID });
      }
    );
  });
});

// Protected routes
app.get('/api/users', authenticateToken, (req, res) => {
  const { role } = req.user;
  
  if (role !== 'admin') {
    return res.status(403).json({ message: 'Access denied' });
  }

  db.all('SELECT id, username, email, role, full_name, phone, address, created_at FROM users', (err, users) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }
    res.json(users);
  });
});

// Ration items routes
app.get('/api/ration-items', authenticateToken, (req, res) => {
  db.all('SELECT * FROM ration_items ORDER BY name', (err, items) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }
    res.json(items);
  });
});

app.post('/api/ration-items', authenticateToken, [
  body('name').notEmpty().withMessage('Item name is required'),
  body('category').notEmpty().withMessage('Category is required'),
  body('unit').notEmpty().withMessage('Unit is required'),
  body('price_per_unit').isNumeric().withMessage('Price must be a number'),
  body('stock_quantity').isNumeric().withMessage('Stock quantity must be a number'),
  body('min_threshold').isNumeric().withMessage('Minimum threshold must be a number')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Access denied' });
  }

  const { name, category, unit, price_per_unit, stock_quantity, min_threshold } = req.body;

  db.run(`INSERT INTO ration_items (name, category, unit, price_per_unit, stock_quantity, min_threshold) 
          VALUES (?, ?, ?, ?, ?, ?)`,
    [name, category, unit, price_per_unit, stock_quantity, min_threshold],
    function(err) {
      if (err) {
        return res.status(500).json({ message: 'Failed to create ration item' });
      }
      res.status(201).json({ message: 'Ration item created successfully', itemId: this.lastID });
    }
  );
});

// Distribution routes
app.get('/api/distributions', authenticateToken, (req, res) => {
  const { role, id } = req.user;
  let query = `
    SELECT d.*, 
           b.full_name as beneficiary_name,
           dist.full_name as distributor_name,
           ri.name as item_name,
           ri.unit as item_unit
    FROM distributions d
    JOIN users b ON d.beneficiary_id = b.id
    JOIN users dist ON d.distributor_id = dist.id
    JOIN ration_items ri ON d.item_id = ri.id
  `;

  if (role === 'beneficiary') {
    query += ' WHERE d.beneficiary_id = ?';
  } else if (role === 'distributor') {
    query += ' WHERE d.distributor_id = ?';
  }

  query += ' ORDER BY d.distribution_date DESC';

  const params = (role === 'beneficiary' || role === 'distributor') ? [id] : [];

  db.all(query, params, (err, distributions) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }
    res.json(distributions);
  });
});

app.post('/api/distributions', authenticateToken, [
  body('beneficiary_id').isInt().withMessage('Beneficiary ID must be a number'),
  body('item_id').isInt().withMessage('Item ID must be a number'),
  body('quantity').isNumeric().withMessage('Quantity must be a number')
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  if (req.user.role !== 'distributor') {
    return res.status(403).json({ message: 'Only distributors can create distributions' });
  }

  const { beneficiary_id, item_id, quantity, notes } = req.body;
  const distributor_id = req.user.id;

  // Get item details
  db.get('SELECT * FROM ration_items WHERE id = ?', [item_id], (err, item) => {
    if (err) {
      return res.status(500).json({ message: 'Database error' });
    }

    if (!item) {
      return res.status(404).json({ message: 'Item not found' });
    }

    if (item.stock_quantity < quantity) {
      return res.status(400).json({ message: 'Insufficient stock' });
    }

    const total_amount = quantity * item.price_per_unit;

    // Create distribution record
    db.run(`INSERT INTO distributions (beneficiary_id, distributor_id, item_id, quantity, unit_price, total_amount, notes) 
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [beneficiary_id, distributor_id, item_id, quantity, item.price_per_unit, total_amount, notes],
      function(err) {
        if (err) {
          return res.status(500).json({ message: 'Failed to create distribution' });
        }

        // Update stock
        const newStock = item.stock_quantity - quantity;
        db.run('UPDATE ration_items SET stock_quantity = ? WHERE id = ?', [newStock, item_id], (err) => {
          if (err) {
            return res.status(500).json({ message: 'Failed to update stock' });
          }
          res.status(201).json({ message: 'Distribution created successfully', distributionId: this.lastID });
        });
      }
    );
  });
});

// Dashboard stats
app.get('/api/dashboard/stats', authenticateToken, (req, res) => {
  const { role, id } = req.user;

  Promise.all([
    new Promise((resolve, reject) => {
      db.get('SELECT COUNT(*) as count FROM users WHERE role = "beneficiary"', (err, result) => {
        if (err) reject(err);
        else resolve(result.count);
      });
    }),
    new Promise((resolve, reject) => {
      db.get('SELECT COUNT(*) as count FROM ration_items', (err, result) => {
        if (err) reject(err);
        else resolve(result.count);
      });
    }),
    new Promise((resolve, reject) => {
      let query = 'SELECT COUNT(*) as count FROM distributions';
      let params = [];
      
      if (role === 'beneficiary') {
        query += ' WHERE beneficiary_id = ?';
        params = [id];
      } else if (role === 'distributor') {
        query += ' WHERE distributor_id = ?';
        params = [id];
      }

      db.get(query, params, (err, result) => {
        if (err) reject(err);
        else resolve(result.count);
      });
    }),
    new Promise((resolve, reject) => {
      let query = 'SELECT SUM(total_amount) as total FROM distributions';
      let params = [];
      
      if (role === 'beneficiary') {
        query += ' WHERE beneficiary_id = ?';
        params = [id];
      } else if (role === 'distributor') {
        query += ' WHERE distributor_id = ?';
        params = [id];
      }

      db.get(query, params, (err, result) => {
        if (err) reject(err);
        else resolve(result.total || 0);
      });
    })
  ])
  .then(([beneficiaries, items, distributions, totalAmount]) => {
    res.json({
      beneficiaries,
      items,
      distributions,
      totalAmount
    });
  })
  .catch(err => {
    res.status(500).json({ message: 'Database error' });
  });
});

// Seed some initial data
db.serialize(() => {
  // Add sample ration items
  const sampleItems = [
    { name: 'Rice', category: 'Grains', unit: 'kg', price_per_unit: 45.00, stock_quantity: 1000, min_threshold: 100 },
    { name: 'Wheat Flour', category: 'Grains', unit: 'kg', price_per_unit: 35.00, stock_quantity: 800, min_threshold: 80 },
    { name: 'Lentils', category: 'Pulses', unit: 'kg', price_per_unit: 120.00, stock_quantity: 500, min_threshold: 50 },
    { name: 'Cooking Oil', category: 'Oils', unit: 'liter', price_per_unit: 150.00, stock_quantity: 200, min_threshold: 20 },
    { name: 'Sugar', category: 'Sweeteners', unit: 'kg', price_per_unit: 60.00, stock_quantity: 300, min_threshold: 30 }
  ];

  const stmt = db.prepare(`INSERT OR IGNORE INTO ration_items (name, category, unit, price_per_unit, stock_quantity, min_threshold) 
                           VALUES (?, ?, ?, ?, ?, ?)`);
  
  sampleItems.forEach(item => {
    stmt.run([item.name, item.category, item.unit, item.price_per_unit, item.stock_quantity, item.min_threshold]);
  });
  stmt.finalize();
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// SPA fallback to index.html for non-API routes
app.get('*', (req, res) => {
  res.sendFile(path.join(clientBuildPath, 'index.html'));
});

// Graceful shutdown
process.on('SIGINT', () => {
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Database connection closed.');
    process.exit(0);
  });
});

