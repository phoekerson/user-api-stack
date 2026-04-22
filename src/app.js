const express = require('express');
const { Pool } = require('pg');
const redis = require('redis');

function buildApp({ pool, redisClient }) {
  const app = express();
  app.use(express.json());

  // GET all users - avec cache Redis (TTL 60s)
  app.get('/api/users', async (req, res) => {
    try {
      const cached = await redisClient.get('users:all');
      if (cached) {
        console.log('Cache HIT');
        return res.json(JSON.parse(cached));
      }

      console.log('Cache MISS - Query DB');
      const result = await pool.query('SELECT * FROM users ORDER BY id');

      await redisClient.setEx('users:all', 60, JSON.stringify(result.rows));
      res.json(result.rows);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // GET user by ID
  app.get('/api/users/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const result = await pool.query(
        'SELECT * FROM users WHERE id = $1',
        [id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'User not found' });
      }
      res.json(result.rows[0]);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // POST create user - invalide le cache après insertion
  app.post('/api/users', async (req, res) => {
    try {
      const { name, email } = req.body;

      if (!name || !email) {
        return res.status(400).json({ error: 'Name and email required' });
      }

      const result = await pool.query(
        'INSERT INTO users (name, email) VALUES ($1, $2) RETURNING *',
        [name, email]
      );

      await redisClient.del('users:all');
      res.status(201).json(result.rows[0]);
    } catch (error) {
      // 23505 = violation UNIQUE côté PostgreSQL
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Email already exists' });
      }
      console.error(error);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // DELETE user
  app.delete('/api/users/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const result = await pool.query(
        'DELETE FROM users WHERE id = $1 RETURNING *',
        [id]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'User not found' });
      }

      await redisClient.del('users:all');
      res.json({ message: 'User deleted', user: result.rows[0] });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Database error' });
    }
  });

  // Health check
  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      await redisClient.ping();
      res.json({
        status: 'OK',
        database: 'connected',
        cache: 'connected',
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      res.status(503).json({ status: 'ERROR', error: error.message });
    }
  });

  // Info API
  app.get('/', (req, res) => {
    res.json({
      name: 'User API Stack',
      version: '1.0.0',
      endpoints: {
        health: 'GET /health',
        listUsers: 'GET /api/users',
        getUser: 'GET /api/users/:id',
        createUser: 'POST /api/users',
        deleteUser: 'DELETE /api/users/:id'
      }
    });
  });

  return app;
}

// Crée la table users si nécessaire
async function initDatabase(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(100) UNIQUE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

function createPool() {
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

function createRedisClient() {
  const client = redis.createClient({ url: process.env.REDIS_URL });
  client.on('error', (err) => console.error('Redis Client Error:', err));
  return client;
}

module.exports = { buildApp, initDatabase, createPool, createRedisClient };
