const { buildApp, initDatabase, createPool, createRedisClient } = require('./src/app');

const pool = createPool();
const redisClient = createRedisClient();

(async () => {
  try {
    await redisClient.connect();
    console.log('Redis connected');

    await initDatabase(pool);
    console.log('Database initialized');
  } catch (err) {
    console.error('Startup error:', err);
  }
})();

const app = buildApp({ pool, redisClient });

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});

// Arrêt propre sur SIGTERM / SIGINT (docker stop)
async function shutdown(signal) {
  console.log(`${signal} received, closing connections...`);
  server.close();
  try {
    await redisClient.quit();
    await pool.end();
  } catch (e) {
    console.error('Error during shutdown:', e);
  }
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
